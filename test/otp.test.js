import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { Otp } from '../src/modules/auth/otp.model.js';
import { outbox } from '../src/modules/auth/otp.sender.js';
import { requestOtp, verifyOtp } from '../src/modules/auth/otp.service.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
const PHONE = '0912345678';
const lastCode = () => outbox.at(-1).code;
const minutes = (n) => n * 60 * 1000;

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  outbox.length = 0;
});

test('gửi mã rồi nhập đúng thì nhận vé số điện thoại', async () => {
  const sent = await request(app).post('/api/auth/otp/request').send({ phone: PHONE });
  assert.equal(sent.status, 200);
  assert.deepEqual(sent.body, { expiresIn: 300, resendIn: 60, sendsLeftToday: 2 });
  assert.match(lastCode(), /^\d{6}$/);
  assert.equal(sent.text.includes(lastCode()), false, 'mã không được trả về trong phản hồi');

  const ok = await request(app).post('/api/auth/otp/verify').send({ phone: PHONE, code: lastCode() });
  assert.equal(ok.status, 200);
  assert.equal(jwt.decode(ok.body.phoneToken).phone, PHONE);
});

test('số viết dạng +84 được đưa về dạng 0', async () => {
  await request(app).post('/api/auth/otp/request').send({ phone: '+84 912 345 678' });
  assert.equal(outbox.at(-1).phone, PHONE);
});

test('số không hợp lệ bị từ chối', async () => {
  const res = await request(app).post('/api/auth/otp/request').send({ phone: '12345' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'VALIDATION');
});

test('mã không lưu ở dạng đọc được', async () => {
  await requestOtp(PHONE);
  const doc = await Otp.findOne({ phone: PHONE }).lean();
  assert.equal(JSON.stringify(doc).includes(lastCode()), false);
});

test('gửi lại trước 60 giây bị chặn, sau 60 giây thì được', async () => {
  const t0 = new Date('2027-01-05T03:00:00Z');
  await requestOtp(PHONE, t0);
  await assert.rejects(requestOtp(PHONE, new Date(t0.getTime() + 59_000)), { code: 'OTP_RESEND_WAIT' });
  await requestOtp(PHONE, new Date(t0.getTime() + 60_000));
  assert.equal(outbox.length, 2);
});

test('mỗi số tối đa 3 mã một ngày theo giờ Việt Nam, sang ngày mới được gửi lại', async () => {
  const t0 = new Date('2027-01-05T03:00:00Z');
  for (let i = 0; i < 3; i += 1) await requestOtp(PHONE, new Date(t0.getTime() + minutes(2 * i)));
  await assert.rejects(requestOtp(PHONE, new Date(t0.getTime() + minutes(10))), { code: 'OTP_DAILY_LIMIT' });
  // 17:00 UTC là 00:00 hôm sau ở Việt Nam.
  await requestOtp(PHONE, new Date('2027-01-05T17:00:01Z'));
  assert.equal(outbox.length, 4);
});

test('mã hết hạn sau 300 giây', async () => {
  const t0 = new Date('2027-01-05T03:00:00Z');
  await requestOtp(PHONE, t0);
  await assert.rejects(verifyOtp(PHONE, lastCode(), new Date(t0.getTime() + 300_000)), { code: 'OTP_EXPIRED' });
});

test('mã dùng một lần', async () => {
  await requestOtp(PHONE);
  await verifyOtp(PHONE, lastCode());
  await assert.rejects(verifyOtp(PHONE, lastCode()), { code: 'OTP_EXPIRED' });
});

test('nhập sai 5 lần thì mã bị khóa, kể cả khi lần sau nhập đúng', async () => {
  await requestOtp(PHONE);
  const wrong = lastCode() === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i += 1) await assert.rejects(verifyOtp(PHONE, wrong), { code: 'OTP_WRONG' });
  await assert.rejects(verifyOtp(PHONE, lastCode()), { code: 'OTP_LOCKED' });
});

test('mã của số này không dùng được cho số khác', async () => {
  await requestOtp(PHONE);
  const code = lastCode();
  await requestOtp('0987654321');
  if (lastCode() !== code) await assert.rejects(verifyOtp('0987654321', code), { code: 'OTP_WRONG' });
});
