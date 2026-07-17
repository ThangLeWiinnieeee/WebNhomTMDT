/**
 * Self-check cho verify MAC callback ZaloPay v2.
 * Chạy: node src/helpers/zalopay.helper.test.js
 */
import assert from 'assert';
import crypto from 'crypto';
import ZaloPayService from './zalopay.helper.js';
import ZALOPAY_CONFIG from '../config/zalopay.config.js';

// ZaloPay ký callback: mac = HMAC-SHA256(dataStr, KEY2)
const signLikeZaloPay = (dataStr) =>
  crypto.createHmac('sha256', ZALOPAY_CONFIG.KEY2).update(dataStr).digest('hex');

const dataStr = JSON.stringify({
  app_id: ZALOPAY_CONFIG.APP_ID,
  app_trans_id: '250717000001123456',
  amount: 5500000,
  embed_data: JSON.stringify({ orderId: '250717001', orderObjectId: 'abc123' }),
  zp_trans_id: 987654321,
});

// 1. MAC hợp lệ phải được chấp nhận
assert.strictEqual(
  ZaloPayService.verifyMacSignature({ data: dataStr, mac: signLikeZaloPay(dataStr) }),
  true,
  'MAC do ZaloPay ký phải verify thành công'
);

// 2. MAC sai phải bị từ chối
assert.strictEqual(
  ZaloPayService.verifyMacSignature({ data: dataStr, mac: 'deadbeef' }),
  false,
  'MAC sai phải bị từ chối'
);

// 3. Data bị sửa (đổi số tiền) phải bị từ chối
assert.strictEqual(
  ZaloPayService.verifyMacSignature({
    data: dataStr.replace('5500000', '1'),
    mac: signLikeZaloPay(dataStr),
  }),
  false,
  'Data bị sửa phải bị từ chối'
);

// 4. Công thức cũ (nối '|KEY2' vào message) không bao giờ khớp MAC thật.
//    Đây chính là bug đã sửa — giữ lại để không ai vô tình quay về cách cũ.
const oldFormulaMac = crypto
  .createHmac('sha256', ZALOPAY_CONFIG.KEY2)
  .update(dataStr + '|' + ZALOPAY_CONFIG.KEY2)
  .digest('hex');
assert.notStrictEqual(
  oldFormulaMac,
  signLikeZaloPay(dataStr),
  'Công thức cũ phải khác MAC thật (nếu bằng nhau thì test này vô nghĩa)'
);

// 5. Callback URL không được có tiền tố /api (routes mount ở '/payment')
assert.ok(
  !ZALOPAY_CONFIG.CALLBACK_URL.includes('/api/payment'),
  'CALLBACK_URL không được chứa /api/payment — route thật là /payment/zalopay/callback'
);

console.log('✅ zalopay.helper: tất cả check đã pass');
