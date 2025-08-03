const express = require("express");
const router = express.Router();
const {
  createWaafiPayPayment,
  getPaymentStatus,
  getUserPayments,
  refundPayment,
  handlePaymentWebhook,
  confirmPayment,
  testPaymentConfirmation,
  checkAllPendingPayments,
} = require("../controllers/payment.controller");

const {
  verifyToken,
  allowOnlyAdmin,
  allowOnlyUser,
} = require("../middleWares/authMiddleware");

// Create WaafiPay payment request (user)
router.post("/waafipay", verifyToken, allowOnlyUser, createWaafiPayPayment);

// Get payment status (user)
router.get("/:paymentId", verifyToken, getPaymentStatus);

// Get user's payment history (user)
router.get("/user/payments", verifyToken, allowOnlyUser, getUserPayments);

// Refund payment (admin only)
router.post("/:paymentId/refund", verifyToken, allowOnlyAdmin, refundPayment);

// Payment confirmation (user)
router.post("/:paymentId/confirm", verifyToken, allowOnlyUser, confirmPayment);

// Test payment confirmation (for testing only)
router.post("/:paymentId/test-confirm", verifyToken, allowOnlyUser, testPaymentConfirmation);

// Manual trigger to check all pending payments (admin only)
router.post("/check-pending", verifyToken, allowOnlyAdmin, checkAllPendingPayments);

// Webhook for payment confirmation (no auth required - called by WaafiPay)
router.post("/webhook", handlePaymentWebhook);

module.exports = router; 