import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { AuditLog } from '../src/modules/admin/audit.model.js';
import { signPhoneToken } from '../src/modules/auth/tokens.js';
import { Contestant } from '../src/modules/contestants/contestant.model.js';
import { Standing, Submission } from '../src/modules/progress/progress.model.js';
import { resetBoardCache } from '../src/modules/progress/progress.service.js';
import { Round } from '../src/modules/rounds/round.model.js';
import { ensureRounds } from '../src/modules/rounds/rounds.service.js';
import { seedSchools } from '../src/modules/schools/schools.service.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
const MIN = 60 * 1000;
const PASSWORD = 'mat-khau-thi-sinh';
const yearsAgo = (n) => `${new Date().getUTCFullYear() - n}-01-01`;

async function register(phone, over = {}) {
  const res = await request(app)
    .post('/api/contestants')
    .set('authorization', `Bearer ${signPhoneToken(phone)}`)
    .send({
      fullName: 'Trần Thị Thử',
      password: PASSWORD,
      nickname: `nick${phone.slice(-3)}`,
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
  return res.body.sessionToken;
}

const as = (token) => ({
  get: (url) => request(app).get(url).set('authorization', `Bearer ${token}`),
  post: (url, body) => request(app).post(url).set('authorization', `Bearer ${token}`).send(body),
  put: (url, body) => request(app).put(url).set('authorization', `Bearer ${token}`).send(body),
});

/** Đặt Vòng 1 bắt đầu cách đây `agoMin` phút, kéo dài 90 phút. */
async function openRound1(agoMin) {
  await ensureRounds();
  const startsAt = new Date(Date.now() - agoMin * MIN);
  await Round.updateOne({ roundNo: 1 }, { startsAt, endsAt: new Date(startsAt.getTime() + 90 * MIN), extraMinutes: 0, gateLocked: false });
}

const contest = (verdict, over = {}) => ({ problemId: 'r1-cong-truong', mode: 'CONTEST', language: 'PYTHON3', verdict, sourceCode: 'print(1)', ...over });
/** Lùi mốc nộp gần nhất để không phải chờ 15 giây thật. */
const skipGap = () => Standing.updateMany({}, { lastSubmittedAt: new Date(Date.now() - 20000) });

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  await seedSchools();
  resetBoardCache();
});

test('trước giờ mở đề: bài thi bị từ chối, bài Lab vẫn nộp được', async () => {
  const t = await register('0900000201');
  const early = await as(t).post('/api/submissions', contest('AC'));
  assert.equal(early.status, 403);
  assert.equal(early.body.error.code, 'ARENA_LOCKED');
  const lab = await as(t).post('/api/submissions', { problemId: 'lab-r1-01', mode: 'LAB', language: 'BLOCKLY_PY', verdict: 'AC' });
  assert.equal(lab.status, 201);
  assert.equal(lab.body.standing.pointsEarned, 0);
});

test('điểm tra theo danh mục của máy chủ; phạt = phút từ lúc mở đề + 5 phút mỗi lần sai, lỗi biên dịch không phạt', async () => {
  const t = await register('0900000202');
  await openRound1(15);
  assert.equal((await as(t).post('/api/submissions', contest('CE'))).status, 201);
  await skipGap();
  assert.equal((await as(t).post('/api/submissions', contest('WA'))).status, 201);
  await skipGap();
  const ac = await as(t).post('/api/submissions', contest('AC'));
  assert.equal(ac.status, 201);
  assert.equal(ac.body.submission.score, 6);
  assert.equal(ac.body.standing.wrongAttempts, 1);
  assert.equal(ac.body.standing.penaltyMinutes, 20);
  // Nộp đúng lần nữa không được cộng thêm.
  await skipGap();
  const again = await as(t).post('/api/submissions', contest('AC'));
  assert.equal(again.body.submission.score, 0);
  assert.equal(again.body.standing.pointsEarned, 6);
});

test('nộp lại cùng bài trong 15 giây bị chặn 429 kèm số giây còn chờ', async () => {
  const t = await register('0900000203');
  await openRound1(10);
  assert.equal((await as(t).post('/api/submissions', contest('WA'))).status, 201);
  const fast = await as(t).post('/api/submissions', contest('AC'));
  assert.equal(fast.status, 429);
  assert.equal(fast.body.error.code, 'RATE_LIMITED');
  assert.ok(fast.body.error.details.retryIn > 0 && fast.body.error.details.retryIn <= 15);
  // Bài khác thì không bị chặn.
  assert.equal((await as(t).post('/api/submissions', contest('AC', { problemId: 'r1-bai-xe' }))).status, 201);
});

test('hết giờ: trong 5 giây trễ còn nhận, quá thì CONTEST_CLOSED; khóa cổng thì GATE_LOCKED', async () => {
  const t = await register('0900000204');
  await ensureRounds();
  const end = (msAgo) => Round.updateOne({ roundNo: 1 }, { startsAt: new Date(Date.now() - 90 * MIN - msAgo), endsAt: new Date(Date.now() - msAgo), extraMinutes: 0 });
  await end(2000);
  assert.equal((await as(t).post('/api/submissions', contest('AC'))).status, 201);
  await end(8000);
  const late = await as(t).post('/api/submissions', contest('AC', { problemId: 'r1-bai-xe' }));
  assert.equal(late.status, 403);
  assert.equal(late.body.error.code, 'CONTEST_CLOSED');
  await openRound1(5);
  await Round.updateOne({ roundNo: 1 }, { gateLocked: true });
  assert.equal((await as(t).post('/api/submissions', contest('AC', { problemId: 'r1-bai-xe' }))).body.error.code, 'GATE_LOCKED');
});

test('dưới 16 tuổi chưa có đồng ý của phụ huynh không nộp được bài thi', async () => {
  const t = await register('0900000205', { birthDate: yearsAgo(14), guardianName: 'Trần Văn Bố', guardianPhone: '0911111111' });
  await openRound1(5);
  const res = await as(t).post('/api/submissions', contest('AC'));
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'CONSENT_REQUIRED');
});

test('bản nháp, mật mã và tiến độ khôi phục được ở máy khác; lịch sử nộp chỉ của chính mình', async () => {
  const t = await register('0900000206');
  const other = await register('0900000207');
  await openRound1(5);
  await as(t).post('/api/submissions', contest('WA'));
  await as(t).post('/api/submissions', { problemId: 'lab-r1-01', mode: 'LAB', language: 'BLOCKLY_PY', verdict: 'AC' });
  assert.equal((await as(t).put('/api/drafts/r1-cong-truong:python', { kind: 'code', content: 'print(1)' })).status, 200);
  assert.equal((await as(t).put('/api/drafts/r1-cong-truong:python', { kind: 'code', content: 'print(2)' })).status, 200);
  assert.equal((await as(t).put('/api/drafts/r1-bai-xe', { kind: 'blockly', content: '{"blocks":{}}' })).status, 200);
  assert.equal((await as(t).put('/api/drafts/a b', { kind: 'code', content: '' })).status, 400);
  assert.equal((await as(t).post('/api/me/ciphers', { roundNo: 1 })).status, 204);
  assert.equal((await as(t).post('/api/me/ciphers', { roundNo: 1 })).status, 204);

  const p = (await as(t).get('/api/me/progress')).body;
  assert.equal(p.codeDrafts['r1-cong-truong:python'], 'print(2)');
  assert.equal(p.blocklyDrafts['r1-bai-xe'], '{"blocks":{}}');
  assert.deepEqual(p.labAcceptedIds, ['lab-r1-01']);
  assert.deepEqual(p.solvedCiphers, [1]);
  assert.ok(p.xpPoints > 10);
  assert.equal(p.contestProgress['r1-cong-truong'].wrongAttempts, 1);

  const mine = (await as(t).get('/api/submissions?problemId=r1-cong-truong&mode=CONTEST')).body.submissions;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].verdict, 'WA');
  assert.equal(mine[0].sourceCode, undefined);
  assert.equal((await as(other).get(`/api/submissions/${mine[0].id}`)).status, 404);
  assert.equal((await as(other).get('/api/me/progress')).body.labAcceptedIds.length, 0);
  assert.equal((await request(app).get('/api/me/progress')).status, 401);
});

test('dữ liệu bảng xếp hạng công khai không lộ thông tin cá nhân', async () => {
  const t = await register('0900000208');
  await openRound1(12);
  await as(t).post('/api/submissions', contest('AC', { problemId: 'r1-tram-dien' }));
  const res = await request(app).get('/api/leaderboards/entries');
  assert.equal(res.status, 200);
  assert.equal(res.body.entries.length, 1);
  const e = res.body.entries[0];
  assert.equal(e.nickname, 'nick208');
  assert.equal(e.roundCodeScores['1'], 18);
  assert.equal(e.roundBossSolved['1'], 1);
  assert.deepEqual(e.roundsParticipated, [1]);
  const raw = JSON.stringify(res.body);
  for (const secret of ['0900000208', 'example.edu.vn', 'Trần Thị Thử', 'birthDate', 'phone', 'email']) {
    assert.ok(!raw.includes(secret), `lộ ${secret}`);
  }
  assert.equal(await Submission.countDocuments(), 1);
});

test('đăng nhập máy khác trong giờ thi ghi SESSION_KICK; ngoài giờ thi thì không', async () => {
  await register('0900000209');
  const login = () => request(app).post('/api/auth/login').send({ account: '0900000209', password: PASSWORD });
  const first = await login();
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(await AuditLog.countDocuments({ action: 'SESSION_KICK' }), 0);
  await openRound1(5);
  await login();
  const logs = await AuditLog.find({ action: 'SESSION_KICK' });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].targetId, (await Contestant.findOne({ phone: '0900000209' })).code);
});

test('bộ câu hỏi Khám phá Ngành: đúng cả 5 câu được 10 XP, chỉ một lần', async () => {
  const a = await register('0900000390');
  const send = (answers) => request(app).post('/api/me/career-quiz').set('authorization', `Bearer ${a}`).send({ answers });
  const miss = await send([1, 0, 2, 0, 0]);
  assert.deepEqual(miss.body, { passed: false, wrong: [4], xpAwarded: 0 });
  assert.equal((await send([1, 0, 2, 0, 3])).body.xpAwarded, 10);
  assert.equal((await send([1, 0, 2, 0, 3])).body.xpAwarded, 0);
  assert.equal((await send([1, 0])).status, 400);
  const p = (await request(app).get('/api/me/progress').set('authorization', `Bearer ${a}`)).body;
  assert.equal(p.xpPoints, 10);
  assert.equal(p.careerQuizDone, true);
});
