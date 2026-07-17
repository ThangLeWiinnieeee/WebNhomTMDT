/**
 * Integration test luồng VNPay (cần Mongo + server đang chạy).
 * Chạy: node src/scripts/vnpay-flow.itest.js
 * Env:  BASE_URL (mặc định http://localhost:5099)
 *
 * Giả lập VNPay: tự ký callback bằng HASH_SECRET rồi gọi Return URL và IPN,
 * nên test được TOÀN BỘ luồng mà không cần ngrok hay bấm tay trên sandbox.
 * Tự tạo và tự dọn dữ liệu tạm.
 */
import assert from 'assert';
import axios from 'axios';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import 'dotenv/config';
import userModel from '../models/user.model.js';
import sessionModel from '../models/session.model.js';
import productModel from '../models/product.model.js';
import categoryModel from '../models/category.model.js';
import cartModel from '../models/cart.model.js';
import orderModel from '../models/order.model.js';
import VNPayService from '../helpers/vnpay.helper.js';
import VNPAY_CONFIG from '../config/vnpay.config.js';

const BASE_URL = process.env.BASE_URL || 'http://localhost:5099';
const stamp = Date.now();
const email = `itest_vnp_${stamp}@example.com`;
const password = 'Test@12345';

const http = axios.create({
  baseURL: BASE_URL,
  validateStatus: () => true,
  maxRedirects: 0, // muốn tự xem redirect, không đi theo
});

const ids = { user: null, category: null, product: null, order: null };

/** Ký query đúng cách VNPay ký, để giả lập callback thật */
const signAsVNPay = (params) => {
  const sorted = VNPayService.sortObject(params);
  const signData = Object.keys(sorted).map((k) => `${k}=${sorted[k]}`).join('&');
  return crypto
    .createHmac('sha512', VNPAY_CONFIG.HASH_SECRET)
    .update(Buffer.from(signData, 'utf-8'))
    .digest('hex');
};

const run = async () => {
  await mongoose.connect(process.env.DATABASE_URL);

  const user = await userModel.create({
    fullname: 'VNPay Test',
    email,
    password: await bcrypt.hash(password, 10),
    type: 'login',
  });
  ids.user = user._id;

  const category = await categoryModel.create({ name: `itest-vnp-cat-${stamp}` });
  ids.category = category._id;

  const product = await productModel.create({
    name: `itest-vnp-sv-${stamp}`,
    price: 2000000,
    category: category._id,
    serviceType: 'package',
  });
  ids.product = product._id;

  const login = await http.post('/account/login', { email, password });
  assert.strictEqual(login.data.code, 'success', `login thất bại: ${login.data.message}`);
  const auth = { Authorization: `Bearer ${login.data.accessToken}` };

  await http.post('/cart/add', { serviceId: product._id.toString(), quantity: 1 }, { headers: auth });

  // 1. Tạo đơn với paymentMethod = 'vnpay' (enum phải chấp nhận, nếu không sẽ fail validation)
  const orderRes = await http.post(
    '/orders',
    {
      customerInfo: {
        fullName: 'VNPay Test',
        email,
        phone: '0900000000',
        address: '123 Test',
      },
      paymentMethod: 'vnpay',
      eventDate: new Date(Date.now() + 30 * 86400000).toISOString(),
    },
    { headers: auth }
  );
  assert.strictEqual(orderRes.status, 200, `tạo đơn phải 200: ${JSON.stringify(orderRes.data)}`);
  const order = orderRes.data.order;
  ids.order = order._id;
  assert.strictEqual(order.paymentMethod, 'vnpay', "enum paymentMethod phải nhận 'vnpay'");

  // 2. Tạo URL thanh toán
  const create = await http.post('/payment/vnpay/create', { orderId: order._id }, { headers: auth });
  assert.strictEqual(create.status, 200, `create phải 200: ${JSON.stringify(create.data)}`);
  assert.ok(create.data.paymentUrl?.startsWith(VNPAY_CONFIG.URL), 'phải trả URL VNPay');
  const txnRef = create.data.txnRef;
  assert.ok(txnRef, 'phải trả txnRef');

  // txnRef phải được LƯU vào DB, nếu không return/IPN không tìm ra đơn
  const saved = await orderModel.findById(order._id);
  assert.strictEqual(saved.paymentData.appTransId, txnRef, 'appTransId phải được lưu vào order');

  const amount = String(Math.round(order.finalTotal) * 100);

  // 3. IPN chữ ký SAI => phải trả 97 và KHÔNG đổi trạng thái đơn
  const badParams = {
    vnp_Amount: amount,
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TxnRef: txnRef,
    vnp_TmnCode: VNPAY_CONFIG.TMN_CODE,
    vnp_SecureHash: 'sai'.repeat(20),
  };
  const badIpn = await http.get('/payment/vnpay/ipn', { params: badParams });
  assert.strictEqual(badIpn.data.RspCode, '97', 'chữ ký sai phải trả RspCode 97');
  const afterBad = await orderModel.findById(order._id);
  assert.notStrictEqual(afterBad.paymentStatus, 'completed', 'chữ ký sai KHÔNG được đánh dấu đã trả tiền');

  // 4. IPN sai SỐ TIỀN (chữ ký hợp lệ) => phải trả 04
  const wrongAmt = {
    vnp_Amount: '1',
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TxnRef: txnRef,
    vnp_TmnCode: VNPAY_CONFIG.TMN_CODE,
    vnp_TransactionNo: '99999',
  };
  wrongAmt.vnp_SecureHash = signAsVNPay(wrongAmt);
  const wrongAmtRes = await http.get('/payment/vnpay/ipn', { params: wrongAmt });
  assert.strictEqual(wrongAmtRes.data.RspCode, '04', 'sai số tiền phải trả RspCode 04');

  // 5. IPN hợp lệ => 00 và đơn được đánh dấu đã thanh toán
  const good = {
    vnp_Amount: amount,
    vnp_BankCode: 'NCB',
    vnp_OrderInfo: `Thanh toan don hang ${order.orderID}`,
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TxnRef: txnRef,
    vnp_TmnCode: VNPAY_CONFIG.TMN_CODE,
    vnp_TransactionNo: '14012345',
  };
  good.vnp_SecureHash = signAsVNPay(good);

  const ipn = await http.get('/payment/vnpay/ipn', { params: good });
  assert.strictEqual(ipn.data.RspCode, '00', `IPN hợp lệ phải trả 00, nhận ${ipn.data.RspCode}`);

  const paid = await orderModel.findById(order._id);
  assert.strictEqual(paid.paymentStatus, 'completed', 'đơn phải thành completed');
  assert.strictEqual(paid.orderStatus, 'confirmed', 'đơn phải thành confirmed');
  assert.strictEqual(paid.paymentData.transactionId, '14012345', 'phải lưu mã giao dịch VNPay');

  // 6. IPN lặp lại => 02 (idempotent, không cộng tiền hai lần)
  const again = await http.get('/payment/vnpay/ipn', { params: good });
  assert.strictEqual(again.data.RspCode, '02', 'IPN lặp phải trả 02 Order already confirmed');

  // 7. Return URL hợp lệ => redirect về trang kết quả của FE (không phải domain lạ)
  const ret = await http.get('/payment/vnpay/return', { params: good });
  assert.strictEqual(ret.status, 302, `return phải redirect (302), nhận ${ret.status}`);
  const location = ret.headers.location;
  assert.ok(location.startsWith(VNPAY_CONFIG.CLIENT_URL), `phải redirect về FE, nhận: ${location}`);
  assert.ok(location.includes(`/order/${order._id}/payment-result`), 'phải về đúng trang kết quả');
  assert.ok(location.includes('provider=vnpay'), 'phải kèm provider=vnpay để FE biết đường xử lý');

  // 8. Return URL chữ ký sai => không được đưa về trang "thành công"
  const badRet = await http.get('/payment/vnpay/return', { params: badParams });
  assert.strictEqual(badRet.status, 302, 'return chữ ký sai vẫn redirect');
  assert.ok(
    badRet.headers.location.includes('invalid_signature'),
    'chữ ký sai phải báo lỗi, không được coi là thanh toán thành công'
  );

  console.log('✅ vnpay flow: tất cả check đã pass');
};

run()
  .catch((e) => {
    console.error('❌ FAIL:', e.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (ids.order) await orderModel.deleteOne({ _id: ids.order });
    if (ids.user) {
      await cartModel.deleteMany({ userId: ids.user });
      await sessionModel.deleteMany({ userID: ids.user });
      await userModel.deleteOne({ _id: ids.user });
    }
    if (ids.product) await productModel.deleteOne({ _id: ids.product });
    if (ids.category) await categoryModel.deleteOne({ _id: ids.category });
    await mongoose.disconnect();
  });
