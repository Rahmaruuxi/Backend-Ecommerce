const mongoose = require("mongoose");

const paymentSchema = new mongoose.Schema(
  {
    order: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    amount: {
      type: Number,
      required: true,
    },
    currency: {
      type: String,
      default: "USD",
    },
    
    // WaafiPay specific fields
    paymentMethod: {
      type: String,
      default: "waafipay",
    },
    mobileNumber: {
      type: String,
      required: true,
    },
    waafiPayReferenceId: {
      type: String,
      required: true,
    },
    waafiPayInvoiceId: {
      type: String,
      required: true,
    },
    
    // Payment status
    status: {
      type: String,
      enum: ["pending", "success", "failed", "cancelled"],
      default: "pending",
    },
    waafiPayTransactionId: {
      type: String,
    },
    waafiPayResponse: {
      type: Object,
    },
    
    // Additional info
    description: {
      type: String,
    },
    
    createdAt: {
      type: Date,
      default: Date.now,
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Payment", paymentSchema); 