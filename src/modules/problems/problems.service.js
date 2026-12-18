import { HttpError } from '../../lib/errors.js';
import { getRound, roundStatus } from '../rounds/rounds.service.js';
import { Problem, SLOTS_PER_MODE } from './problem.model.js';

/** Đề đêm thi: 4 bài 6 điểm, 4 bài 10 điểm, 2 bài 18 điểm, tổng 100; chia đều 5 UDU và 5 AIoT. */
export const CONTEST_SHAPE = { 6: 4, 10: 4, 18: 2 };
export const VERIFY_HOURS_BEFORE = 48;

export const toAdminProblem = (p) => ({
  id: String(p._id),
  roundNo: p.roundNo,
  mode: p.mode,
  order: p.order,
  title: p.title,
  statement: p.statement,
  track: p.track,
  zoneCode: p.zoneCode,
  difficulty: p.difficulty,
  points: p.points,
  interactionType: p.interactionType,
  maxBlocks: p.maxBlocks,
  codyProblemId: p.codyProblemId,
  verifiedAt: p.verifiedAt,
  verifiedBy: p.verifiedBy,
  isLocked: p.isLocked,
  updatedBy: p.updatedBy,
  updatedAt: p.updatedAt,
});

/** Bản gửi cho thí sinh: không có mã máy chấm, không có thông tin nội bộ. */
export const toContestantProblem = (p) => ({
  id: String(p._id),
  order: p.order,
  title: p.title,
  statement: p.statement,
  track: p.track,
  zoneCode: p.zoneCode,
  difficulty: p.difficulty,
  points: p.points,
  interactionType: p.interactionType,
  maxBlocks: p.maxBlocks,
});

/** Tạo mới hoặc sửa bài ở đúng vị trí (vòng, loại, thứ tự). Sửa nội dung thì phải kiểm thử lại. */
export async function saveProblem(input, editorEmail) {
  if (input.order > SLOTS_PER_MODE[input.mode]) {
    throw new HttpError(400, 'BAD_ORDER', `Bộ ${input.mode} của một vòng chỉ có ${SLOTS_PER_MODE[input.mode]} bài.`);
  }
  if (input.mode === 'LAB' ? input.points !== 0 : input.points === 0) {
    throw new HttpError(400, 'BAD_POINTS', 'Bài Lab không tính điểm thi (0 điểm); bài thi phải là 6, 10 hoặc 18 điểm.');
  }
  const key = { roundNo: input.roundNo, mode: input.mode, order: input.order };
  const existing = await Problem.findOne(key);
  const before = existing ? toAdminProblem(existing) : null;
  const problem = existing ?? new Problem(key);
  Object.assign(problem, input, { updatedBy: editorEmail, verifiedAt: null, verifiedBy: '' });
  await problem.save();
  return { before, after: toAdminProblem(problem) };
}

export async function findProblem(id) {
  const problem = /^[a-f0-9]{24}$/i.test(id) ? await Problem.findById(id) : null;
  if (!problem) throw new HttpError(404, 'PROBLEM_NOT_FOUND', 'Không tìm thấy bài này.');
  return problem;
}

/** Ghi nhận kiểm thử độc lập: người kiểm phải khác người sửa bài lần cuối. */
export async function verifyProblem(id, testerEmail, now = new Date()) {
  const problem = await findProblem(id);
  if (problem.updatedBy === testerEmail) {
    throw new HttpError(409, 'NOT_INDEPENDENT', 'Người kiểm thử phải khác người soạn hoặc sửa bài lần cuối.');
  }
  if (!problem.codyProblemId) {
    throw new HttpError(409, 'NO_JUDGE_LINK', 'Bài chưa có mã trên máy chấm nên chưa giải thử được.');
  }
  const before = toAdminProblem(problem);
  problem.verifiedAt = now;
  problem.verifiedBy = testerEmail;
  await problem.save();
  return { before, after: toAdminProblem(problem) };
}

/** Kiểm một bộ đề đã sẵn sàng cho đêm thi chưa; trả danh sách việc còn thiếu (rỗng là đạt). */
export async function checkSet(roundNo, mode, now = new Date()) {
  const round = await getRound(roundNo);
  const problems = await Problem.find({ roundNo, mode }).sort({ order: 1 });
  const issues = [];
  const need = SLOTS_PER_MODE[mode];
  if (problems.length < need) issues.push(`Mới có ${problems.length}/${need} bài.`);

  if (mode !== 'LAB') {
    for (const [points, count] of Object.entries(CONTEST_SHAPE)) {
      const have = problems.filter((p) => p.points === Number(points)).length;
      if (have !== count) issues.push(`Cần ${count} bài ${points} điểm, đang có ${have}.`);
    }
    for (const track of ['UDU', 'AIOT']) {
      const have = problems.filter((p) => p.track === track).length;
      if (have !== 5) issues.push(`Cần 5 bài nhánh ${track === 'AIOT' ? 'AIoT' : track}, đang có ${have}.`);
    }
    const deadline = new Date(round.startsAt.getTime() - VERIFY_HOURS_BEFORE * 60 * 60 * 1000);
    const unverified = problems.filter((p) => !p.verifiedAt);
    if (unverified.length) issues.push(`${unverified.length} bài chưa được kiểm thử độc lập.`);
    const late = problems.filter((p) => p.verifiedAt && p.verifiedAt > deadline);
    if (late.length) issues.push(`${late.length} bài kiểm thử muộn hơn mốc ${VERIFY_HOURS_BEFORE} giờ trước đêm thi.`);
    if (unverified.length === 0 && now > deadline && late.length === 0) {
      // Đủ điều kiện: không thêm gì.
    }
  }
  const noLink = problems.filter((p) => !p.codyProblemId).length;
  if (noLink) issues.push(`${noLink} bài chưa có mã trên máy chấm.`);
  return { total: problems.length, need, issues, ready: issues.length === 0 };
}

/**
 * Đề cho thí sinh. Lab mở tự do. Đề thi chỉ trả khi vòng đang mở hoặc đã kết thúc;
 * trước giờ thi trả 403 ARENA_LOCKED. Đang dùng đề dự phòng thì trả bộ BACKUP.
 */
export async function problemsForContestant(roundNo, mode, now = new Date()) {
  if (mode === 'LAB') {
    const labs = await Problem.find({ roundNo, mode: 'LAB' }).sort({ order: 1 });
    return { arenaStatus: null, problems: labs.map(toContestantProblem) };
  }
  const round = await getRound(roundNo);
  const status = roundStatus(round, now);
  if (status === 'UPCOMING') {
    throw new HttpError(403, 'ARENA_LOCKED', 'Đề thi chỉ mở đúng giờ bắt đầu đêm thi.', { opensAt: round.startsAt });
  }
  const set = await Problem.find({ roundNo, mode: round.usingBackup ? 'BACKUP' : 'CONTEST' }).sort({ order: 1 });
  return { arenaStatus: status, problems: set.map(toContestantProblem) };
}
