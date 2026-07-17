/**
 * Integration test cho luồng refresh token (cần Mongo + server đang chạy).
 * Chạy: node src/scripts/auth-refresh.itest.js
 * Env:  BASE_URL (mặc định http://localhost:5099)
 *
 * Tự tạo user tạm và tự xoá sau khi chạy.
 */
import assert from 'assert';
import axios from 'axios';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import 'dotenv/config';
import userModel from '../models/user.model.js';
import sessionModel from '../models/session.model.js';

const BASE_URL = process.env.BASE_URL || 'http://localhost:5099';
const email = `itest_${Date.now()}@example.com`;
const password = 'Test@12345';

const http = axios.create({ baseURL: BASE_URL, validateStatus: () => true });

let userId = null;

const run = async () => {
  await mongoose.connect(process.env.DATABASE_URL);

  const user = await userModel.create({
    fullname: 'Integration Test',
    email,
    password: await bcrypt.hash(password, 10),
    type: 'login',
  });
  userId = user._id;

  // 1. Login phải trả accessToken VÀ set cookie refreshToken
  const login = await http.post('/account/login', { email, password });
  assert.strictEqual(login.data.code, 'success', `login thất bại: ${login.data.message}`);
  assert.ok(login.data.accessToken, 'login phải trả accessToken');

  const setCookie = login.headers['set-cookie'];
  assert.ok(setCookie && setCookie.length, 'login PHẢI set cookie refreshToken');
  const refreshCookie = setCookie.find((c) => c.startsWith('refreshToken='));
  assert.ok(refreshCookie, 'phải có cookie tên refreshToken');

  // 2. Cookie không được là SameSite=None mà thiếu Secure — browser sẽ vứt đi.
  //    Đây chính là bug đã sửa.
  const hasSameSiteNone = /SameSite=None/i.test(refreshCookie);
  const hasSecure = /;\s*Secure/i.test(refreshCookie);
  assert.ok(
    !hasSameSiteNone || hasSecure,
    `Cookie SameSite=None mà không Secure => browser từ chối. Nhận được: ${refreshCookie}`
  );

  // 3. Refresh bằng cookie phải trả access token MỚI
  const refresh = await http.post('/account/refresh', null, {
    headers: { Cookie: refreshCookie.split(';')[0] },
  });
  assert.strictEqual(refresh.status, 200, `refresh phải 200, nhận ${refresh.status}`);
  assert.strictEqual(refresh.data.code, 'success', `refresh thất bại: ${refresh.data.message}`);
  assert.ok(refresh.data.accessToken, 'refresh phải trả accessToken');
  assert.strictEqual(refresh.data.user.email, email, 'refresh phải trả đúng user');

  // 4. Access token mới phải dùng được thật
  const profile = await http.get('/user/profile', {
    headers: { Authorization: `Bearer ${refresh.data.accessToken}` },
  });
  assert.strictEqual(profile.status, 200, 'token mới từ refresh phải gọi được API cần auth');

  // 5. Không có cookie => 401 (không phải 500)
  const noCookie = await http.post('/account/refresh');
  assert.strictEqual(noCookie.status, 401, 'refresh không cookie phải trả 401');

  // 6. Refresh token bịa => 401
  const bogus = await http.post('/account/refresh', null, {
    headers: { Cookie: 'refreshToken=khong-ton-tai-abc123' },
  });
  assert.strictEqual(bogus.status, 401, 'refresh token sai phải trả 401');

  console.log('✅ auth refresh: tất cả check đã pass');
};

run()
  .catch((e) => {
    console.error('❌ FAIL:', e.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (userId) {
      await userModel.deleteOne({ _id: userId });
      await sessionModel.deleteMany({ userID: userId });
    }
    await mongoose.disconnect();
  });
