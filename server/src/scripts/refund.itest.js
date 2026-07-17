/**
 * Integration test luồng hoàn tiền (cần Mongo + server đang chạy).
 * Chạy: node src/scripts/refund.itest.js
 * Env:  BASE_URL (mặc định http://localhost:5001)
 *
 * Tự tạo và tự dọn dữ liệu tạm.
 */
import assert from 'assert';
import axios from 'axios';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import 'dotenv/config';
import User from '../models/user.model.js';
import Category from '../models/category.model.js';
import Product from '../models/product.model.js';
import Order from '../models/order.model.js';
import Cart from '../models/cart.model.js';
import Session from '../models/session.model.js';
import Wallet from '../models/wallet.model.js';
import Transaction from '../models/transaction.model.js';

const BASE = process.env.BASE_URL || 'http://localhost:5001';
const http = axios.create({ baseURL: BASE, validateStatus: () => true });
const stamp = Date.now();
const pw = 'Test@12345';

let user, admin, cat, prod, uAuth, aAuth;

const newOrder = async () => {
  await http.post('/cart/add', { serviceId: prod._id.toString(), quantity: 1 }, { headers: uAuth });
  const res = await http.post('/orders', {
    customerInfo: { fullName: 'RF', email: user.email, phone: '0900000000', address: 'x' },
    paymentMethod: 'cod',
    eventDate: new Date(Date.now() + 30 * 86400000).toISOString(),
  }, { headers: uAuth });
  assert.strictEqual(res.status, 200, `tạo đơn phải 200: ${JSON.stringify(res.data)}`);
  return res.data.order;
};

const walletBalance = async () => (await Wallet.findOne({ userId: user._id }))?.balance || 0;

const run = async () => {
  await mongoose.connect(process.env.DATABASE_URL);
  const hash = await bcrypt.hash(pw, 10);
  user = await User.create({ fullname: 'RF User', email: `rf_u_${stamp}@e.com`, password: hash, type: 'login' });
  admin = await User.create({ fullname: 'RF Admin', email: `rf_a_${stamp}@e.com`, password: hash, type: 'login', role: 'admin' });
  cat = await Category.create({ name: `rf-cat-${stamp}` });
  prod = await Product.create({ name: `rf-sv-${stamp}`, price: 3000000, category: cat._id, serviceType: 'package' });

  try {
    const lu = await http.post('/account/login', { email: user.email, password: pw });
    const la = await http.post('/account/login', { email: admin.email, password: pw });
    uAuth = { Authorization: `Bearer ${lu.data.accessToken}` };
    aAuth = { Authorization: `Bearer ${la.data.accessToken}` };

    // === 1. Gọi refund KHÔNG kèm body không được làm sập server ===
    // (Express 5 để req.body = undefined -> destructure nổ TypeError 500)
    const o1 = await newOrder();
    const noBody = await http.put(`/orders/${o1._id}/refund`, undefined, { headers: uAuth });
    assert.notStrictEqual(noBody.status, 500, `refund không body không được 500: ${JSON.stringify(noBody.data)}`);

    // === 2. Đơn CHƯA thanh toán => không được xin hoàn tiền ===
    assert.strictEqual(noBody.status, 400, 'đơn chưa thanh toán phải bị từ chối');
    assert.match(noBody.data.message, /chưa thanh toán/i);
    assert.strictEqual(await walletBalance(), 0, 'ví phải vẫn là 0');

    // === 3. Admin cũng không được duyệt hoàn cho đơn chưa trả tiền ===
    //     (chặn ở cả 2 đầu vì API có thể bị gọi thẳng, không qua UI)
    await Order.updateOne({ _id: o1._id }, { $set: { 'refund.status': 'requested' } });
    const badApprove = await http.put(`/admin/orders/${o1._id}/refund/approve`, null, { headers: aAuth });
    assert.strictEqual(badApprove.status, 400, 'admin duyệt đơn chưa trả tiền phải bị chặn');
    assert.strictEqual(await walletBalance(), 0, 'ví KHÔNG được cộng tiền cho đơn chưa trả');

    // === 4. Đơn ĐÃ thanh toán đủ => hoàn đúng finalTotal ===
    const o2 = await newOrder();
    await http.put(`/orders/${o2._id}/confirm`, undefined, { headers: uAuth }); // COD -> paymentStatus completed
    const paid = await Order.findById(o2._id);
    assert.strictEqual(paid.paymentStatus, 'completed', 'xác nhận COD phải set paymentStatus=completed');

    const r2 = await http.put(`/orders/${o2._id}/refund`, { reason: 'doi y' }, { headers: uAuth });
    assert.strictEqual(r2.status, 200, `đơn đã trả tiền phải xin hoàn được: ${r2.data.message}`);

    const a2 = await http.put(`/admin/orders/${o2._id}/refund/approve`, null, { headers: aAuth });
    assert.strictEqual(a2.status, 200, `admin duyệt phải 200: ${a2.data.message}`);
    assert.strictEqual(await walletBalance(), paid.finalTotal, 'ví phải được cộng đúng finalTotal');

    const after = await Order.findById(o2._id);
    assert.strictEqual(after.orderStatus, 'refunded');
    assert.strictEqual(after.paymentStatus, 'refunded');
    assert.strictEqual(after.refund.status, 'approved');
    assert.strictEqual(after.refund.amount, paid.finalTotal);

    // === 5. Duyệt lần 2 => không được cộng tiền lần nữa ===
    await Order.updateOne({ _id: o2._id }, { $set: { 'refund.status': 'requested' } });
    const a2b = await http.put(`/admin/orders/${o2._id}/refund/approve`, null, { headers: aAuth });
    assert.strictEqual(a2b.status, 400, 'duyệt lần 2 phải bị chặn');
    assert.strictEqual(await walletBalance(), paid.finalTotal, 'ví KHÔNG được cộng tiền hai lần');

    // === 6. Đơn mới CỌC 30% => chỉ hoàn tiền cọc, không hoàn cả finalTotal ===
    const o3 = await newOrder();
    const deposit = 900000;
    await Order.updateOne({ _id: o3._id }, {
      $set: { 'paymentTracking.depositConfirmed': true, 'paymentTracking.depositAmount': deposit },
    });
    const before = await walletBalance();
    const r3 = await http.put(`/orders/${o3._id}/refund`, { reason: 'huy tiec' }, { headers: uAuth });
    assert.strictEqual(r3.status, 200, `đơn đã cọc phải xin hoàn được: ${r3.data.message}`);
    const a3 = await http.put(`/admin/orders/${o3._id}/refund/approve`, null, { headers: aAuth });
    assert.strictEqual(a3.status, 200, `duyệt đơn cọc phải 200: ${a3.data.message}`);
    assert.strictEqual(
      await walletBalance(), before + deposit,
      `đơn mới cọc ${deposit} chỉ được hoàn đúng tiền cọc, không phải finalTotal`
    );

    console.log('✅ refund: tất cả check đã pass');
  } finally {
    await Order.deleteMany({ userId: user._id });
    await Cart.deleteMany({ userId: user._id });
    await Session.deleteMany({ userID: { $in: [user._id, admin._id] } });
    await Wallet.deleteMany({ userId: user._id });
    await Transaction.deleteMany({ userId: user._id });
    await User.deleteMany({ _id: { $in: [user._id, admin._id] } });
    await Product.deleteOne({ _id: prod._id });
    await Category.deleteOne({ _id: cat._id });
    await mongoose.disconnect();
  }
};

run().catch((e) => { console.error('❌ FAIL:', e.message); process.exitCode = 1; });
