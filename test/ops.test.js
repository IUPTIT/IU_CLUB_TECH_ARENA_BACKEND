import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { AuditLog } from '../src/modules/admin/audit.model.js';
import { signPhoneToken } from '../src/modules/auth/tokens.js';
import { Contestant } from '../src/modules/contestants/contestant.model.js';
import { createBackup, listBackups, restoreBackup, runScheduledBackups } from '../src/modules/ops/backup.service.js';
import { Standing, Submission } from '../src/modules/progress/progress.model.js';
import { resetBoardCache } from '../src/modules/progress/progress.service.js';
import { Round } from '../src/modules/rounds/round.model.js';
import { ensureRounds } from '../src/modules/rounds/rounds.service.js';
import { seedSchools } from '../src/modules/schools/schools.service.js';
import { upsertStaff } from '../src/modules/staff/staff.service.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
const PASSWORD = 'mat-khau-thu-123';
const REASON = 'Diễn tập quy trình trước đêm thi.';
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
  return res.body.sessionToken;
}
const as = (token) => ({
  get: (url) => request(app).get(url).set('authorization', `Bearer ${token}`),
  post: (url, body) => request(app).post(url).set('authorization', `Bearer ${token}`).send(body),
});

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  await seedSchools();
  resetBoardCache();
  config.backupDir = mkdtempSync(path.join(tmpdir(), 'ript-backups-'));
  for (const [role, email] of [['coordinator', 'dh@thu.vn'], ['sys_admin', 'kt@thu.vn']]) {
    await upsertStaff({ email, name: role, password: PASSWORD, role });
    staff[role] = (await request(app).post('/api/auth/staff/login').send({ email, password: PASSWORD })).body.staffToken;
  }
  await ensureRounds();
  await Round.updateOne({ roundNo: 1 }, { startsAt: new Date(Date.now() - 30 * 60000), endsAt: new Date(Date.now() + 3600000) });
});

test('sao lưu rồi khôi phục vào cơ sở dữ liệu trống trả lại đúng dữ liệu; không khôi phục đè lên dữ liệu đang có', async () => {
  const token = await register('0900000701');
  await as(token).post('/api/submissions', { problemId: 'r1-cong-truong', mode: 'CONTEST', language: 'PYTHON3', verdict: 'AC', sourceCode: 'print(1)' });
  const before = { contestants: await Contestant.countDocuments(), submissions: await Submission.countDocuments() };

  assert.equal((await as(staff.coordinator).post('/api/admin/system/backup', { reason: REASON })).status, 403);
  const made = await as(staff.sys_admin).post('/api/admin/system/backup', { reason: REASON });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.match(made.body.backup.file, /^backup-\d{8}-\d{6}-thu-cong\.json\.gz$/);
  const file = path.join(config.backupDir, made.body.backup.file);

  assert.ok(await AuditLog.exists({ action: 'BACKUP_DATA' }));
  await assert.rejects(restoreBackup(file), /đang có dữ liệu/);
  await clearDb();
  const restored = await restoreBackup(file);
  assert.ok(restored.documents > 0);
  assert.equal(await Contestant.countDocuments(), before.contestants);
  assert.equal(await Submission.countDocuments(), before.submissions);
  const person = await Contestant.findOne({ phone: '0900000701' });
  assert.ok(person.birthDate instanceof Date, 'kiểu ngày được giữ nguyên');
  // Đăng nhập lại bằng mật khẩu cũ sau khi khôi phục.
  assert.equal((await request(app).post('/api/auth/login').send({ account: '0900000701', password: 'mat-khau-thi-sinh' })).status, 200);
  await assert.rejects(restoreBackup(path.join(config.backupDir, '..', 'la.txt')), /không hợp lệ/);
});

test('sao lưu tự động: 2 giờ trước giờ mở đề và 15 phút sau giờ đóng, mỗi mốc một tệp', async () => {
  const start = new Date('2027-01-17T13:00:00Z');
  const end = new Date('2027-01-17T14:30:00Z');
  await Round.updateOne({ roundNo: 1 }, { startsAt: start, endsAt: end, extraMinutes: 0 });
  const at = (iso) => runScheduledBackups(new Date(iso));
  assert.equal((await at('2027-01-17T10:59:00Z')).length, 0);
  const pre = await at('2027-01-17T11:00:30Z');
  assert.equal(pre.length, 1);
  assert.match(pre[0].file, /r1-truoc-thi/);
  assert.equal((await at('2027-01-17T11:03:00Z')).length, 0, 'không tạo trùng trong cùng mốc');
  assert.equal((await at('2027-01-17T14:44:00Z')).length, 0);
  assert.match((await at('2027-01-17T14:45:10Z'))[0].file, /r1-sau-thi/);
  assert.equal((await listBackups()).length, 2);
});

test('theo dõi hệ thống chỉ cho Quản trị Hệ thống, có số bài nộp, hàng đợi và bản sao lưu gần nhất', async () => {
  const token = await register('0900000702');
  await as(token).post('/api/submissions', { problemId: 'r1-cong-truong', mode: 'CONTEST', language: 'PYTHON3', verdict: 'WA' });
  await createBackup('thu');
  assert.equal((await as(staff.coordinator).get('/api/admin/system/health')).status, 403);
  const h = (await as(staff.sys_admin).get('/api/admin/system/health')).body;
  assert.equal(h.database.state, 'connected');
  assert.equal(h.submissions.lastMinute, 1);
  assert.deepEqual(h.queues, { pendingProofs: 0, secondChecks: 0, openAppeals: 0, pendingConsents: 0 });
  assert.equal(h.backups.length, 1);
  assert.ok(!JSON.stringify(h).includes('mongodb'), 'không lộ chuỗi kết nối');
});

test('tính lại điểm một bài từ nhật ký bài nộp sau khi đổi giờ mở đề', async () => {
  const token = await register('0900000703');
  const submit = (verdict) => as(token).post('/api/submissions', { problemId: 'r1-cong-truong', mode: 'CONTEST', language: 'PYTHON3', verdict });
  await submit('WA');
  await Standing.updateMany({}, { lastSubmittedAt: new Date(Date.now() - 60000) });
  assert.equal((await submit('AC')).status, 201);
  const standing = () => Standing.findOne({ problemId: 'r1-cong-truong', mode: 'CONTEST' });
  const first = (await standing()).penaltyMinutes;
  assert.ok(first >= 35, `phạt ban đầu ${first}`);

  // Ban Tổ chức sửa giờ mở đề muộn hơn 20 phút: phạt phải giảm tương ứng sau khi tính lại.
  const opened = (await Round.findOne({ roundNo: 1 })).startsAt;
  await Round.updateOne({ roundNo: 1 }, { startsAt: new Date(opened.getTime() + 20 * 60000) });
  const rejudge = (who, id) => as(staff[who]).post(`/api/admin/problems/${id}/rejudge`, { reason: 'Đổi giờ mở đề, tính lại thời gian phạt.' });
  assert.equal((await rejudge('coordinator', 'r1-cong-truong')).status, 403);
  assert.equal((await rejudge('sys_admin', 'khong-co-bai-nay')).status, 404);
  const done = await rejudge('sys_admin', 'r1-cong-truong');
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual({ contestants: done.body.contestants, submissions: done.body.submissions, changed: done.body.changed }, { contestants: 1, submissions: 2, changed: 1 });
  const after = await standing();
  assert.equal(after.penaltyMinutes, first - 20);
  assert.equal(after.wrongAttempts, 1);
  assert.equal((await rejudge('sys_admin', 'r1-cong-truong')).body.changed, 0);
  assert.equal(await AuditLog.countDocuments({ action: 'REJUDGE' }), 2);
});
