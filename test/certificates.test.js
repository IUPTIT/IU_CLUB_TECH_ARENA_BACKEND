import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { signPhoneToken } from '../src/modules/auth/tokens.js';
import { resetBoardCache } from '../src/modules/progress/progress.service.js';
import { Round } from '../src/modules/rounds/round.model.js';
import { ensureRounds } from '../src/modules/rounds/rounds.service.js';
import { seedSchools } from '../src/modules/schools/schools.service.js';
import { upsertStaff } from '../src/modules/staff/staff.service.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
const PASSWORD = 'mat-khau-thu-123';
const REASON = 'Kết quả Toàn mùa đã chốt, cấp chứng nhận.';
const staff = {};

async function register(phone) {
  const res = await request(app)
    .post('/api/contestants')
    .set('authorization', `Bearer ${signPhoneToken(phone)}`)
    .send({
      fullName: 'Trần Thị Thử', password: 'mat-khau-thi-sinh', nickname: `nick${phone.slice(-3)}`,
      birthDate: `${new Date().getUTCFullYear() - 17}-01-01`, email: `${phone}@example.edu.vn`, province: 'Hà Nội',
      schoolId: 'hn-cva', grade: 11, className: '11A1', companion: 'byte', acceptedTerms: true,
    });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { token: res.body.sessionToken, code: res.body.contestant.code };
}
const as = (token) => ({
  get: (url) => request(app).get(url).set('authorization', `Bearer ${token}`),
  post: (url, body) => request(app).post(url).set('authorization', `Bearer ${token}`).send(body),
});
const submit = (token, problemId) => as(token).post('/api/submissions', { problemId, mode: 'CONTEST', language: 'PYTHON3', verdict: 'AC' });

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  await seedSchools();
  resetBoardCache();
  for (const [role, email] of [['coordinator', 'dh@thu.vn'], ['sys_admin', 'kt@thu.vn']]) {
    await upsertStaff({ email, name: role, password: PASSWORD, role });
    staff[role] = (await request(app).post('/api/auth/staff/login').send({ email, password: PASSWORD })).body.staffToken;
  }
  await ensureRounds();
  await Round.updateMany({}, { startsAt: new Date(Date.now() - 600000), endsAt: new Date(Date.now() + 3600000) });
});

test('chỉ cấp sau khi Bảng Tổng mùa chính thức, cho người dự từ 2 đêm; tra cứu công khai không lộ thông tin cá nhân', async () => {
  const two = await register('0900000501');
  const one = await register('0900000502');
  assert.equal((await submit(two.token, 'r1-cong-truong')).status, 201);
  assert.equal((await submit(two.token, 'r2-phong-may')).status, 201);
  assert.equal((await submit(one.token, 'r1-cong-truong')).status, 201);

  const issue = (who) => as(staff[who]).post('/api/admin/certificates/issue', { reason: REASON });
  assert.equal((await issue('coordinator')).status, 403);
  assert.equal((await issue('sys_admin')).body.error.code, 'SEASON_NOT_OFFICIAL');

  const publish = (who, status) => as(staff[who]).post('/api/admin/leaderboards/SEASON/publish', { status, reason: REASON });
  await publish('coordinator', 'PROVISIONAL');
  assert.equal((await publish('sys_admin', 'OFFICIAL')).status, 200);

  const done = await issue('sys_admin');
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body, { issued: 1, total: 1, eligible: 1 });
  assert.equal((await issue('sys_admin')).body.issued, 0, 'chạy lại không cấp trùng');

  const mine = (await as(two.token).get('/api/me/certificate')).body.certificate;
  assert.match(mine.certId, /^RIPT-2027-[2-9A-HJKMNP-Z]{6}$/);
  assert.equal(mine.awardTitle, 'Giải Đặc biệt Toàn mùa');
  assert.equal(mine.roundsCount, 2);
  assert.equal((await as(one.token).get('/api/me/certificate')).body.certificate, null);

  const pub = await request(app).get(`/api/certificates/verify/${mine.certId.toLowerCase()}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.body.certificate.fullName, 'Trần Thị Thử');
  const raw = JSON.stringify(pub.body);
  assert.ok(!raw.includes('0900000501') && !raw.includes('example.edu.vn') && !/birth|phone|email/i.test(raw));
  assert.equal((await request(app).get('/api/certificates/verify/RIPT-2027-ZZZZZZ')).body.error.code, 'CERT_NOT_FOUND');
  assert.equal((await request(app).get('/api/certificates/verify/abc')).status, 404);
  assert.equal((await as(staff.coordinator).get('/api/admin/certificates')).body.total, 1);
});
