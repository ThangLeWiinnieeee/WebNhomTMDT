/**
 * VNPay Configuration
 * API v2.1.0
 * Tài liệu: https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html
 */
// File này đọc process.env ngay lúc import, mà index.js lại import routes TRƯỚC
// 'dotenv/config'. Không tự nạp ở đây thì config rỗng và mọi thứ phụ thuộc vào
// thứ tự import tình cờ của các module khác.
import 'dotenv/config';

const SERVER_URL = process.env.SERVER_URL || 'http://localhost:5001';

const VNPAY_CONFIG = {
  // Mã website tại VNPay (lấy ở https://sandbox.vnpayment.vn/)
  TMN_CODE: process.env.VNP_TMNCODE,

  // Chuỗi bí mật dùng ký HMAC-SHA512
  HASH_SECRET: process.env.VNP_HASH_SECRET,

  // Endpoint tạo URL thanh toán
  URL: process.env.VNP_URL || 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',

  // Endpoint truy vấn giao dịch
  API_URL: process.env.VNP_API_URL || 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction',

  // Nơi VNPay điều hướng TRÌNH DUYỆT khách về sau khi thanh toán.
  // Trỏ vào BE để verify chữ ký (cần HASH_SECRET, không để lộ ra FE được),
  // xong BE mới redirect tiếp về trang kết quả của FE.
  RETURN_URL: process.env.VNP_RETURN_URL || `${SERVER_URL}/payment/vnpay/return`,

  // Trang kết quả phía FE (BE redirect về đây sau khi verify)
  CLIENT_URL: process.env.CLIENT_URL || 'http://localhost:5173',

  VERSION: '2.1.0',
  COMMAND: 'pay',
  CURR_CODE: 'VND',
  LOCALE: 'vn',
  ORDER_TYPE: 'other',
};

export default VNPAY_CONFIG;
