import Order from '../models/order.model.js';
import ZaloPayService from '../helpers/zalopay.helper.js';
import VNPayService from '../helpers/vnpay.helper.js';
import VNPAY_CONFIG from '../config/vnpay.config.js';

/**
 * Ghi kết quả VNPay vào đơn hàng. Dùng chung cho cả Return URL (trình duyệt) và
 * IPN (server-to-server) nên chỉ có MỘT chỗ quyết định đơn đã trả tiền hay chưa.
 * Idempotent: VNPay có thể gọi IPN nhiều lần cho cùng giao dịch.
 * @returns {'success'|'failed'|'already'} kết quả áp dụng
 */
const applyVNPayResult = async (order, query) => {
  const paid = query.vnp_ResponseCode === '00' && query.vnp_TransactionStatus === '00';

  if (order.paymentStatus === 'completed') return 'already';

  if (paid) {
    order.paymentStatus = 'completed';
    order.orderStatus = 'confirmed';
    order.paymentData = {
      ...order.paymentData,
      transactionId: query.vnp_TransactionNo,
      status: 'completed',
      completedAt: new Date(),
      zaloPayData: query, // field Object dùng chung để lưu payload gateway
    };
  } else {
    order.paymentStatus = 'failed';
    order.paymentData = {
      ...order.paymentData,
      status: 'failed',
      failureReason: `VNPay ResponseCode=${query.vnp_ResponseCode}`,
      failedAt: new Date(),
    };
  }

  await order.save();
  return paid ? 'success' : 'failed';
};

class PaymentController {
  /**
   * POST /api/payment/zalopay/create
   * Create ZaloPay payment request
   */
  async createZaloPayPayment(req, res) {
    try {
      const userId = req.user._id;
      const { orderId } = req.body;

      // Validate orderId
      if (!orderId) {
        return res.status(400).json({
          success: false,
          message: 'Vui lòng cung cấp ID đơn hàng',
        });
      }

      // Get order from database
      const order = await Order.findOne({
        _id: orderId,
        userId: userId,
      });

      if (!order) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy đơn hàng',
        });
      }

      // Check if order can be paid with ZaloPay
      if (order.paymentMethod !== 'zalopay') {
        return res.status(400).json({
          success: false,
          message: 'Đơn hàng này không được cấu hình thanh toán ZaloPay',
        });
      }

      // Check if already paid
      if (order.paymentStatus === 'completed') {
        return res.status(400).json({
          success: false,
          message: 'Đơn hàng này đã được thanh toán',
        });
      }

      // Create ZaloPay payment request
      const paymentRequest = await ZaloPayService.createPaymentRequest({
        orderId: order.orderID,                    // User-facing order ID
        orderObjectId: order._id.toString(),       // MongoDB _id as string
        amount: order.finalTotal,
        description: `Thanh toán đơn hàng #${order.orderID}`,
        returnUrl: `${process.env.CLIENT_URL || 'http://localhost:5173'}/order/${order._id}/payment-result`,
      });

      if (!paymentRequest.success) {
        console.error('ZaloPay Error:', paymentRequest);
        return res.status(400).json({
          success: false,
          message: paymentRequest.error || 'Lỗi khi tạo yêu cầu thanh toán',
          details: paymentRequest.details || {},
        });
      }

      // Save transaction ID to order
      order.paymentData = {
        appTransId: paymentRequest.appTransId,
        provider: 'zalopay',
        createdAt: new Date(),
      };
      await order.save();

      res.json({
        success: true,
        message: 'Tạo yêu cầu thanh toán thành công',
        paymentUrl: paymentRequest.paymentData.orderUrl,
        appTransId: paymentRequest.appTransId,
      });
    } catch (error) {
      console.error('Error creating ZaloPay payment:', error);
      res.status(500).json({
        success: false,
        message: 'Lỗi khi tạo yêu cầu thanh toán',
        error: error.message,
      });
    }
  }

  /**
   * POST /api/payment/zalopay/callback
   * Handle ZaloPay payment callback
   */
  async handleZaloPayCallback(req, res) {
    try {
      const { data, mac } = req.body;

      // Verify MAC signature.
      // Contract ZaloPay: 1 = đã xử lý xong (ngừng gọi lại), -1 = từ chối,
      // 0 = lỗi tạm thời, ZaloPay sẽ callback lại (tối đa 3 lần).
      if (!ZaloPayService.verifyMacSignature({ data, mac })) {
        return res.json({
          return_code: -1,
          return_message: 'mac not equal',
        });
      }

      // Parse callback data
      const callbackData = ZaloPayService.parseCallbackData(data);

      // Extract order data from embed_data
      let embedData;
      try {
        embedData = JSON.parse(callbackData.embed_data);
      } catch (e) {
        console.error('Error parsing embed_data:', e);
        return res.json({
          return_code: -1,
          return_message: 'Dữ liệu không hợp lệ',
        });
      }

      // Use orderObjectId (_id) để tìm order trong database
      const orderObjectId = embedData.orderObjectId;
      const orderIdForVerify = embedData.orderId;  // Dùng để verify thông tin

      // Find order by MongoDB _id
      const order = await Order.findById(orderObjectId);

      if (!order) {
        return res.json({
          return_code: 0,
          return_message: 'Không tìm thấy đơn hàng',
        });
      }

      // Verify order information matches
      if (order.orderID !== orderIdForVerify) {
        console.warn('Order verification failed:', {
          expected: order.orderID,
          received: orderIdForVerify
        });
        return res.json({
          return_code: -1,
          return_message: 'Thông tin đơn hàng không khớp',
        });
      }

      // ZaloPay v2 CHỈ callback khi thanh toán thành công — payload data không
      // có return_code. Check `callbackData.return_code === 1` luôn sai, khiến
      // mọi giao dịch thành công bị đánh dấu failed.
      // Gán idempotent: ZaloPay có thể callback lại cùng một giao dịch.
      order.paymentStatus = 'completed';
      order.orderStatus = 'confirmed';
      order.paymentData = {
        ...order.paymentData,
        transactionId: callbackData.app_trans_id,
        status: 'completed',
        completedAt: new Date(),
        zaloPayData: callbackData,
      };
      await order.save();

      return res.json({
        return_code: 1,
        return_message: 'success',
      });
    } catch (error) {
      console.error('Error handling ZaloPay callback:', error);
      // 0 => ZaloPay callback lại, tránh mất giao dịch vì lỗi tạm thời
      res.json({
        return_code: 0,
        return_message: error.message || 'Lỗi xử lý callback',
      });
    }
  }

  /**
   * GET /api/payment/zalopay/:orderId/status
   * Query ZaloPay payment status
   */
  async checkZaloPayStatus(req, res) {
    try {
      const userId = req.user._id;
      const { orderId } = req.params;

      // Get order
      const order = await Order.findOne({
        _id: orderId,
        userId: userId,
      });

      if (!order) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy đơn hàng',
        });
      }

      // appTransId được lưu ngay khi tạo yêu cầu thanh toán; transactionId chỉ có
      // sau khi callback về, nên dùng nó ở đây thì luôn báo thiếu dữ liệu.
      const appTransId = order.paymentData?.appTransId || order.paymentData?.transactionId;
      if (!appTransId) {
        return res.status(400).json({
          success: false,
          message: 'Đơn hàng không có dữ liệu thanh toán ZaloPay',
        });
      }

      // Query payment status from ZaloPay
      const paymentStatus = await ZaloPayService.queryPaymentStatus(appTransId);

      res.json({
        success: true,
        paymentStatus,
        orderPaymentStatus: order.paymentStatus,
      });
    } catch (error) {
      console.error('Error checking ZaloPay status:', error);
      res.status(500).json({
        success: false,
        message: 'Lỗi khi kiểm tra trạng thái thanh toán',
        error: error.message,
      });
    }
  }

  /**
   * POST /payment/vnpay/create
   * Tạo URL thanh toán VNPay cho một đơn hàng.
   */
  async createVNPayPayment(req, res) {
    try {
      const userId = req.user._id;
      const { orderId, bankCode } = req.body;

      if (!VNPAY_CONFIG.TMN_CODE || !VNPAY_CONFIG.HASH_SECRET) {
        return res.status(500).json({
          success: false,
          message: 'Chưa cấu hình VNP_TMNCODE / VNP_HASH_SECRET trong .env',
        });
      }

      if (!orderId) {
        return res.status(400).json({ success: false, message: 'Vui lòng cung cấp ID đơn hàng' });
      }

      const order = await Order.findOne({ _id: orderId, userId });
      if (!order) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng' });
      }
      if (order.paymentMethod !== 'vnpay') {
        return res.status(400).json({
          success: false,
          message: 'Đơn hàng này không được cấu hình thanh toán VNPay',
        });
      }
      if (order.paymentStatus === 'completed') {
        return res.status(400).json({ success: false, message: 'Đơn hàng này đã được thanh toán' });
      }

      // vnp_TxnRef phải duy nhất mỗi lần tạo giao dịch, nếu không VNPay báo trùng
      // khi khách bấm thanh toán lại cho cùng đơn.
      const txnRef = `${order.orderID}_${Date.now().toString().slice(-6)}`;

      const paymentUrl = VNPayService.createPaymentUrl({
        txnRef,
        amount: order.finalTotal,
        orderInfo: `Thanh toan don hang ${order.orderID}`,
        ipAddr: VNPayService.getClientIp(req),
        bankCode,
      });

      order.paymentData = {
        ...order.paymentData,
        appTransId: txnRef,
        provider: 'vnpay',
        status: 'pending',
        createdAt: new Date(),
      };
      await order.save();

      res.json({
        success: true,
        message: 'Tạo yêu cầu thanh toán thành công',
        paymentUrl,
        txnRef,
      });
    } catch (error) {
      console.error('Error creating VNPay payment:', error);
      res.status(500).json({
        success: false,
        message: 'Lỗi khi tạo yêu cầu thanh toán',
        error: error.message,
      });
    }
  }

  /**
   * GET /payment/vnpay/return
   * VNPay điều hướng TRÌNH DUYỆT khách về đây. Verify chữ ký (cần HASH_SECRET
   * nên phải làm ở BE), cập nhật đơn, rồi redirect sang trang kết quả của FE.
   */
  async handleVNPayReturn(req, res) {
    const fe = VNPAY_CONFIG.CLIENT_URL;
    try {
      const query = req.query;

      if (!VNPayService.verifySignature(query)) {
        return res.redirect(`${fe}/my-orders?vnp_error=invalid_signature`);
      }

      const order = await Order.findOne({ 'paymentData.appTransId': query.vnp_TxnRef });
      if (!order) {
        return res.redirect(`${fe}/my-orders?vnp_error=order_not_found`);
      }

      const result = await applyVNPayResult(order, query);
      const status = result === 'failed' ? 'failed' : 'success';

      // Trang kết quả sẵn có của FE: /order/:orderId/payment-result
      return res.redirect(
        `${fe}/order/${order._id}/payment-result?provider=vnpay&status=${status}&code=${query.vnp_ResponseCode}`
      );
    } catch (error) {
      console.error('Error handling VNPay return:', error);
      return res.redirect(`${fe}/my-orders?vnp_error=server_error`);
    }
  }

  /**
   * GET /payment/vnpay/ipn
   * Webhook server-to-server của VNPay — đây mới là nguồn chốt trạng thái
   * thanh toán (Return URL có thể không bao giờ chạy nếu khách đóng trình duyệt).
   * Phải trả đúng RspCode theo contract của VNPay.
   */
  async handleVNPayIPN(req, res) {
    try {
      const query = req.query;

      if (!VNPayService.verifySignature(query)) {
        return res.json({ RspCode: '97', Message: 'Checksum failed' });
      }

      const order = await Order.findOne({ 'paymentData.appTransId': query.vnp_TxnRef });
      if (!order) {
        return res.json({ RspCode: '01', Message: 'Order not found' });
      }

      // VNPay gửi số tiền đã nhân 100
      if (Number(query.vnp_Amount) !== Math.round(order.finalTotal) * 100) {
        return res.json({ RspCode: '04', Message: 'Invalid amount' });
      }

      const result = await applyVNPayResult(order, query);
      if (result === 'already') {
        return res.json({ RspCode: '02', Message: 'Order already confirmed' });
      }

      return res.json({ RspCode: '00', Message: 'Confirm Success' });
    } catch (error) {
      console.error('Error handling VNPay IPN:', error);
      return res.json({ RspCode: '99', Message: 'Unknown error' });
    }
  }
}

export default new PaymentController();
