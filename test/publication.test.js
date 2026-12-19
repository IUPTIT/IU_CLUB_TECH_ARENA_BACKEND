import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { AuditLog } from '../src/modules/admin/audit.model.js';
import { signPhoneToken } from '../src/modules/auth/tokens.js';
import { resetBoardCache } from '../src/modules/progress/progress.service.js';
import { Snapshot } from '../src/modules/publication/publication.model.js';
import { Round } from '../src/modules/rounds/round.model.js';
import { ensureRounds } from '../src/modules/rounds/rounds.service.js';
import { seedSchools } from '../src/modules/schools/schools.service.js';
import { upsertStaff } from '../src/modules/staff/staff.service.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
const PASSWORD = 'mat-khau-thu-123';
const REASON = 'Đã đối soát xong kết quả của vòng thi.';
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
const appeal = (over = {}) => ({ roundNo: 1, category: 'SCORE', description: 'Kết quả chấm bài Trạm điện của em bị lệch.', ...over });

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  await seedSchools();
  resetBoardCache();
  for (const [role, email] of [['judge', 'gk@thu.vn'], ['coordinator', 'dh@thu.vn'], ['sys_admin', 'kt@thu.vn']]) {
    await upsertStaff({ email, name: role, password: PASSWORD, role });
    staff[role] = (await request(app).post('/api/auth/staff/login').send({ email, password: PASSWORD })).body.staffToken;
  }
  await ensureRounds();
  await Round.updateOne({ roundNo: 1 }, { startsAt: new Date(Date.now() - 600000), endsAt: new Date(Date.now() + 3600000) });
});

test('khiếu nại chỉ nhận sau khi công bố tạm thời và trong 48 giờ; công bố chính thức cần hết khiếu nại mở', async () => {
  const a = await register('0900000401');
  await as(a.token).post('/api/submissions', { problemId: 'r1-cong-truong', mode: 'CONTEST', language: 'PYTHON3', verdict: 'AC' });
  assert.equal((await as(a.token).post('/api/appeals', appeal())).body.error.code, 'APPEAL_NOT_OPEN');

  const publish = (who, status) => as(staff[who]).post('/api/admin/leaderboards/ROUND_1/publish', { status, reason: REASON });
  assert.equal((await publish('judge', 'PROVISIONAL')).status, 403);
  assert.equal((await publish('sys_admin', 'OFFICIAL')).body.error.code, 'NO_PROVISIONAL');
  const prov = await publish('coordinator', 'PROVISIONAL');
  assert.equal(prov.status, 200, JSON.stringify(prov.body));
  const hours = (new Date(prov.body.publication.appealDeadlineAt) - new Date(prov.body.publication.publishedAt)) / 3600000;
  assert.equal(hours, 48);

  const sent = await as(a.token).post('/api/appeals', appeal());
  assert.equal(sent.status, 201);
  assert.equal((await as(a.token).post('/api/appeals', appeal({ description: 'ngắn' }))).status, 400);
  assert.equal((await as(a.token).post('/api/appeals', appeal({ roundNo: 2 }))).body.error.code, 'APPEAL_NOT_OPEN');

  // Điều phối không công bố chính thức; còn khiếu nại mở thì Quản trị Hệ thống cũng không công bố được.
  assert.equal((await publish('coordinator', 'OFFICIAL')).status, 403);
  assert.equal((await publish('sys_admin', 'OFFICIAL')).body.error.code, 'OPEN_APPEALS');

  const queue = (await as(staff.coordinator).get('/api/admin/appeals?status=OPEN')).body;
  assert.equal(queue.total, 1);
  assert.ok(!JSON.stringify(queue).includes('example.edu.vn'));
  assert.equal((await as(staff.judge).get('/api/admin/appeals')).status, 403);
  const done = await as(staff.coordinator).post(`/api/admin/appeals/${sent.body.appeal.id}/resolve`, { status: 'RESOLVED', reason: 'Đã chấm lại, điểm giữ nguyên là đúng.' });
  assert.equal(done.status, 200);
  assert.equal((await as(a.token).get('/api/appeals/mine')).body.appeals[0].status, 'RESOLVED');

  const off = await publish('sys_admin', 'OFFICIAL');
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal((await publish('sys_admin', 'PROVISIONAL')).body.error.code, 'ALREADY_OFFICIAL');
  assert.equal((await as(a.token).post('/api/appeals', appeal())).body.error.code, 'APPEAL_CLOSED');

  const pub = (await request(app).get('/api/leaderboards/publication')).body;
  assert.equal(pub.state.ROUND_1.status, 'OFFICIAL');
  assert.equal(pub.state.ROUND_2, null);
  assert.equal(pub.official.ROUND_1.length, 1);
  assert.ok(!JSON.stringify(pub).includes('0900000401'));
  assert.deepEqual((await AuditLog.find().sort({ createdAt: 1 })).map((l) => l.action), ['PUBLISH_BXH', 'RESOLVE_APPEAL', 'PUBLISH_BXH']);
});

test('quá 48 giờ thì khiếu nại bị từ chối', async () => {
  const a = await register('0900000402');
  await as(staff.coordinator).post('/api/admin/leaderboards/ROUND_1/publish', { status: 'PROVISIONAL', reason: REASON });
  await Snapshot.updateMany({}, { appealDeadlineAt: new Date(Date.now() - 60000) });
  assert.equal((await as(a.token).post('/api/appeals', appeal())).body.error.code, 'APPEAL_CLOSED');
});

test('Điều 4: người đã dự vòng được cộng 6 điểm, chỉ Quản trị Hệ thống làm được và chỉ một lần', async () => {
  const a = await register('0900000403');
  await as(a.token).post('/api/submissions', { problemId: 'r1-cong-truong', mode: 'CONTEST', language: 'PYTHON3', verdict: 'WA' });
  const board = () => { resetBoardCache(); return request(app).get('/api/leaderboards/entries').then((r) => r.body.entries[0].roundCodeScores['1']); };
  assert.equal(await board(), 0);
  assert.equal((await as(staff.coordinator).post('/api/admin/arena/1/article4', { reason: REASON })).status, 403);
  const ok = await as(staff.sys_admin).post('/api/admin/arena/1/article4', { reason: 'Bài Trạm điện có bộ test sai, áp dụng Điều 4.' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.round.article4Bonus, true);
  assert.equal(await board(), 6);
  assert.equal((await as(staff.sys_admin).post('/api/admin/arena/1/article4', { reason: REASON })).body.error.code, 'ALREADY_APPLIED');
  assert.equal((await request(app).get('/api/rounds')).body.rounds[0].article4Bonus, true);
});

test('Điều phối cấp mã Zalo thủ công: mã dùng được một lần để xác thực số', async () => {
  const issued = await as(staff.coordinator).post('/api/admin/zalo/manual-code', { phone: '0900000404', reason: 'Thí sinh báo không nhận được mã qua Zalo.' });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  assert.match(issued.body.code, /^\d{6}$/);
  assert.equal((await as(staff.judge).post('/api/admin/zalo/manual-code', { phone: '0900000404', reason: REASON })).status, 403);
  const verify = await request(app).post('/api/auth/otp/verify').send({ phone: '0900000404', code: issued.body.code });
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  assert.ok(verify.body.phoneToken);
  const log = await AuditLog.findOne({ action: 'MANUAL_ZALO_VERIFY' });
  assert.ok(log && !log.targetId.includes('0900000404'), 'nhật ký không ghi nguyên số điện thoại');
});

test('xuất CSV theo vai, có ghi nhật ký, không có thông tin cá nhân; mã quay số chỉ cho người đủ 15 mảnh', async () => {
  const a = await register('0900000405');
  await as(a.token).post('/api/submissions', { problemId: 'r1-cong-truong', mode: 'CONTEST', language: 'PYTHON3', verdict: 'AC' });
  const csv = await as(staff.coordinator).get('/api/admin/exports/leaderboard');
  assert.equal(csv.status, 200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.ok(csv.text.includes(a.code) && csv.text.includes('"6"'));
  assert.ok(!csv.text.includes('0900000405') && !csv.text.includes('example.edu.vn'));
  assert.equal((await as(staff.coordinator).get('/api/admin/exports/audit')).status, 403);
  assert.equal((await as(staff.sys_admin).get('/api/admin/exports/audit')).status, 200);
  assert.equal((await as(staff.judge).get('/api/admin/exports/leaderboard')).status, 403);
  const lucky = await as(staff.coordinator).get('/api/admin/exports/lucky-draw');
  assert.equal(lucky.text.trim().split('\r\n').length, 1, 'chưa ai đủ 15 mảnh');
  const p = (await as(a.token).get('/api/me/progress')).body;
  assert.equal(p.cluesCount, 1);
  assert.equal(p.luckyDrawCode, null);
  assert.equal(await AuditLog.countDocuments({ action: 'EXPORT_DATA' }), 3);
});
