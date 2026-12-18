import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { outbox } from '../src/modules/auth/otp.sender.js';
import { signPhoneToken } from '../src/modules/auth/tokens.js';
import { Contestant } from '../src/modules/contestants/contestant.model.js';
import { ageOn, registerContestant, runConsentJobs } from '../src/modules/contestants/contestants.service.js';
import { seedSchools } from '../src/modules/schools/schools.service.js';
import { upsertStaff } from '../src/modules/staff/staff.service.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
const PHONE = '0912345678';
const HOUR = 60 * 60 * 1000;
const PASSWORD = 'mat-khau-thi-sinh';
const yearsAgo = (n) => `${new Date().getUTCFullYear() - n}-01-01`;

const form = (over = {}) => ({
  fullName: 'Nguyễn Minh Quân',
  password: PASSWORD,
  nickname: 'QuanPTIT',
  birthDate: yearsAgo(17),
  email: 'Quan@Example.edu.vn',
  province: 'Hà Nội',
  schoolId: 'hn-cva',
  grade: 11,
  className: '11A1',
  companion: 'byte',
  acceptedTerms: true,
  ...over,
});
const register = (phone, body) =>
  request(app).post('/api/contestants').set('authorization', `Bearer ${signPhoneToken(phone)}`).send(body);

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  await seedSchools();
  outbox.length = 0;
});

test('đăng ký hợp lệ: tạo hồ sơ, cấp mã dự thi và phiên', async () => {
  const res = await register(PHONE, form());
  assert.equal(res.status, 201);
  const c = res.body.contestant;
  assert.equal(c.code, 'RTA-2027-0001');
  assert.equal(c.email, 'quan@example.edu.vn');
  assert.deepEqual(c.school, { id: 'hn-cva', name: 'THPT Chu Văn An', status: 'listed' });
  assert.equal(c.consentStatus, 'not_required');
  assert.equal(c.representativeRequired, true);
  assert.equal(c.canCompete, true);

  const me = await request(app).get('/api/me').set('authorization', `Bearer ${res.body.sessionToken}`);
  assert.equal(me.body.contestant.phone, PHONE);
});

test('không có vé số điện thoại thì không đăng ký được', async () => {
  const res = await request(app).post('/api/contestants').send(form());
  assert.equal(res.status, 401);
});

test('vé phiên không dùng thay vé số điện thoại được', async () => {
  const first = await register(PHONE, form());
  const res = await request(app)
    .post('/api/contestants')
    .set('authorization', `Bearer ${first.body.sessionToken}`)
    .send(form({ email: 'khac@example.com' }));
  assert.equal(res.status, 401);
});

test('số Zalo và email không được trùng', async () => {
  await register(PHONE, form());
  const samePhone = await register(PHONE, form({ email: 'khac@example.com' }));
  assert.equal(samePhone.body.error.code, 'PHONE_TAKEN');
  const sameEmail = await register('0987654321', form({ email: 'QUAN@example.edu.vn' }));
  assert.equal(sameEmail.body.error.code, 'EMAIL_TAKEN');
  assert.equal(await Contestant.countDocuments(), 1);
});

test('hai yêu cầu đăng ký cùng lúc với một số chỉ tạo một hồ sơ', async () => {
  const input = { ...form(), birthDate: new Date(`${yearsAgo(17)}T00:00:00Z`), email: 'a@example.com' };
  const results = await Promise.allSettled([
    registerContestant(PHONE, input),
    registerContestant(PHONE, { ...input, email: 'b@example.com' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await Contestant.countDocuments({ phone: PHONE }), 1);
});

test('trường tự nhập được lưu ở trạng thái chờ chuẩn hóa', async () => {
  const res = await register(PHONE, form({ schoolId: undefined, customSchoolName: 'THPT Thử Nghiệm' }));
  assert.deepEqual(res.body.contestant.school, { id: null, name: 'THPT Thử Nghiệm', status: 'pending' });
});

test('phải chọn đúng một trong hai: trường trong danh mục hoặc tự nhập', async () => {
  assert.equal((await register(PHONE, form({ customSchoolName: 'THPT Thử Nghiệm' }))).status, 400);
  assert.equal((await register(PHONE, form({ schoolId: undefined }))).status, 400);
  assert.equal((await register(PHONE, form({ schoolId: 'khong-co' }))).body.error.code, 'SCHOOL_UNKNOWN');
});

test('chưa đồng ý thể lệ thì bị từ chối', async () => {
  const res = await register(PHONE, form({ acceptedTerms: false }));
  assert.equal(res.status, 400);
});

test('dưới 16 tuổi thiếu thông tin phụ huynh thì bị từ chối', async () => {
  const res = await register(PHONE, form({ birthDate: yearsAgo(15) }));
  assert.equal(res.body.error.code, 'GUARDIAN_REQUIRED');
});

test('dưới 16 tuổi: chờ phụ huynh đồng ý, chưa được thi; xác nhận xong thì được', async () => {
  const res = await register(PHONE, form({ birthDate: yearsAgo(15), guardianName: 'Nguyễn Văn Bố', guardianPhone: '0987654321' }));
  assert.equal(res.status, 201);
  assert.equal(res.body.contestant.consentStatus, 'pending');
  assert.equal(res.body.contestant.canCompete, false);
  assert.equal(JSON.stringify(res.body).includes(outbox[0].token), false, 'mã xác nhận chỉ gửi cho phụ huynh');
  assert.equal(outbox[0].phone, '0987654321');

  const wrong = await request(app).post('/api/consent/confirm').send({ token: 'khong-dung-ma-nay' });
  assert.equal(wrong.status, 404);

  const ok = await request(app).post('/api/consent/confirm').send({ token: outbox[0].token });
  assert.equal(ok.body.contestant.consentStatus, 'confirmed');
  const me = await request(app).get('/api/me').set('authorization', `Bearer ${res.body.sessionToken}`);
  assert.equal(me.body.contestant.canCompete, true);

  const again = await request(app).post('/api/consent/confirm').send({ token: outbox[0].token });
  assert.equal(again.status, 404, 'đường dẫn chỉ dùng một lần');
});

test('hồ sơ chờ đồng ý: nhắc sau 144 giờ, xóa sau 168 giờ; hồ sơ đã xác nhận không bị xóa', async () => {
  const t0 = new Date();
  const base = { ...form(), birthDate: new Date(`${yearsAgo(15)}T00:00:00Z`), guardianName: 'Phụ huynh', guardianPhone: '0987654321' };
  await registerContestant(PHONE, { ...base, email: 'cho@example.com' }, t0);
  await registerContestant('0911111111', { ...base, email: 'lon@example.com', birthDate: new Date(`${yearsAgo(17)}T00:00:00Z`) }, t0);
  outbox.length = 0;

  assert.deepEqual(await runConsentJobs(new Date(t0.getTime() + 143 * HOUR)), { purged: 0, reminded: 0 });
  assert.deepEqual(await runConsentJobs(new Date(t0.getTime() + 144 * HOUR)), { purged: 0, reminded: 1 });
  assert.equal(outbox[0].kind, 'consent_reminder');
  assert.deepEqual(await runConsentJobs(new Date(t0.getTime() + 150 * HOUR)), { purged: 0, reminded: 0 });
  assert.deepEqual(await runConsentJobs(new Date(t0.getTime() + 168 * HOUR)), { purged: 1, reminded: 0 });
  assert.deepEqual((await Contestant.find().lean()).map((c) => c.email), ['lon@example.com']);
});

test('đăng nhập ở máy khác làm phiên cũ hết hiệu lực', async () => {
  const first = await register(PHONE, form());
  const second = await request(app).post('/api/auth/login').send({ account: PHONE, password: PASSWORD });
  assert.equal(second.status, 200);
  const old = await request(app).get('/api/me').set('authorization', `Bearer ${first.body.sessionToken}`);
  assert.equal(old.body.error.code, 'SESSION_REPLACED');
  const fresh = await request(app).get('/api/me').set('authorization', `Bearer ${second.body.sessionToken}`);
  assert.equal(fresh.status, 200);
});

test('số chưa đăng ký không đăng nhập được', async () => {
  const res = await request(app).post('/api/auth/login').send({ account: PHONE, password: PASSWORD });
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'BAD_CREDENTIALS');
});

test('sai mật khẩu trả cùng lỗi với số chưa đăng ký, và hồ sơ không lộ bản băm', async () => {
  const reg = await register(PHONE, form());
  assert.equal(reg.text.includes('passwordHash'), false);
  const wrong = await request(app).post('/api/auth/login').send({ account: PHONE, password: 'sai-mat-khau' });
  const missing = await request(app).post('/api/auth/login').send({ account: '0987654321', password: PASSWORD });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.body, missing.body);
  const stored = await Contestant.findOne({ phone: PHONE }).lean();
  assert.equal(JSON.stringify(stored).includes(PASSWORD), false);
});

test('đăng nhập bằng email cũng được; email của Ban Tổ chức thì nhận phiên quản trị', async () => {
  await register(PHONE, form());
  const byEmail = await request(app).post('/api/auth/login').send({ account: 'QUAN@example.edu.vn', password: PASSWORD });
  assert.equal(byEmail.status, 200);
  assert.equal(byEmail.body.role, 'contestant');
  assert.equal(byEmail.body.contestant.phone, PHONE);

  await upsertStaff({ email: 'btc@example.com', name: 'Ban Tổ chức', password: 'mat-khau-btc-123' });
  const staff = await request(app).post('/api/auth/login').send({ account: 'btc@example.com', password: 'mat-khau-btc-123' });
  assert.equal(staff.body.role, 'admin');
  assert.ok(staff.body.staffToken);
  const me = await request(app).get('/api/staff/me').set('authorization', `Bearer ${staff.body.staffToken}`);
  assert.equal(me.status, 200);
  const cross = await request(app).get('/api/staff/me').set('authorization', `Bearer ${byEmail.body.sessionToken}`);
  assert.equal(cross.status, 401, 'phiên thí sinh không vào được phần quản trị');
});

test('đăng ký thiếu mật khẩu hoặc mật khẩu ngắn bị từ chối', async () => {
  const none = await register(PHONE, form({ password: undefined }));
  const short = await register(PHONE, form({ password: '1234567' }));
  assert.equal(none.status, 400);
  assert.equal(short.status, 400);
  assert.equal(short.body.error.details[0].field, 'password');
  assert.equal(await Contestant.countDocuments(), 0);
});

test('sai mật khẩu 5 lần thì khóa đăng nhập', async () => {
  await register(PHONE, form());
  for (let i = 0; i < 5; i++) await request(app).post('/api/auth/login').send({ account: PHONE, password: 'sai' });
  const locked = await request(app).post('/api/auth/login').send({ account: PHONE, password: PASSWORD });
  assert.equal(locked.status, 429);
  assert.equal(locked.body.error.code, 'LOGIN_LOCKED');
});

test('quên mật khẩu: xác thực số Zalo rồi đặt mật khẩu mới, mật khẩu cũ hết dùng được và khóa được gỡ', async () => {
  await register(PHONE, form());
  for (let i = 0; i < 5; i++) await request(app).post('/api/auth/login').send({ account: PHONE, password: 'sai' });
  const reset = await request(app)
    .post('/api/auth/password/reset')
    .set('authorization', `Bearer ${signPhoneToken(PHONE)}`)
    .send({ password: 'mat-khau-moi-789' });
  assert.equal(reset.status, 200);
  assert.ok(reset.body.sessionToken);
  assert.equal((await request(app).post('/api/auth/login').send({ account: PHONE, password: PASSWORD })).status, 401);
  assert.equal((await request(app).post('/api/auth/login').send({ account: PHONE, password: 'mat-khau-moi-789' })).status, 200);
});

test('đặt lại mật khẩu cần vé số điện thoại và số đó phải có hồ sơ', async () => {
  const noTicket = await request(app).post('/api/auth/password/reset').send({ password: 'mat-khau-moi-789' });
  assert.equal(noTicket.status, 401);
  const unknown = await request(app)
    .post('/api/auth/password/reset')
    .set('authorization', `Bearer ${signPhoneToken(PHONE)}`)
    .send({ password: 'mat-khau-moi-789' });
  assert.equal(unknown.body.error.code, 'NOT_REGISTERED');
});

test('chỉ sửa được biệt danh, lớp và bạn đồng hành', async () => {
  const reg = await register(PHONE, form());
  const auth = { authorization: `Bearer ${reg.body.sessionToken}` };
  const ok = await request(app).patch('/api/me').set(auth).send({ companion: 'mach', nickname: 'Q' });
  assert.equal(ok.body.contestant.companion, 'mach');
  const bad = await request(app).patch('/api/me').set(auth).send({ role: 'admin' });
  assert.equal(bad.status, 400);
  assert.equal((await Contestant.findOne()).role, 'contestant');
});

test('tuổi tính theo ngày sinh nhật ở Việt Nam', () => {
  const birth = new Date('2011-01-10T00:00:00Z');
  assert.equal(ageOn(birth, new Date('2027-01-09T16:59:00Z')), 15); // 23:59 ngày 09/01 giờ VN
  assert.equal(ageOn(birth, new Date('2027-01-09T17:00:00Z')), 16); // 00:00 ngày 10/01 giờ VN
});
