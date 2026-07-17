/**
 * Self-check cho ký / verify chữ ký VNPay v2.1.0.
 * Chạy: node src/helpers/vnpay.helper.test.js
 */
import assert from 'assert';
import crypto from 'crypto';
import 'dotenv/config';
import VNPayService from './vnpay.helper.js';
import VNPAY_CONFIG from '../config/vnpay.config.js';

assert.ok(VNPAY_CONFIG.TMN_CODE, 'Thiếu VNP_TMNCODE trong .env');
assert.ok(VNPAY_CONFIG.HASH_SECRET, 'Thiếu VNP_HASH_SECRET trong .env');

// --- 1. URL thanh toán phải đủ param bắt buộc và có chữ ký ---
const url = VNPayService.createPaymentUrl({
  txnRef: '250717001_123456',
  amount: 5500000,
  orderInfo: 'Thanh toan don hang 250717001',
  ipAddr: '127.0.0.1',
});

const parsed = new URL(url);
const q = parsed.searchParams;

assert.strictEqual(parsed.origin + parsed.pathname, VNPAY_CONFIG.URL, 'sai endpoint VNPay');
assert.strictEqual(q.get('vnp_Version'), '2.1.0');
assert.strictEqual(q.get('vnp_Command'), 'pay');
assert.strictEqual(q.get('vnp_TmnCode'), VNPAY_CONFIG.TMN_CODE);
assert.strictEqual(q.get('vnp_CurrCode'), 'VND');
assert.strictEqual(q.get('vnp_TxnRef'), '250717001_123456');
assert.ok(q.get('vnp_SecureHash'), 'phải có vnp_SecureHash');

// Số tiền phải nhân 100 — sai chỗ này là thu sai tiền khách
assert.strictEqual(q.get('vnp_Amount'), '550000000', 'vnp_Amount phải = số tiền x 100');

// vnp_CreateDate đúng định dạng yyyyMMddHHmmss
assert.match(q.get('vnp_CreateDate'), /^\d{14}$/, 'vnp_CreateDate phải là 14 chữ số');
assert.ok(q.get('vnp_ExpireDate') > q.get('vnp_CreateDate'), 'ExpireDate phải sau CreateDate');

// --- 2. Chữ ký trong URL vừa tạo phải tự verify được (round-trip) ---
const roundTrip = {};
for (const [k, v] of q.entries()) roundTrip[k] = v;
assert.strictEqual(
  VNPayService.verifySignature(roundTrip),
  true,
  'chữ ký của URL do chính ta tạo phải verify thành công'
);

// --- 3. Sửa số tiền => chữ ký phải sai ---
assert.strictEqual(
  VNPayService.verifySignature({ ...roundTrip, vnp_Amount: '100' }),
  false,
  'đổi số tiền mà vẫn verify được là lỗ hổng nghiêm trọng'
);

// --- 4. Thiếu chữ ký => từ chối ---
const noHash = { ...roundTrip };
delete noHash.vnp_SecureHash;
assert.strictEqual(VNPayService.verifySignature(noHash), false, 'thiếu chữ ký phải bị từ chối');

// --- 5. Verify callback do "VNPay" ký (mô phỏng đúng cách VNPay ký) ---
const callback = {
  vnp_Amount: '550000000',
  vnp_BankCode: 'NCB',
  vnp_OrderInfo: 'Thanh toan don hang 250717001',
  vnp_ResponseCode: '00',
  vnp_TmnCode: VNPAY_CONFIG.TMN_CODE,
  vnp_TransactionNo: '14012345',
  vnp_TransactionStatus: '00',
  vnp_TxnRef: '250717001_123456',
};
const sorted = VNPayService.sortObject(callback);
const signData = Object.keys(sorted).map((k) => `${k}=${sorted[k]}`).join('&');
callback.vnp_SecureHash = crypto
  .createHmac('sha512', VNPAY_CONFIG.HASH_SECRET)
  .update(Buffer.from(signData, 'utf-8'))
  .digest('hex');

assert.strictEqual(
  VNPayService.verifySignature(callback),
  true,
  'callback do VNPay ký phải verify thành công'
);

// --- 6. Param có dấu cách phải encode thành '+' đúng cách VNPay ký ---
const spaced = VNPayService.sortObject({ vnp_OrderInfo: 'Thanh toan don hang' });
assert.strictEqual(
  spaced.vnp_OrderInfo,
  'Thanh+toan+don+hang',
  "dấu cách phải thành '+' (VNPay ký kiểu này), không phải %20"
);

// --- 7. Return URL không được trỏ sang domain lạ ---
assert.ok(
  !VNPAY_CONFIG.RETURN_URL.includes('vercel.app'),
  'VNP_RETURN_URL đang trỏ sang app của người khác — khách sẽ bị đưa sang site lạ'
);
assert.ok(
  VNPAY_CONFIG.RETURN_URL.includes('/payment/vnpay/return'),
  'VNP_RETURN_URL phải trỏ vào route /payment/vnpay/return của BE'
);

console.log('✅ vnpay.helper: tất cả check đã pass');
