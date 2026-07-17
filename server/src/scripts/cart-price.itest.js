/**
 * Integration test: giỏ hàng phải tính GIÁ KHUYẾN MÃI, không phải giá gốc.
 * Chạy: node src/scripts/cart-price.itest.js   (cần Mongo + server đang chạy)
 * Env:  BASE_URL (mặc định http://localhost:5099)
 *
 * Tự tạo dữ liệu tạm và tự dọn sau khi chạy.
 */
import assert from 'assert';
import axios from 'axios';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import 'dotenv/config';
import userModel from '../models/user.model.js';
import sessionModel from '../models/session.model.js';
import productModel from '../models/product.model.js';
import categoryModel from '../models/category.model.js';
import cartModel from '../models/cart.model.js';

const BASE_URL = process.env.BASE_URL || 'http://localhost:5099';
const stamp = Date.now();
const email = `itest_cart_${stamp}@example.com`;
const password = 'Test@12345';

const PRICE = 1000000;
const DISCOUNT_PRICE = 800000;

const http = axios.create({ baseURL: BASE_URL, validateStatus: () => true });

const ids = { user: null, category: null, productSale: null, productPlain: null };

const run = async () => {
  await mongoose.connect(process.env.DATABASE_URL);

  const user = await userModel.create({
    fullname: 'Cart Price Test',
    email,
    password: await bcrypt.hash(password, 10),
    type: 'login',
  });
  ids.user = user._id;

  const category = await categoryModel.create({ name: `itest-cat-${stamp}` });
  ids.category = category._id;

  // Dịch vụ ĐANG giảm giá: UI hiện 800k, giỏ phải tính 800k
  const productSale = await productModel.create({
    name: `itest-sale-${stamp}`,
    price: PRICE,
    discountPrice: DISCOUNT_PRICE,
    category: category._id,
    serviceType: 'package',
  });
  ids.productSale = productSale._id;

  // Dịch vụ KHÔNG giảm giá: vẫn phải tính giá gốc
  const productPlain = await productModel.create({
    name: `itest-plain-${stamp}`,
    price: PRICE,
    category: category._id,
    serviceType: 'package',
  });
  ids.productPlain = productPlain._id;

  const login = await http.post('/account/login', { email, password });
  assert.strictEqual(login.data.code, 'success', `login thất bại: ${login.data.message}`);
  const auth = { Authorization: `Bearer ${login.data.accessToken}` };

  // 1. Thêm dịch vụ đang giảm giá vào giỏ
  const add = await http.post(
    '/cart/add',
    { serviceId: productSale._id.toString(), quantity: 1, selectedOptions: {} },
    { headers: auth }
  );
  assert.strictEqual(add.status, 200, `add to cart phải 200, nhận ${add.status}: ${add.data.message}`);

  // 2. Giỏ phải chốt giá khuyến mãi — đây là bug đã sửa (trước đây lưu 1.000.000)
  const cart = await http.get('/cart', { headers: auth });
  assert.strictEqual(cart.status, 200, 'get cart phải 200');
  const item = cart.data.cart.items.find(
    (i) => (i.serviceId._id || i.serviceId).toString() === productSale._id.toString()
  );
  assert.ok(item, 'dịch vụ vừa thêm phải có trong giỏ');
  assert.strictEqual(
    item.price,
    DISCOUNT_PRICE,
    `Giỏ phải tính giá KM ${DISCOUNT_PRICE}, nhưng nhận ${item.price} (giá gốc là ${PRICE})`
  );

  // 3. Tổng tiền phải tính theo giá KM
  assert.strictEqual(
    cart.data.cart.totalPrice,
    DISCOUNT_PRICE,
    `totalPrice phải là ${DISCOUNT_PRICE}, nhận ${cart.data.cart.totalPrice}`
  );

  // 4. Dịch vụ không giảm giá vẫn giữ giá gốc (fix không được làm hỏng ca này)
  await http.post(
    '/cart/add',
    { serviceId: productPlain._id.toString(), quantity: 1, selectedOptions: {} },
    { headers: auth }
  );
  const cart2 = await http.get('/cart', { headers: auth });
  const plainItem = cart2.data.cart.items.find(
    (i) => (i.serviceId._id || i.serviceId).toString() === productPlain._id.toString()
  );
  assert.strictEqual(plainItem.price, PRICE, 'dịch vụ không giảm giá phải giữ giá gốc');

  // 5. Thêm lại cùng dịch vụ => tăng số lượng, giá vẫn là giá KM
  await http.post(
    '/cart/add',
    { serviceId: productSale._id.toString(), quantity: 2, selectedOptions: {} },
    { headers: auth }
  );
  const cart3 = await http.get('/cart', { headers: auth });
  const again = cart3.data.cart.items.find(
    (i) => (i.serviceId._id || i.serviceId).toString() === productSale._id.toString()
  );
  assert.strictEqual(again.quantity, 3, 'số lượng phải cộng dồn thành 3');
  assert.strictEqual(again.price, DISCOUNT_PRICE, 'thêm lại vẫn phải giữ giá KM');

  console.log('✅ cart price: tất cả check đã pass');
};

run()
  .catch((e) => {
    console.error('❌ FAIL:', e.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (ids.user) {
      await cartModel.deleteMany({ userId: ids.user });
      await sessionModel.deleteMany({ userID: ids.user });
      await userModel.deleteOne({ _id: ids.user });
    }
    if (ids.productSale) await productModel.deleteOne({ _id: ids.productSale });
    if (ids.productPlain) await productModel.deleteOne({ _id: ids.productPlain });
    if (ids.category) await categoryModel.deleteOne({ _id: ids.category });
    await mongoose.disconnect();
  });
