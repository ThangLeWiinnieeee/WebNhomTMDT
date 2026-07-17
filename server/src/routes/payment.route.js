import express from 'express';
import PaymentController from '../controllers/payment.controller.js';
import { verifyToken } from '../middlewares/user/auth.middleware.js';

const router = express.Router();

/**
 * ZaloPay Payment Routes
 */

// Create ZaloPay payment request
router.post('/zalopay/create', verifyToken, (req, res) =>
  PaymentController.createZaloPayPayment(req, res)
);

// Handle ZaloPay callback (webhook)
router.post('/zalopay/callback', (req, res) =>
  PaymentController.handleZaloPayCallback(req, res)
);

// Check ZaloPay payment status
router.get('/zalopay/:orderId/status', verifyToken, (req, res) =>
  PaymentController.checkZaloPayStatus(req, res)
);

/**
 * VNPay Payment Routes
 */

// Tạo URL thanh toán VNPay
router.post('/vnpay/create', verifyToken, (req, res) =>
  PaymentController.createVNPayPayment(req, res)
);

// VNPay redirect trình duyệt khách về đây — KHÔNG verifyToken vì đây là
// điều hướng từ site VNPay, không mang header Authorization.
router.get('/vnpay/return', (req, res) => PaymentController.handleVNPayReturn(req, res));

// IPN webhook server-to-server của VNPay — cũng không có token.
router.get('/vnpay/ipn', (req, res) => PaymentController.handleVNPayIPN(req, res));

export default router;
