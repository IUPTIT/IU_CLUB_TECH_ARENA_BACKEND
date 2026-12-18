import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { AuditLog } from '../src/modules/admin/audit.model.js';
import { signPhoneToken } from '../src/modules/auth/tokens.js';
import { Contestant } from '../src/modules/contestants/contestant.model.js';
import { runConsentJobs } from '../src/modules/contestants/contestants.service.js';
import { seedSchools } from '../src/modules/schools/schools.service.js';
import { upsertStaff } from '../src/modules/staff/staff.service.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
const PASSWORD = 'mat-khau-thu-123';
const HOUR = 60 * 60 * 1000;
const yearsAgo = (n) => `${new Date().getUTCFullYear() - n}-01-01`;
const tokens = {};

const as = (role) => ({
  get: (url) => request(app).get(url).set('authorization', `Bearer ${tokens[role]}`),
  post: (url, body) => request(app).post(url).set('authorization', `Bearer ${tokens[role]}`).send(body),
  put: (url, body) => request(app).put(url).set('authorization', `Bearer ${tokens[role]}`).send(body),
  del: (url, body) => request(app).delete(url).set('authorization', `Bearer ${tokens[role]}`).send(body),
});

async function register(phone, over = {}) {
  const res = await request(app)
    .post('/api/contestants')
    .set('authorization', `Bearer ${signPhoneToken(phone)}`)
    .send({
      fullName: 'Trần Thị Thử',
      password: 'mat-khau-thi-sinh',
      nickname: 'thu',
      birthDate: yearsAgo(17),
      email: `${phone}@example.edu.vn`,
      province: 'Hà Nội',
      schoolId: 'hn-cva',
      grade: 11,
      className: '11A1',
      companion: 'byte',
      acceptedTerms: true,
      ...over,
    });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

const problem = (over = {}) => ({
  roundNo: 1,
  mode: 'CONTEST',
  order: 1,
  title: 'Bãi xe thông minh',
  statement: 'Đếm số chỗ trống.',
  track: 'UDU',
  zoneCode: 1,
  difficulty: 'BASIC',
  points: 6,
  interactionType: 'CODE',
  codyProblemId: 'R1_Z01',
  reason: 'Soạn đề vòng 1 (ghi chú kiểm thử)',
  ...over,
});

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  await seedSchools();
  for (const role of ['judge', 'coordinator', 'problem_admin', 'sys_admin']) {
    const email = `${role}@example.com`;
    await upsertStaff({ email, name: role, password: PASSWORD, role });
    const res = await request(app).post('/api/auth/login').send({ account: email, password: PASSWORD });
    assert.equal(res.body.staff.role, role);
    tokens[role] = res.body.staffToken;
  }
});

test('tài khoản cũ mang vai admin được coi là Quản trị Hệ thống', async () => {
  await upsertStaff({ email: 'cu@example.com', name: 'Cũ', password: PASSWORD });
  await (await import('../src/modules/staff/staff.model.js')).Staff.collection.updateOne(
    { email: 'cu@example.com' },
    { $set: { role: 'admin' } },
  );
  const res = await request(app).post('/api/auth/login').send({ account: 'cu@example.com', password: PASSWORD });
  assert.equal(res.body.staff.role, 'sys_admin');
  tokens.legacy = res.body.staffToken;
  assert.equal((await as('legacy').get('/api/admin/audit-logs')).status, 200);
});

test('mỗi vai chỉ vào được phần của mình; thí sinh và khách bị chặn', async () => {
  assert.equal((await as('judge').get('/api/admin/contestants')).status, 403);
  assert.equal((await as('problem_admin').get('/api/admin/contestants')).status, 403);
  assert.equal((await as('coordinator').get('/api/admin/contestants')).status, 200);
  assert.equal((await as('coordinator').get('/api/admin/problems?roundNo=1&mode=CONTEST')).status, 403);
  assert.equal((await as('problem_admin').get('/api/admin/problems?roundNo=1&mode=CONTEST')).status, 200);
  assert.equal((await as('coordinator').get('/api/admin/audit-logs')).status, 403);
  assert.equal((await as('problem_admin').post('/api/admin/arena/1/control', { action: 'LOCK_GATE', reason: 'thử quyền (ghi chú kiểm thử)' })).status, 403);
  assert.equal((await as('judge').get('/api/admin/overview')).status, 200);
  assert.equal((await request(app).get('/api/admin/overview')).status, 401);

  const { sessionToken } = await register('0911111111');
  const asContestant = await request(app).get('/api/admin/contestants').set('authorization', `Bearer ${sessionToken}`);
  assert.equal(asContestant.status, 401);
});

test('chỉ được có tối đa 4 tài khoản Quản trị Đề', async () => {
  for (let i = 2; i <= 4; i++) await upsertStaff({ email: `cm${i}@example.com`, name: 'CM', password: PASSWORD, role: 'problem_admin' });
  await assert.rejects(
    upsertStaff({ email: 'cm5@example.com', name: 'CM', password: PASSWORD, role: 'problem_admin' }),
    (err) => err.code === 'TOO_MANY_PROBLEM_ADMINS',
  );
});

test('Điều phối xem danh sách thí sinh có đủ thông tin liên hệ và lọc được', async () => {
  await register('0911111111');
  await register('0922222222', { fullName: 'Lê Văn Nhỏ', birthDate: yearsAgo(14), guardianName: 'Lê Văn Bố', guardianPhone: '0933333333' });
  const all = await as('coordinator').get('/api/admin/contestants');
  assert.equal(all.body.total, 2);
  assert.ok(all.body.contestants[0].phone);
  assert.equal(all.text.includes('passwordHash'), false);

  const pending = await as('coordinator').get('/api/admin/contestants?consent=pending');
  assert.equal(pending.body.total, 1);
  assert.equal(pending.body.contestants[0].fullName, 'Lê Văn Nhỏ');
  assert.equal((await as('coordinator').get('/api/admin/contestants?q=0911111111')).body.total, 1);
});

test('duyệt phiếu phụ huynh: phải có lý do, thí sinh vào thi được, có ghi nhật ký', async () => {
  const { contestant } = await register('0922222222', { birthDate: yearsAgo(14), guardianName: 'Lê Văn Bố', guardianPhone: '0933333333' });
  assert.equal(contestant.canCompete, false);
  const url = `/api/admin/contestants/${contestant.code}/consent`;

  assert.equal((await as('coordinator').post(url, { action: 'APPROVE' })).status, 400);
  const ok = await as('coordinator').post(url, { action: 'APPROVE', reason: 'Phiếu hợp lệ, đã gọi xác nhận (ghi chú kiểm thử)' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.contestant.consentStatus, 'confirmed');

  const saved = await Contestant.findOne({ code: contestant.code });
  assert.equal(saved.consent.purgeAt, null);
  const log = await AuditLog.findOne({ action: 'APPROVE_CONSENT' }).lean();
  assert.equal(log.actorEmail, 'coordinator@example.com');
  assert.equal(log.targetId, contestant.code);
  assert.equal((await as('coordinator').post(url, { action: 'APPROVE', reason: 'duyệt lần nữa (ghi chú kiểm thử)' })).status, 409);
});

test('từ chối phiếu: thí sinh chưa được thi, thấy lý do, hồ sơ vẫn bị xóa đúng hạn 7 ngày', async () => {
  const { contestant, sessionToken } = await register('0922222222', { birthDate: yearsAgo(14), guardianName: 'Lê Văn Bố', guardianPhone: '0933333333' });
  const res = await as('coordinator').post(`/api/admin/contestants/${contestant.code}/consent`, { action: 'REJECT', reason: 'Ảnh phiếu bị mờ (ghi chú kiểm thử)' });
  assert.equal(res.body.contestant.consentStatus, 'rejected');

  const me = await request(app).get('/api/me').set('authorization', `Bearer ${sessionToken}`);
  assert.equal(me.body.contestant.canCompete, false);
  assert.equal(me.body.contestant.consentRejectionReason, 'Ảnh phiếu bị mờ (ghi chú kiểm thử)');

  const result = await runConsentJobs(new Date(Date.now() + 169 * HOUR));
  assert.equal(result.purged, 1);
});

test('gộp trường tự nhập vào trường chuẩn cho mọi hồ sơ dùng tên đó', async () => {
  const custom = { schoolId: undefined, customSchoolName: 'THPT Tự Nhập' };
  await register('0911111111', custom);
  await register('0922222222', custom);
  const pending = await as('coordinator').get('/api/admin/schools/pending');
  assert.deepEqual(pending.body.schools, [{ name: 'THPT Tự Nhập', province: 'Hà Nội', contestants: 2 }]);

  const body = { sourceName: 'THPT Tự Nhập', province: 'Hà Nội', targetSchoolId: 'hn-cva', reason: 'Trùng với THPT Chu Văn An (ghi chú kiểm thử)' };
  const merged = await as('coordinator').post('/api/admin/schools/merge', body);
  assert.equal(merged.status, 200, JSON.stringify(merged.body));
  assert.equal(merged.body.merged, 2);
  assert.equal(await Contestant.countDocuments({ 'school.code': 'hn-cva', 'school.status': 'listed' }), 2);
  assert.equal((await as('coordinator').get('/api/admin/schools/pending')).body.schools.length, 0);
  assert.equal((await as('coordinator').post('/api/admin/schools/merge', body)).status, 404);
  assert.equal(await AuditLog.countDocuments({ action: 'MERGE_SCHOOL' }), 1);
});

test('lịch ba vòng mặc định theo Thể lệ và ai cũng đọc được', async () => {
  const res = await request(app).get('/api/rounds');
  assert.equal(res.status, 200);
  assert.equal(res.body.rounds.length, 3);
  assert.equal(res.body.rounds[0].startsAt, '2027-01-17T13:00:00.000Z');
  assert.equal(res.body.rounds[2].endsAt, '2027-02-28T14:30:00.000Z');
  assert.ok(res.body.serverTime);
});

test('bù giờ cộng dồn, không quá 30 phút, và đẩy giờ kết thúc ra', async () => {
  const url = '/api/admin/arena/1/control';
  const first = await as('sys_admin').post(url, { action: 'EXTEND_TIME', extraMinutes: 20, reason: 'Sự cố mạng 20 phút (ghi chú kiểm thử)' });
  assert.equal(first.status, 200);
  assert.equal(first.body.round.extraMinutes, 20);
  assert.equal(first.body.round.endsAt, '2027-01-17T14:50:00.000Z');

  const over = await as('sys_admin').post(url, { action: 'EXTEND_TIME', extraMinutes: 15, reason: 'Sự cố lần hai (ghi chú kiểm thử)' });
  assert.equal(over.status, 409);
  assert.equal(over.body.error.code, 'EXTEND_LIMIT');
  assert.equal((await as('sys_admin').post(url, { action: 'EXTEND_TIME', extraMinutes: 10 })).status, 400);

  const logs = await as('sys_admin').get('/api/admin/audit-logs?action=EXTEND_TIME');
  assert.equal(logs.body.total, 1);
  assert.equal(logs.body.logs[0].reason, 'Sự cố mạng 20 phút (ghi chú kiểm thử)');
  assert.equal(logs.body.logs[0].before.extraMinutes, 0);
});

test('đổi lịch để diễn tập: vòng đang mở thì khóa cổng và mở lại được', async () => {
  const now = Date.now();
  const url = '/api/admin/arena/2/control';
  const set = await as('sys_admin').post(url, {
    action: 'UPDATE_SCHEDULE',
    startsAt: new Date(now - HOUR).toISOString(),
    endsAt: new Date(now + HOUR).toISOString(),
    reason: 'Diễn tập kỹ thuật (ghi chú kiểm thử)',
  });
  assert.equal(set.body.round.status, 'OPEN');
  assert.equal((await as('sys_admin').post(url, { action: 'LOCK_GATE', reason: 'Tạm dừng nhận bài (ghi chú kiểm thử)' })).body.round.status, 'LOCKED');
  assert.equal((await request(app).get('/api/rounds')).body.rounds[1].status, 'LOCKED');
  assert.equal((await as('sys_admin').post(url, { action: 'OPEN_GATE', reason: 'Đã xử lý xong (ghi chú kiểm thử)' })).body.round.status, 'OPEN');

  const bad = await as('sys_admin').post(url, {
    action: 'UPDATE_SCHEDULE',
    startsAt: new Date(now + HOUR).toISOString(),
    endsAt: new Date(now).toISOString(),
    reason: 'Nhập nhầm giờ (ghi chú kiểm thử)',
  });
  assert.equal(bad.status, 400);
});

test('lý do ngắn hơn 20 ký tự bị từ chối', async () => {
  const res = await as('sys_admin').post('/api/admin/arena/1/control', { action: 'LOCK_GATE', reason: 'ngắn quá' });
  assert.equal(res.status, 400);
});

test('nhật ký chỉ ghi thêm: không sửa, không xóa được', async () => {
  await as('sys_admin').post('/api/admin/arena/1/control', { action: 'LOCK_GATE', reason: 'Thử nhật ký (ghi chú kiểm thử)' });
  const log = await AuditLog.findOne();
  await assert.rejects(async () => AuditLog.updateOne({ _id: log._id }, { $set: { reason: 'sửa (ghi chú kiểm thử)' } }));
  await assert.rejects(async () => AuditLog.deleteMany({}));
  log.reason = 'sửa';
  await assert.rejects(log.save());
  assert.equal((await AuditLog.findOne().lean()).reason, 'Thử nhật ký (ghi chú kiểm thử)');
});

test('soạn đề: lưu được, sửa thì mất dấu kiểm thử, người kiểm thử phải khác người soạn', async () => {
  const saved = await as('problem_admin').put('/api/admin/problems', problem());
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const id = saved.body.problem.id;

  const self = await as('problem_admin').post(`/api/admin/problems/${id}/verify`, { reason: 'Tự kiểm thử (ghi chú kiểm thử)' });
  assert.equal(self.body.error.code, 'NOT_INDEPENDENT');
  const other = await as('sys_admin').post(`/api/admin/problems/${id}/verify`, { reason: 'Giải thử đủ bộ test (ghi chú kiểm thử)' });
  assert.equal(other.body.problem.verifiedBy, 'sys_admin@example.com');

  const edited = await as('problem_admin').put('/api/admin/problems', problem({ title: 'Bãi xe (sửa đề)' }));
  assert.equal(edited.body.problem.id, id);
  assert.equal(edited.body.problem.verifiedAt, null);

  assert.equal((await as('problem_admin').put('/api/admin/problems', problem({ points: 0 }))).body.error.code, 'BAD_POINTS');
  assert.equal((await as('problem_admin').put('/api/admin/problems', problem({ order: 11 }))).body.error.code, 'BAD_ORDER');
  assert.equal((await as('problem_admin').put('/api/admin/problems', { ...problem(), reason: undefined })).status, 400);

  const list = await as('problem_admin').get('/api/admin/problems?roundNo=1&mode=CONTEST');
  assert.equal(list.body.problems.length, 1);
  assert.equal(list.body.check.ready, false);
  assert.ok(list.body.check.issues.some((i) => i.includes('1/10')));
});

test('bộ đề đủ cấu trúc 4-4-2, đủ 5 UDU 5 AIoT và kiểm thử trước 48 giờ thì đạt', async () => {
  const points = [6, 6, 6, 6, 10, 10, 10, 10, 18, 18];
  for (let i = 0; i < 10; i++) {
    const res = await as('problem_admin').put(
      '/api/admin/problems',
      problem({ order: i + 1, points: points[i], track: i % 2 ? 'AIOT' : 'UDU', zoneCode: i + 1, codyProblemId: `R1_Z${i + 1}` }),
    );
    await as('sys_admin').post(`/api/admin/problems/${res.body.problem.id}/verify`, { reason: 'Giải thử đủ bộ test (ghi chú kiểm thử)' });
  }
  const list = await as('problem_admin').get('/api/admin/problems?roundNo=1&mode=CONTEST');
  assert.deepEqual(list.body.check.issues, []);
  assert.equal(list.body.check.ready, true);
});

test('thí sinh không đọc được đề trước giờ thi; tới giờ thì đọc được và không lộ mã máy chấm', async () => {
  await as('problem_admin').put('/api/admin/problems', problem());
  await as('problem_admin').put('/api/admin/problems', problem({ mode: 'LAB', points: 0, title: 'Lab làm quen' }));
  const { sessionToken } = await register('0911111111');
  const get = (url) => request(app).get(url).set('authorization', `Bearer ${sessionToken}`);

  const locked = await get('/api/rounds/1/problems?mode=CONTEST');
  assert.equal(locked.status, 403);
  assert.equal(locked.body.error.code, 'ARENA_LOCKED');
  assert.equal((await get('/api/rounds/1/problems?mode=LAB')).body.problems[0].title, 'Lab làm quen');
  assert.equal((await request(app).get('/api/rounds/1/problems')).status, 401);

  const now = Date.now();
  await as('sys_admin').post('/api/admin/arena/1/control', {
    action: 'UPDATE_SCHEDULE',
    startsAt: new Date(now - HOUR).toISOString(),
    endsAt: new Date(now + HOUR).toISOString(),
    reason: 'Diễn tập kỹ thuật (ghi chú kiểm thử)',
  });
  const open = await get('/api/rounds/1/problems?mode=CONTEST');
  assert.equal(open.status, 200);
  assert.equal(open.body.arenaStatus, 'OPEN');
  assert.equal(open.body.problems[0].title, 'Bãi xe thông minh');
  assert.equal(open.text.includes('R1_Z01'), false);

  const frozen = await as('problem_admin').put('/api/admin/problems', problem({ title: 'Sửa giữa giờ thi' }));
  assert.equal(frozen.body.error.code, 'PROBLEM_FROZEN');
});

test('thí sinh dưới 16 tuổi chưa được duyệt phiếu thì không vào đề thi', async () => {
  const { sessionToken } = await register('0922222222', { birthDate: yearsAgo(14), guardianName: 'Lê Văn Bố', guardianPhone: '0933333333' });
  const res = await request(app).get('/api/rounds/1/problems?mode=CONTEST').set('authorization', `Bearer ${sessionToken}`);
  assert.equal(res.body.error.code, 'CONSENT_REQUIRED');
});

test('chuyển đề dự phòng bị từ chối khi bộ dự phòng chưa đủ bài', async () => {
  const res = await as('sys_admin').post('/api/admin/arena/1/control', { action: 'SWITCH_BACKUP', reason: 'Gián đoạn hơn 30 phút (ghi chú kiểm thử)' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'BACKUP_NOT_READY');
});
