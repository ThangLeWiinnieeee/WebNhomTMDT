/**
 * Integration test: mọi endpoint trả về "user" đều PHẢI kèm role.
 *
 * verifyTokenThunk gán state.user = payload của /user/profile (thay nguyên
 * object). Endpoint nào quên role là user mất quyền admin dù DB vẫn ghi admin.
 *
 * Chạy: node src/scripts/auth-role.itest.js   (cần Mongo + server đang chạy)
 */
import assert from 'assert';
import axios from 'axios';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import 'dotenv/config';
import User from '../models/user.model.js';
import Session from '../models/session.model.js';

const http = axios.create({ baseURL: process.env.BASE_URL || 'http://localhost:5001', validateStatus: () => true });
const stamp = Date.now();
const pw = 'Test@12345';

const run = async () => {
  await mongoose.connect(process.env.DATABASE_URL);
  const hash = await bcrypt.hash(pw, 10);
  const adminMail = `role_a_${stamp}@e.com`;
  const userMail = `role_u_${stamp}@e.com`;
  const adminU = await User.create({ fullname: 'A', email: adminMail, password: hash, type: 'login', role: 'admin' });
  const plainU = await User.create({ fullname: 'U', email: userMail, password: hash, type: 'login' });

  try {
    // ===== Tài khoản ADMIN =====
    const login = await http.post('/account/login', { email: adminMail, password: pw });
    assert.strictEqual(login.data.user?.role, 'admin', 'login phải trả role=admin');
    const auth = { Authorization: `Bearer ${login.data.accessToken}` };

    // /user/profile: nguồn mà verifyTokenThunk dùng để GHI ĐÈ state.user
    const prof = await http.get('/user/profile', { headers: auth });
    assert.strictEqual(
      prof.data.user?.role, 'admin',
      '/user/profile PHẢI trả role — thiếu là verifyTokenThunk xoá mất quyền admin'
    );

    // /account/refresh cũng trả user
    const cookie = (login.headers['set-cookie'] || []).find((c) => c.startsWith('refreshToken='))?.split(';')[0];
    const ref = await http.post('/account/refresh', null, { headers: { Cookie: cookie } });
    assert.strictEqual(ref.data.user?.role, 'admin', '/account/refresh phải trả role');

    // Cập nhật profile không được làm mất role
    // (tên chỉ được chứa chữ cái + khoảng trắng, có chữ số là bị validate chặn)
    const upd = await http.put('/user/profile', { fullname: 'Admin Doi Ten' }, { headers: auth });
    assert.strictEqual(upd.data.code, 'success', `cập nhật profile phải thành công: ${upd.data.message}`);
    assert.strictEqual(upd.data.user?.role, 'admin', 'PUT /user/profile phải giữ role');

    // Admin thật phải vào được route admin
    const adminOk = await http.get('/admin/orders', { headers: auth });
    assert.notStrictEqual(adminOk.status, 403, 'admin thật không được bị 403');

    // ===== Tài khoản THƯỜNG =====
    const lu = await http.post('/account/login', { email: userMail, password: pw });
    assert.strictEqual(lu.data.user?.role, 'user', 'user thường phải có role=user');
    const uProf = await http.get('/user/profile', { headers: { Authorization: `Bearer ${lu.data.accessToken}` } });
    assert.strictEqual(uProf.data.user?.role, 'user', '/user/profile của user thường phải trả role=user');

    // và KHÔNG được vào route admin
    const denied = await http.get('/admin/orders', { headers: { Authorization: `Bearer ${lu.data.accessToken}` } });
    assert.strictEqual(denied.status, 403, 'user thường phải bị 403 ở route admin');

    console.log('✅ auth role: tất cả check đã pass');
  } finally {
    await Session.deleteMany({ userID: { $in: [adminU._id, plainU._id] } });
    await User.deleteMany({ _id: { $in: [adminU._id, plainU._id] } });
    await mongoose.disconnect();
  }
};

run().catch((e) => { console.error('❌ FAIL:', e.message); process.exitCode = 1; });
