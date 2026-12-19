import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { mailbox } from '../src/lib/mailer.js';
import { signPhoneToken } from '../src/modules/auth/tokens.js';
import { Contestant } from '../src/modules/contestants/contestant.model.js';
import { seedSchools } from '../src/modules/schools/schools.service.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
const EMAIL = 'thu.quen@example.edu.vn';

async function register(phone, email) {
  const res = await request(app)
    .post('/api/contestants')
    .set('authorization', `Bearer ${signPhoneToken(phone)}`)
    .send({
      fullName: 'Trần Thị Thử', password: 'mat-khau-cu-123', nickname: `nick${phone.slice(-3)}`,
      birthDate: `${new Date().getUTCFullYear() - 17}-01-01`, email, province: 'Hà Nội',
      schoolId: 'hn-cva', grade: 11, className: '11A1', companion: 'byte', acceptedTerms: true,
    });
  assert.equal(res.status, 201, JSON.stringify(res.body));
}
const tokenOf = (mail) => new URL(mail.text.match(/https?:\/\/\S+/)[0]).searchParams.get('token');

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  await seedSchools();
  mailbox.length = 0;
});

test('quên mật khẩu qua email: gửi đường dẫn, đặt mật khẩu mới, đường dẫn chỉ dùng một lần', async () => {
  await register('0900000601', EMAIL);
  const forgot = (email) => request(app).post('/api/auth/password/forgot').send({ email });

  // Email lạ vẫn trả lời như thường nhưng không gửi thư nào.
  assert.equal((await forgot('khong.co@example.edu.vn')).status, 202);
  assert.equal(mailbox.length, 0);
  assert.equal((await forgot('khong-phai-email')).status, 400);

  assert.equal((await forgot(EMAIL.toUpperCase())).status, 202);
  assert.equal(mailbox.length, 1);
  assert.equal(mailbox[0].to, EMAIL);
  assert.match(mailbox[0].text, /\/dat-lai-mat-khau\?token=/);
  // Bấm lại ngay trong một phút không gửi thêm thư.
  await forgot(EMAIL);
  assert.equal(mailbox.length, 1);

  const token = tokenOf(mailbox[0]);
  const reset = (body) => request(app).post('/api/auth/password/reset-by-email').send(body);
  assert.equal((await reset({ token, password: 'ngan' })).status, 400);
  assert.equal((await reset({ token: `${token.slice(0, -4)}abcd`, password: 'mat-khau-moi-456' })).body.error.code, 'RESET_LINK_INVALID');
  const ok = await reset({ token, password: 'mat-khau-moi-456' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.ok(ok.body.sessionToken);
  assert.equal((await reset({ token, password: 'mat-khau-khac-789' })).body.error.code, 'RESET_LINK_INVALID');

  const login = (password) => request(app).post('/api/auth/login').send({ account: EMAIL, password });
  assert.equal((await login('mat-khau-cu-123')).status, 401);
  assert.equal((await login('mat-khau-moi-456')).status, 200);
});

test('thư đặt lại mật khẩu không gửi quá một lần mỗi phút, sau một phút gửi lại được', async () => {
  await register('0900000602', EMAIL);
  await request(app).post('/api/auth/password/forgot').send({ email: EMAIL });
  await Contestant.updateOne({ email: EMAIL }, { resetMailSentAt: new Date(Date.now() - 61000) });
  await request(app).post('/api/auth/password/forgot').send({ email: EMAIL });
  assert.equal(mailbox.length, 2);
});

test('bộ gửi Zalo ZNS: gửi đúng dạng số và mẫu tin; Zalo từ chối thì báo lỗi dễ hiểu, không lộ mã', async () => {
  const { config } = await import('../src/config.js');
  const { sendOtp } = await import('../src/modules/auth/otp.sender.js');
  const saved = { sender: config.otpSender, zalo: { ...config.zalo }, fetch: globalThis.fetch };
  const calls = [];
  let reply = { error: 0, message: 'Success' };
  Object.assign(config, { otpSender: 'zalo', zalo: { accessToken: 'ma-truy-cap-thu', otpTemplateId: '123456' } });
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(reply), { status: 200 });
  };
  try {
    await sendOtp('0912345678', '654321');
    assert.equal(calls[0].url, 'https://business.openapi.zalo.me/message/template');
    assert.equal(calls[0].headers.access_token, 'ma-truy-cap-thu');
    assert.equal(calls[0].body.phone, '84912345678');
    assert.equal(calls[0].body.template_id, '123456');
    assert.deepEqual(calls[0].body.template_data, { otp: '654321' });

    reply = { error: -124, message: 'Access token invalid' };
    const logged = [];
    const realError = console.error;
    console.error = (line) => logged.push(String(line));
    await assert.rejects(sendOtp('0912345678', '111222'), (err) => err.code === 'OTP_SEND_FAILED' && err.status === 502);
    console.error = realError;
    assert.ok(logged.length === 1 && !logged[0].includes('111222'));
  } finally {
    globalThis.fetch = saved.fetch;
    Object.assign(config, { otpSender: saved.sender, zalo: saved.zalo });
  }
});
