import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { Staff } from '../src/modules/staff/staff.model.js';
import { STAFF_RULES, loginStaff, upsertStaff } from '../src/modules/staff/staff.service.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
const EMAIL = 'btc@example.com';
const PASSWORD = 'mat-khau-thu-123';
const login = (body) => request(app).post('/api/auth/staff/login').send(body);

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  await upsertStaff({ email: EMAIL, name: 'Ban Tổ chức', password: PASSWORD });
});

test('đăng nhập đúng thì nhận phiên Ban Tổ chức và đọc được thông tin của mình', async () => {
  const res = await login({ email: 'BTC@Example.com', password: PASSWORD });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.staff, { email: EMAIL, name: 'Ban Tổ chức', role: 'sys_admin' });
  assert.equal(res.text.includes('passwordHash'), false);

  const me = await request(app).get('/api/staff/me').set('authorization', `Bearer ${res.body.staffToken}`);
  assert.equal(me.status, 200);
  assert.equal(me.body.staff.email, EMAIL);
});

test('cơ sở dữ liệu không lưu mật khẩu gốc', async () => {
  const staff = await Staff.findOne({ email: EMAIL }).lean();
  assert.equal(JSON.stringify(staff).includes(PASSWORD), false);
});

test('sai mật khẩu và email không tồn tại trả cùng một lỗi', async () => {
  const wrong = await login({ email: EMAIL, password: 'sai-mat-khau' });
  const missing = await login({ email: 'khong-co@example.com', password: PASSWORD });
  assert.equal(wrong.status, 401);
  assert.equal(missing.status, 401);
  assert.deepEqual(wrong.body, missing.body);
  assert.equal(wrong.body.error.code, 'BAD_CREDENTIALS');
});

test('sai quá số lần cho phép thì khóa, hết thời gian khóa thì vào lại được', async () => {
  for (let i = 0; i < STAFF_RULES.maxFailedLogins; i++) await login({ email: EMAIL, password: 'sai' });
  const locked = await login({ email: EMAIL, password: PASSWORD });
  assert.equal(locked.status, 429);
  assert.equal(locked.body.error.code, 'STAFF_LOCKED');

  const later = new Date(Date.now() + (STAFF_RULES.lockMinutes + 1) * 60 * 1000);
  const staff = await loginStaff(EMAIL, PASSWORD, later);
  assert.equal(staff.email, EMAIL);
});

test('phiên thí sinh hoặc không có phiên thì không vào được phần của Ban Tổ chức', async () => {
  const none = await request(app).get('/api/staff/me');
  assert.equal(none.status, 401);
  const fake = await request(app).get('/api/staff/me').set('authorization', 'Bearer khong-phai-ve');
  assert.equal(fake.status, 401);
});

test('đặt lại mật khẩu cho email đã có thì mật khẩu cũ hết dùng được', async () => {
  await upsertStaff({ email: EMAIL, name: 'Ban Tổ chức', password: 'mat-khau-moi-456' });
  assert.equal((await login({ email: EMAIL, password: PASSWORD })).status, 401);
  assert.equal((await login({ email: EMAIL, password: 'mat-khau-moi-456' })).status, 200);
  assert.equal(await Staff.countDocuments(), 1);
});

test('mật khẩu quá ngắn bị từ chối khi tạo tài khoản', async () => {
  await assert.rejects(() => upsertStaff({ email: 'x@example.com', name: 'X', password: 'ngan' }), /ít nhất/);
});
