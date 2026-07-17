import crypto from 'crypto';
import VNPAY_CONFIG from '../config/vnpay.config.js';

/**
 * VNPay v2.1.0 helper.
 *
 * Chữ ký VNPay rất kén: params phải sort theo alphabet, value phải
 * encodeURIComponent với %20 đổi thành '+', rồi nối 'k=v&k2=v2' và ký
 * HMAC-SHA512 bằng HASH_SECRET. Sai một bước là chữ ký không khớp.
 */
class VNPayService {
  /**
   * Sort key theo alphabet + encode value đúng cách VNPay ký.
   * @param {Object} obj
   * @returns {Object} object đã sort, value đã encode
   */
  static sortObject(obj) {
    const sorted = {};
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== '' && obj[k] !== null && obj[k] !== undefined)
      .map((k) => encodeURIComponent(k))
      .sort();

    for (const key of keys) {
      sorted[key] = encodeURIComponent(obj[key]).replace(/%20/g, '+');
    }
    return sorted;
  }

  /**
   * Nối chuỗi để ký. Value đã được encode ở sortObject nên KHÔNG encode lại.
   */
  static buildSignData(sortedParams) {
    return Object.keys(sortedParams)
      .map((k) => `${k}=${sortedParams[k]}`)
      .join('&');
  }

  static sign(signData) {
    return crypto
      .createHmac('sha512', VNPAY_CONFIG.HASH_SECRET)
      .update(Buffer.from(signData, 'utf-8'))
      .digest('hex');
  }

  /**
   * Thời gian dạng yyyyMMddHHmmss theo GMT+7 (VNPay bắt buộc).
   * Tính bằng UTC getter + offset nên đúng kể cả khi server chạy múi giờ khác.
   */
  static formatVNTime(date = new Date()) {
    const gmt7 = new Date(date.getTime() + 7 * 60 * 60 * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return (
      gmt7.getUTCFullYear() +
      pad(gmt7.getUTCMonth() + 1) +
      pad(gmt7.getUTCDate()) +
      pad(gmt7.getUTCHours()) +
      pad(gmt7.getUTCMinutes()) +
      pad(gmt7.getUTCSeconds())
    );
  }

  /**
   * Tạo URL thanh toán VNPay.
   * @param {Object} data
   * @param {string} data.txnRef - Mã giao dịch, duy nhất theo ngày (<=34 ký tự)
   * @param {number} data.amount - Số tiền VND (chưa nhân 100)
   * @param {string} data.orderInfo - Mô tả đơn hàng
   * @param {string} data.ipAddr - IP của khách
   * @param {string} [data.bankCode] - Để trống thì VNPay hiện trang chọn ngân hàng
   * @param {number} [data.expireMinutes=15]
   * @returns {string} URL để redirect khách sang
   */
  static createPaymentUrl({ txnRef, amount, orderInfo, ipAddr, bankCode, expireMinutes = 15 }) {
    const now = new Date();

    const params = {
      vnp_Version: VNPAY_CONFIG.VERSION,
      vnp_Command: VNPAY_CONFIG.COMMAND,
      vnp_TmnCode: VNPAY_CONFIG.TMN_CODE,
      vnp_Locale: VNPAY_CONFIG.LOCALE,
      vnp_CurrCode: VNPAY_CONFIG.CURR_CODE,
      vnp_TxnRef: txnRef,
      vnp_OrderInfo: orderInfo,
      vnp_OrderType: VNPAY_CONFIG.ORDER_TYPE,
      // VNPay nhận số tiền đã nhân 100 và phải là số nguyên
      vnp_Amount: Math.round(amount) * 100,
      vnp_ReturnUrl: VNPAY_CONFIG.RETURN_URL,
      vnp_IpAddr: ipAddr,
      vnp_CreateDate: VNPayService.formatVNTime(now),
      vnp_ExpireDate: VNPayService.formatVNTime(new Date(now.getTime() + expireMinutes * 60 * 1000)),
    };

    if (bankCode) params.vnp_BankCode = bankCode;

    const sorted = VNPayService.sortObject(params);
    const signData = VNPayService.buildSignData(sorted);
    sorted.vnp_SecureHash = VNPayService.sign(signData);

    return `${VNPAY_CONFIG.URL}?${VNPayService.buildSignData(sorted)}`;
  }

  /**
   * Verify chữ ký VNPay gửi kèm (dùng cho cả Return URL và IPN).
   * @param {Object} query - req.query (giá trị đã được express decode)
   * @returns {boolean}
   */
  static verifySignature(query) {
    try {
      const received = query.vnp_SecureHash;
      if (!received) return false;

      // Hai field này không tham gia ký
      const params = { ...query };
      delete params.vnp_SecureHash;
      delete params.vnp_SecureHashType;

      const signData = VNPayService.buildSignData(VNPayService.sortObject(params));
      const expected = VNPayService.sign(signData);

      // timingSafeEqual chống so sánh chuỗi lộ thời gian
      const a = Buffer.from(expected, 'utf-8');
      const b = Buffer.from(String(received).toLowerCase(), 'utf-8');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch (error) {
      console.error('Lỗi verify chữ ký VNPay:', error);
      return false;
    }
  }

  /**
   * Lấy IP khách theo định dạng VNPay chấp nhận.
   * IPv6 loopback (::1) lúc chạy local bị VNPay từ chối nên quy về IPv4.
   */
  static getClientIp(req) {
    const raw =
      (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
      req.socket?.remoteAddress ||
      '';
    if (!raw || raw === '::1' || raw === '::ffff:127.0.0.1') return '127.0.0.1';
    return raw.replace(/^::ffff:/, '');
  }
}

export default VNPayService;
