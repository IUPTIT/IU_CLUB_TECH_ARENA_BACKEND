import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { AuditLog } from '../src/modules/admin/audit.model.js';
import { signPhoneToken } from '../src/modules/auth/tokens.js';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { config } from '../src/config.js';
import { sampling, urlKey } from '../src/modules/outreach/outreach.service.js';
import { resetBoardCache } from '../src/modules/progress/progress.service.js';
import { Round } from '../src/modules/rounds/round.model.js';
import { ensureRounds } from '../src/modules/rounds/rounds.service.js';
import { seedSchools } from '../src/modules/schools/schools.service.js';
import { upsertStaff } from '../src/modules/staff/staff.service.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
const PASSWORD = 'mat-khau-thu-123';
const HASH = (c) => c.repeat(64);
const REASON = 'Bài viết đã bị gỡ khỏi trang cá nhân.';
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
const share = (code, n, over = {}) => ({
  roundNo: 1, proofType: 'SHARE_5', publicUrl: `https://facebook.com/posts/${n}`, contentText: `Mình vừa thi xong! Mã dự thi ${code}`,
  imageHash: HASH(String(n)), imageName: 'anh.png', ...over,
});

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  await seedSchools();
  resetBoardCache();
  for (const [role, email] of [['judge', 'gk@thu.vn'], ['coordinator', 'dh@thu.vn'], ['problem_admin', 'cm@thu.vn']]) {
    await upsertStaff({ email, name: role, password: PASSWORD, role });
    staff[role] = (await request(app).post('/api/auth/staff/login').send({ email, password: PASSWORD })).body.staffToken;
  }
});

test('urlKey bỏ www, tham số theo dõi và dấu gạch cuối', () => {
  assert.equal(urlKey('https://www.Facebook.com/posts/1/?fbclid=abc&utm_source=x'), 'facebook.com/posts/1');
  assert.equal(urlKey('http://facebook.com/posts/1?id=7'), 'facebook.com/posts/1?id=7');
});

test('nộp bài chia sẻ: phải có Mã dự thi và ảnh; chặn trùng đường dẫn, trùng ảnh và quá 10 điểm mỗi vòng', async () => {
  const a = await register('0900000301');
  const b = await register('0900000302');
  assert.equal((await as(a.token).post('/api/outreach', share('SAI-MA', 1))).body.error.code, 'CODE_MISSING');
  assert.equal((await as(a.token).post('/api/outreach', share(a.code, 1, { imageHash: undefined }))).body.error.code, 'IMAGE_REQUIRED');
  assert.equal((await as(a.token).post('/api/outreach', share(a.code, 1))).status, 201);
  // Người khác nộp lại cùng bài viết (thêm tham số theo dõi) hoặc cùng ảnh.
  assert.equal(
    (await as(b.token).post('/api/outreach', share(b.code, 9, { publicUrl: 'https://www.facebook.com/posts/1/?fbclid=zz' }))).body.error.code,
    'DUPLICATE_URL',
  );
  assert.equal((await as(b.token).post('/api/outreach', share(b.code, 8, { imageHash: HASH('1') }))).body.error.code, 'DUPLICATE_IMAGE');
  assert.equal((await as(a.token).post('/api/outreach', share(a.code, 2))).status, 201);
  assert.equal((await as(a.token).post('/api/outreach', share(a.code, 3))).body.error.code, 'OUTREACH_LIMIT');
  // Vòng khác thì tính riêng.
  assert.equal((await as(a.token).post('/api/outreach', share(a.code, 4, { roundNo: 2 }))).status, 201);
  assert.equal((await as(a.token).get('/api/outreach/mine')).body.proofs.length, 3);
  assert.equal((await as(b.token).get('/api/outreach/mine')).body.proofs.length, 0);
});

test('bài Góc nhìn cần ít nhất 150 chữ', async () => {
  const a = await register('0900000303');
  const body = (words) => ({ roundNo: 1, proofType: 'VIEWPOINT_10', publicUrl: 'https://blog.example.vn/goc-nhin', contentText: Array(words).fill('chữ').join(' ') });
  assert.equal((await as(a.token).post('/api/outreach', body(149))).body.error.code, 'VIEWPOINT_TOO_SHORT');
  assert.equal((await as(a.token).post('/api/outreach', body(150))).status, 201);
});

test('Giám khảo duyệt và từ chối, Điều phối hủy điểm khi kiểm tra lần 2; điểm vào bảng xếp hạng và có nhật ký', async () => {
  const a = await register('0900000304');
  await as(a.token).post('/api/outreach', share(a.code, 1));
  await as(a.token).post('/api/outreach', share(a.code, 2));
  // Có bài thi thì mới có dòng trên bảng.
  await ensureRounds();
  await Round.updateOne({ roundNo: 1 }, { startsAt: new Date(Date.now() - 600000), endsAt: new Date(Date.now() + 3600000) });
  await as(a.token).post('/api/submissions', { problemId: 'r1-cong-truong', mode: 'CONTEST', language: 'PYTHON3', verdict: 'AC' });

  const queue = (await as(staff.judge).get('/api/admin/outreach?status=PENDING')).body;
  assert.equal(queue.total, 2);
  assert.equal(queue.proofs[0].contestant.code, a.code);
  const raw = JSON.stringify(queue);
  assert.ok(!raw.includes('0900000304') && !raw.includes('example.edu.vn'), 'hàng đợi của Giám khảo không có số điện thoại, email');
  assert.equal((await as(staff.problem_admin).get('/api/admin/outreach')).status, 403);

  const [first, second] = queue.proofs.map((p) => p.id);
  // Điều phối không duyệt thay Giám khảo; Giám khảo không hủy điểm lần 2.
  assert.equal((await as(staff.coordinator).post(`/api/admin/outreach/${first}/review`, { action: 'APPROVE' })).status, 403);
  assert.equal((await as(staff.judge).post(`/api/admin/outreach/${first}/review`, { action: 'REJECT', reason: 'ngắn' })).status, 400);
  const ok = await as(staff.judge).post(`/api/admin/outreach/${first}/review`, { action: 'APPROVE' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.pointsAwarded, 5);
  assert.equal((await as(staff.judge).post(`/api/admin/outreach/${first}/review`, { action: 'APPROVE' })).body.error.code, 'ALREADY_REVIEWED');
  assert.equal((await as(staff.judge).post(`/api/admin/outreach/${second}/review`, { action: 'REJECT', reason: 'Ảnh chụp không ở chế độ công khai.' })).status, 200);

  const board = () => request(app).get('/api/leaderboards/entries').then((r) => r.body.entries[0].roundShareScores['1']);
  assert.equal(await board(), 5);

  assert.equal((await as(staff.judge).post(`/api/admin/outreach/${first}/review`, { action: 'REVOKE_SECOND_CHECK', reason: REASON })).status, 403);
  const revoke = await as(staff.coordinator).post(`/api/admin/outreach/${first}/review`, { action: 'REVOKE_SECOND_CHECK', reason: REASON });
  assert.equal(revoke.body.status, 'REVOKED_SECOND_CHECK');
  assert.equal(await board(), 0);
  assert.equal((await as(staff.coordinator).post(`/api/admin/outreach/${second}/review`, { action: 'REVOKE_SECOND_CHECK', reason: REASON })).body.error.code, 'NOT_APPROVED');

  const actions = (await AuditLog.find().sort({ createdAt: 1 })).map((l) => l.action);
  assert.deepEqual(actions, ['APPROVE_SHARE', 'REJECT_SHARE', 'REVOKE_SHARE']);
  const mine = (await as(a.token).get('/api/outreach/mine')).body.proofs;
  assert.equal(mine.find((p) => p.id === first).reviewNote, REASON);
});

test('ảnh minh chứng: lưu khi khớp mã băm, chỉ người duyệt xem được; 10% bài duyệt vào hàng kiểm tra lần 2', async () => {
  config.uploadDir = mkdtempSync(path.join(tmpdir(), 'ript-uploads-'));
  const a = await register('0900000311');
  const b = await register('0900000312');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('anh-chup-bai-chia-se')]);
  const hash = createHash('sha256').update(png).digest('hex');
  const sent = await as(a.token).post('/api/outreach', share(a.code, 31, { imageHash: hash }));
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const id = sent.body.proof.id;
  assert.equal(sent.body.proof.imageStored, false);
  const put = (token, body, type = 'image/png') =>
    request(app).put(`/api/outreach/${id}/image`).set('authorization', `Bearer ${token}`).set('content-type', type).send(body);

  assert.equal((await put(b.token, png)).status, 404, 'không tải ảnh vào minh chứng của người khác');
  assert.equal((await put(a.token, Buffer.from('khong-phai-anh'))).body.error.code, 'BAD_IMAGE');
  const other = Buffer.concat([png, Buffer.from('x')]);
  assert.equal((await put(a.token, other)).body.error.code, 'IMAGE_MISMATCH');
  assert.equal((await put(a.token, Buffer.alloc(3 * 1024 * 1024 + 10))).status, 413);
  const ok = await put(a.token, png);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.proof.imageStored, true);

  const image = (token) => request(app).get(`/api/admin/outreach/${id}/image`).set('authorization', `Bearer ${token}`);
  assert.equal((await image(a.token)).status, 401);
  assert.equal((await image(staff.problem_admin)).status, 403);
  const got = await image(staff.judge).buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
  assert.equal(got.status, 200);
  assert.equal(got.headers['content-type'], 'image/png');
  assert.ok(got.body.equals(png));

  // Bài thứ nhất rơi vào mẫu, bài thứ hai thì không.
  const second = await as(a.token).post('/api/outreach', share(a.code, 32, { roundNo: 2, imageHash: HASH('c') }));
  assert.equal(second.status, 201, JSON.stringify(second.body));
  const realPick = sampling.pick;
  const review = (who, pid, action, reason) => as(staff[who]).post(`/api/admin/outreach/${pid}/review`, { action, reason });
  try {
    sampling.pick = () => true;
    assert.equal((await review('judge', id, 'APPROVE')).body.sampled, true);
    sampling.pick = () => false;
    assert.equal((await review('judge', second.body.proof.id, 'APPROVE')).body.sampled, false);
  } finally {
    sampling.pick = realPick;
  }
  assert.equal((await put(a.token, png)).body.error.code, 'ALREADY_REVIEWED');

  const queue = () => as(staff.coordinator).get('/api/admin/outreach?secondCheck=PENDING').then((r) => r.body);
  const q = await queue();
  assert.equal(q.total, 1);
  assert.equal(q.proofs[0].id, id);
  assert.equal(q.proofs[0].hasImage, true);
  assert.equal((await review('judge', id, 'CONFIRM_SECOND_CHECK')).status, 403);
  assert.equal((await review('coordinator', id, 'CONFIRM_SECOND_CHECK')).status, 200);
  assert.equal((await review('coordinator', id, 'CONFIRM_SECOND_CHECK')).body.error.code, 'ALREADY_CHECKED');
  assert.equal((await queue()).total, 0);
  assert.ok(await AuditLog.exists({ action: 'CONFIRM_SHARE' }));
  const mine = (await as(a.token).get('/api/outreach/mine')).body.proofs.find((p) => p.id === id);
  assert.equal(mine.pointsAwarded, 5, 'giữ điểm sau khi kiểm tra lần 2');
});
