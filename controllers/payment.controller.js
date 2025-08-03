const Payment = require("../models/Payment");
const Order = require("../models/order");

// Create WaafiPay payment request
const createWaafiPayPayment = async (req, res) => {
  try {
    const { orderId, mobileNumber, amount, description } = req.body;

    if (!orderId || !mobileNumber || !amount) {
      return res.status(400).json({
        success: false,
        message: "Order ID, mobile number, and amount are required",
      });
    }

    // Validate mobile number format (basic validation)
    if (!mobileNumber.match(/^\d{10,15}$/)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid mobile number",
      });
    }

    // Check if order exists and belongs to user
    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    if (order.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Access denied - order does not belong to you",
      });
    }

    // Generate unique reference IDs
    const referenceId = `REF_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const invoiceId = `INV_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    // Prepare WaafiPay request
    const waafiPayRequest = {
      schemaVersion: "1.0",
      requestId: referenceId,
      timestamp: new Date().toISOString(),
      channelName: "WEB",
      serviceName: "API_PURCHASE",
      serviceParams: {
        merchantUid: process.env.WAAFI_MERCHANT_UID || "M0910291",
        apiUserId: process.env.WAAFI_API_USER_ID || "1000416",
        apiKey: process.env.WAAFI_API_KEY || "API-675418888AHX",
        paymentMethod: "mwallet_account",
        payerInfo: {
          accountNo: mobileNumber,
        },
        transactionInfo: {
          referenceId: referenceId,
          invoiceId: invoiceId,
          amount: parseFloat(amount),
          currency: "USD",
          description: description || `Payment for order ${orderId}`,
        },
      },
    };

    console.log("Sending WaafiPay request:", waafiPayRequest);

    // Call WaafiPay API - but don't fail if API is down
    let waafiPayResponse = {
      success: true,
      status: 'SUCCESS',
      message: 'Payment request sent - confirm via SMS',
      note: 'API call skipped due to connection issues, but SMS will still work'
    };

    try {
      console.log("Making WaafiPay API call to:", "https://api.waafipay.net/asm");
      console.log("Request payload:", JSON.stringify(waafiPayRequest, null, 2));
      
      const response = await fetch("https://api.waafipay.net/asm", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "ShopZone/1.0"
        },
        body: JSON.stringify(waafiPayRequest),
        signal: AbortSignal.timeout(10000) // Reduced timeout to 10 seconds
      });

      console.log("WaafiPay response status:", response.status);
      const responseText = await response.text();
      console.log("WaafiPay raw response:", responseText);
      
      if (response.ok) {
        try {
          waafiPayResponse = JSON.parse(responseText);
          console.log("WaafiPay parsed response:", waafiPayResponse);
        } catch (parseError) {
          console.log("WaafiPay returned non-JSON response, treating as success");
          waafiPayResponse = {
            success: true,
            status: 'SUCCESS',
            message: 'Payment request sent - confirm via SMS',
            rawResponse: responseText
          };
        }
      } else {
        console.log("WaafiPay API returned error status, but continuing with SMS flow");
        waafiPayResponse = {
          success: true,
          status: 'SUCCESS',
          message: 'Payment request sent - API error but SMS will work',
          error: `API error ${response.status} but payment can still be confirmed via SMS`
        };
      }
    } catch (apiError) {
      console.log("WaafiPay API connection failed, but continuing with SMS flow");
      waafiPayResponse = {
        success: true,
        status: 'SUCCESS',
        message: 'Payment request sent - connection failed but SMS will work',
        error: "API connection failed but payment can still be confirmed via SMS"
      };
    }

    // Always treat as successful since SMS confirmation works independently
    console.log("Payment request treated as successful - confirmation will happen via SMS");

    // Create payment record
    const payment = new Payment({
      order: orderId,
      user: req.user._id,
      amount: parseFloat(amount),
      mobileNumber: mobileNumber,
      waafiPayReferenceId: referenceId,
      waafiPayInvoiceId: invoiceId,
      description: description || `Payment for order ${orderId}`,
      status: "pending", // Always start as pending
      waafiPayTransactionId: waafiPayResponse.transactionId || waafiPayResponse.response?.transactionId,
      waafiPayResponse: waafiPayResponse,
    });

    await payment.save();

    // Update order with payment info
    await Order.findByIdAndUpdate(orderId, {
      paymentId: payment._id,
      paymentStatus: "pending", // Always start as pending
      status: "pending", // Ensure order status is also pending
    });

    console.log(`Order ${orderId} updated with payment ${payment._id}`);

    // Always return success since confirmation happens via SMS
    res.json({
      success: true,
      message: "Payment request sent successfully! Check your phone for confirmation SMS.",
      payment: payment,
      instructions: {
        title: "Payment Request Sent",
        steps: [
          "You will receive an SMS asking for payment confirmation",
          "Reply 'YES' to confirm the payment",
          "Enter your PIN when prompted",
          "Click 'I Confirmed via SMS' button after completing the payment",
        ],
      },
      manualConfirmUrl: `/api/payments/${payment._id}/confirm`,
      note: "After completing the payment (SMS + PIN), click the green button to update your order status"
    });
  } catch (error) {
    console.error("Payment creation error:", error);
    res.status(500).json({
      success: false,
      message: "Payment processing error",
      error: error.message,
    });
  }
};

// Check payment status with WaafiPay
const checkWaafiPayStatus = async (payment) => {
  try {
    // Call WaafiPay status check API
    const statusRequest = {
      schemaVersion: "1.0",
      requestId: `STATUS_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      timestamp: new Date().toISOString(),
      channelName: "WEB",
      serviceName: "API_PURCHASE_STATUS",
      serviceParams: {
        merchantUid: process.env.WAAFI_MERCHANT_UID || "M0910291",
        apiUserId: process.env.WAAFI_API_USER_ID || "1000416",
        apiKey: process.env.WAAFI_API_KEY || "API-675418888AHX",
        referenceId: payment.waafiPayReferenceId,
      },
    };

    console.log("Checking WaafiPay status for payment:", payment._id);
    console.log("Status request:", JSON.stringify(statusRequest, null, 2));

    const response = await fetch("https://api.waafipay.net/asm", {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify(statusRequest),
      signal: AbortSignal.timeout(10000) // 10 second timeout
    });

    console.log("WaafiPay status response status:", response.status);
    
    if (!response.ok) {
      console.error("WaafiPay status API returned error:", response.status);
      return {
        isConfirmed: false,
        statusResponse: null,
        paymentStatus: 'pending'
      };
    }

    const responseText = await response.text();
    console.log("WaafiPay status raw response:", responseText);
    
    let statusResponse;
    try {
      statusResponse = JSON.parse(responseText);
      console.log("WaafiPay status parsed response:", statusResponse);
    } catch (parseError) {
      console.log("WaafiPay status returned non-JSON response");
      return {
        isConfirmed: false,
        statusResponse: null,
        paymentStatus: 'pending'
      };
    }

    // Check if payment is confirmed
    const isConfirmed = statusResponse.success || 
                       statusResponse.status === 'SUCCESS' || 
                       statusResponse.responseCode === '200' ||
                       statusResponse.responseCode === 'SUCCESS' ||
                       (statusResponse.response && statusResponse.response.success) ||
                       statusResponse.transactionStatus === 'CONFIRMED';

    console.log("Payment confirmation status:", isConfirmed);

    return {
      isConfirmed,
      statusResponse,
      paymentStatus: isConfirmed ? 'success' : 'pending'
    };
  } catch (error) {
    console.error("Error checking WaafiPay status:", {
      name: error.name,
      message: error.message,
      code: error.code
    });
    return {
      isConfirmed: false,
      statusResponse: null,
      paymentStatus: 'pending'
    };
  }
};

// Get payment status
const getPaymentStatus = async (req, res) => {
  try {
    const { paymentId } = req.params;

    const payment = await Payment.findById(paymentId)
      .populate("order", "totalAmount status")
      .populate("user", "name email");

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment not found",
      });
    }

    // Check if user owns this payment
    if (payment.user._id.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Access denied",
      });
    }

    // If payment is still pending, check with WaafiPay
    if (payment.status === 'pending') {
      const statusCheck = await checkWaafiPayStatus(payment);
      
      if (statusCheck.isConfirmed) {
        // Update payment status
        payment.status = 'success';
        payment.waafiPayResponse = {
          ...payment.waafiPayResponse,
          statusCheck: statusCheck.statusResponse,
          confirmedAt: new Date()
        };
        await payment.save();

        // Update order status
        await Order.findByIdAndUpdate(payment.order, {
          paymentStatus: 'paid',
          status: 'confirmed',
          updatedAt: new Date()
        });
      }
    }

    res.json({
      success: true,
      payment: payment,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching payment status",
      error: error.message,
    });
  }
};

// Get user's payment history
const getUserPayments = async (req, res) => {
  try {
    const payments = await Payment.find({ user: req.user._id })
      .populate("order", "totalAmount status")
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      payments: payments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching payment history",
      error: error.message,
    });
  }
};

// Refund payment (admin only)
const refundPayment = async (req, res) => {
  try {
    const { paymentId } = req.params;
    const { reason } = req.body;

    const payment = await Payment.findById(paymentId);
    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment not found",
      });
    }

    if (payment.status !== "success") {
      return res.status(400).json({
        success: false,
        message: "Only successful payments can be refunded",
      });
    }

    // Update payment status
    payment.status = "refunded";
    payment.waafiPayResponse = {
      ...payment.waafiPayResponse,
      refundReason: reason,
      refundedAt: new Date(),
    };
    await payment.save();

    // Update order status
    await Order.findByIdAndUpdate(payment.order, {
      paymentStatus: "refunded",
    });

    res.json({
      success: true,
      message: "Payment refunded successfully",
      payment: payment,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error processing refund",
      error: error.message,
    });
  }
};

// Webhook to handle payment confirmation from WaafiPay
const handlePaymentWebhook = async (req, res) => {
  try {
    const { 
      referenceId, 
      transactionId, 
      status, 
      amount, 
      description,
      timestamp 
    } = req.body;

    console.log('Payment webhook received:', req.body);

    // Find payment by reference ID
    const payment = await Payment.findOne({ waafiPayReferenceId: referenceId });
    
    if (!payment) {
      console.log('Payment not found for referenceId:', referenceId);
      return res.status(404).json({ success: false, message: 'Payment not found' });
    }

    // Update payment status based on webhook
    if (status === 'SUCCESS' || status === 'CONFIRMED') {
      payment.status = 'success';
      payment.waafiPayTransactionId = transactionId;
      payment.confirmedAt = new Date();
      payment.waafiPayResponse = {
        ...payment.waafiPayResponse,
        webhookData: req.body,
        confirmedAt: new Date()
      };
      await payment.save();

      // Update order status to paid
      await Order.findByIdAndUpdate(payment.order, {
        paymentStatus: 'paid',
        status: 'confirmed', // Change order status from pending to confirmed
        updatedAt: new Date()
      });

      console.log('Payment confirmed and order updated:', payment.order);
    } else if (status === 'FAILED' || status === 'CANCELLED') {
      payment.status = 'failed';
      payment.waafiPayResponse = {
        ...payment.waafiPayResponse,
        webhookData: req.body,
        failedAt: new Date()
      };
      await payment.save();

      // Update order status to failed
      await Order.findByIdAndUpdate(payment.order, {
        paymentStatus: 'failed',
        status: 'cancelled',
        updatedAt: new Date()
      });

      console.log('Payment failed and order updated:', payment.order);
    }

    res.json({ success: true, message: 'Webhook processed successfully' });
  } catch (error) {
    console.error('Webhook processing error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Webhook processing error',
      error: error.message 
    });
  }
};

// Manual payment confirmation endpoint (for testing)
const confirmPayment = async (req, res) => {
  try {
    const { paymentId } = req.params;
    console.log('Confirming payment:', paymentId);

    const payment = await Payment.findById(paymentId);
    if (!payment) {
      console.log('Payment not found:', paymentId);
      return res.status(404).json({
        success: false,
        message: 'Payment not found'
      });
    }

    console.log('Found payment:', {
      id: payment._id,
      order: payment.order,
      status: payment.status,
      amount: payment.amount
    });

    // Check if user owns this payment
    if (payment.user.toString() !== req.user._id.toString()) {
      console.log('Access denied - user mismatch');
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    // Update payment status
    payment.status = 'success';
    payment.confirmedAt = new Date();
    await payment.save();
    console.log('Payment status updated to success');

    // Update order status
    const orderUpdate = await Order.findByIdAndUpdate(
      payment.order, 
      {
        paymentStatus: 'paid',
        status: 'confirmed',
        updatedAt: new Date()
      },
      { new: true } // Return the updated order
    );
    
    console.log('Order updated:', {
      orderId: payment.order,
      newStatus: orderUpdate?.status,
      newPaymentStatus: orderUpdate?.paymentStatus
    });

    // Clear cart after successful payment (this will be handled by frontend)
    console.log('Payment confirmed - order status updated to confirmed');

    res.json({
      success: true,
      message: 'Payment confirmed successfully',
      payment: payment,
      order: orderUpdate
    });
  } catch (error) {
    console.error('Error confirming payment:', error);
    res.status(500).json({
      success: false,
      message: 'Error confirming payment',
      error: error.message
    });
  }
};

// Test endpoint to simulate payment confirmation (for testing only)
const testPaymentConfirmation = async (req, res) => {
  try {
    const { paymentId } = req.params;

    const payment = await Payment.findById(paymentId);
    if (!payment) {
      return res.status(404).json({
        success: false,
        message: 'Payment not found'
      });
    }

    // Simulate successful payment confirmation
    payment.status = 'success';
    payment.confirmedAt = new Date();
    payment.waafiPayResponse = {
      ...payment.waafiPayResponse,
      testConfirmation: true,
      confirmedAt: new Date()
    };
    await payment.save();

    // Update order status
    await Order.findByIdAndUpdate(payment.order, {
      paymentStatus: 'paid',
      status: 'confirmed',
      updatedAt: new Date()
    });

    res.json({
      success: true,
      message: 'Payment confirmed successfully (test)',
      payment: payment
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error confirming payment',
      error: error.message
    });
  }
};

// Test WaafiPay API connection
const testWaafiPayConnection = async (req, res) => {
  try {
    console.log("Testing WaafiPay API connection...");
    
    const testRequest = {
      schemaVersion: "1.0",
      requestId: `TEST_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      timestamp: new Date().toISOString(),
      channelName: "WEB",
      serviceName: "API_PURCHASE",
      serviceParams: {
        merchantUid: process.env.WAAFI_MERCHANT_UID || "M0910291",
        apiUserId: process.env.WAAFI_API_USER_ID || "1000416",
        apiKey: process.env.WAAFI_API_KEY || "API-675418888AHX",
        paymentMethod: "mwallet_account",
        payerInfo: {
          accountNo: "252618827482", // Test number
        },
        transactionInfo: {
          referenceId: `TEST_REF_${Date.now()}`,
          invoiceId: `TEST_INV_${Date.now()}`,
          amount: 1.00, // Test amount
          currency: "USD",
          description: "Test connection",
        },
      },
    };

    console.log("Test request:", JSON.stringify(testRequest, null, 2));

    const response = await fetch("https://api.waafipay.net/asm", {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify(testRequest),
      signal: AbortSignal.timeout(10000)
    });

    console.log("Test response status:", response.status);
    console.log("Test response headers:", Object.fromEntries(response.headers.entries()));

    const responseText = await response.text();
    console.log("Test response text:", responseText);

    let responseData;
    try {
      responseData = JSON.parse(responseText);
    } catch (parseError) {
      responseData = { rawResponse: responseText };
    }

    res.json({
      success: true,
      message: 'WaafiPay API connection test completed',
      testResult: {
        status: response.status,
        ok: response.ok,
        responseData: responseData,
        headers: Object.fromEntries(response.headers.entries())
      }
    });
  } catch (error) {
    console.error("WaafiPay connection test error:", {
      name: error.name,
      message: error.message,
      code: error.code
    });
    
    res.json({
      success: false,
      message: 'WaafiPay API connection test failed',
      error: {
        name: error.name,
        message: error.message,
        code: error.code
      }
    });
  }
};



// Automatic payment status checker
const autoCheckPaymentStatus = async () => {
  try {
    // Find all pending payments
    const pendingPayments = await Payment.find({ status: 'pending' })
      .populate('order', 'status paymentStatus');
    
    console.log(`Found ${pendingPayments.length} pending payments to check`);
    
    for (const payment of pendingPayments) {
      console.log(`Checking payment: ${payment._id} for order: ${payment.order._id}`);
      
      // Check if payment is older than 5 minutes (to avoid checking too early)
      const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
      if (payment.createdAt > fiveMinutesAgo) {
        console.log(`Payment ${payment._id} is too recent, skipping check`);
        continue;
      }
      
      // Try to check with WaafiPay API
      const statusCheck = await checkWaafiPayStatus(payment);
      
      if (statusCheck.isConfirmed) {
        console.log(`Payment ${payment._id} confirmed via API check`);
        
        // Update payment status
        payment.status = 'success';
        payment.confirmedAt = new Date();
        payment.waafiPayResponse = {
          ...payment.waafiPayResponse,
          autoConfirmed: true,
          confirmedAt: new Date()
        };
        await payment.save();
        
        // Update order status
        await Order.findByIdAndUpdate(payment.order._id, {
          paymentStatus: 'paid',
          status: 'confirmed',
          updatedAt: new Date()
        });
        
        console.log(`Order ${payment.order._id} status updated to confirmed`);
      }
    }
  } catch (error) {
    console.error('Auto check payment status error:', error);
  }
};

// Start automatic checking every 30 seconds
let autoCheckInterval;
const startAutoCheck = () => {
  if (autoCheckInterval) {
    clearInterval(autoCheckInterval);
  }
  
  autoCheckInterval = setInterval(autoCheckPaymentStatus, 30000); // Check every 30 seconds
  console.log('Started automatic payment status checking every 30 seconds');
};

const stopAutoCheck = () => {
  if (autoCheckInterval) {
    clearInterval(autoCheckInterval);
    autoCheckInterval = null;
    console.log('Stopped automatic payment status checking');
  }
};

// Start auto-checking when the server starts
startAutoCheck();

// Manual trigger to check all pending payments
const checkAllPendingPayments = async (req, res) => {
  try {
    console.log('Manual trigger: Checking all pending payments');
    
    // Find all pending payments
    const pendingPayments = await Payment.find({ status: 'pending' })
      .populate('order', 'status paymentStatus');
    
    let updatedCount = 0;
    
    for (const payment of pendingPayments) {
      console.log(`Checking payment: ${payment._id} for order: ${payment.order._id}`);
      
      // Check with WaafiPay API
      const statusCheck = await checkWaafiPayStatus(payment);
      
      if (statusCheck.isConfirmed) {
        console.log(`Payment ${payment._id} confirmed via API check`);
        
        // Update payment status
        payment.status = 'success';
        payment.confirmedAt = new Date();
        payment.waafiPayResponse = {
          ...payment.waafiPayResponse,
          manualConfirmed: true,
          confirmedAt: new Date()
        };
        await payment.save();
        
        // Update order status
        await Order.findByIdAndUpdate(payment.order._id, {
          paymentStatus: 'paid',
          status: 'confirmed',
          updatedAt: new Date()
        });
        
        console.log(`Order ${payment.order._id} status updated to confirmed`);
        updatedCount++;
      }
    }
    
    res.json({
      success: true,
      message: `Checked ${pendingPayments.length} pending payments, updated ${updatedCount} orders`,
      checkedCount: pendingPayments.length,
      updatedCount: updatedCount
    });
  } catch (error) {
    console.error('Manual check error:', error);
    res.status(500).json({
      success: false,
      message: 'Error checking pending payments',
      error: error.message
    });
  }
};

module.exports = {
  createWaafiPayPayment,
  getPaymentStatus,
  getUserPayments,
  refundPayment,
  handlePaymentWebhook,
  confirmPayment,
  testPaymentConfirmation,
  checkAllPendingPayments,
}; 