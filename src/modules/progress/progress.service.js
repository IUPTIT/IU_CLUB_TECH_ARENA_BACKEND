import { readFileSync } from 'node:fs';
import { config } from '../../config.js';
import { HttpError } from '../../lib/errors.js';
import { Contestant } from '../contestants/contestant.model.js';
import { sharePointsByContestant } from '../outreach/outreach.service.js';
import { Round } from '../rounds/round.model.js';
import { Reward } from './reward.model.js';
import { getRound, roundStatus } from '../rounds/rounds.service.js';
import { Cipher, Draft, Standing, Submission } from './progress.model.js';

/**
 * Danh mục bài dựng sẵn (mã bài, vòng, điểm), xuất từ frontend. Máy chủ tự tra điểm ở đây,
 * không nhận điểm từ trình duyệt.
 */
const catalogue = JSON.parse(readFileSync(new URL('./catalogue.json', import.meta.url), 'utf8'));
const CONTEST = new Map(catalogue.contest.map((p) => [p.id, p]));
const LAB = new Map(catalogue.lab.map((p) => [p.id, p]));

export const SUBMIT_RULES = { minGapSeconds: 15, wrongPenaltyMinutes: 5, cipherXp: 10, historySize: 20, draftMaxChars: 60000 };

/** Production không được tin kết quả do trình duyệt tự chấm, trừ khi Ban Tổ chức bật rõ ràng để diễn tập. */
export function assertJudgeUsable() {
  if (config.isProd && !config.allowBrowserJudge) {
    throw new Error('Chưa nối máy chấm cody.ript.vn: điểm đang do trình duyệt tự chấm. Đặt ALLOW_BROWSER_JUDGE=true nếu chỉ diễn tập.');
  }
}

const canCompete = (c) => ['not_required', 'confirmed'].includes(c.consent.status);

function findProblem(problemId, mode) {
  const problem = (mode === 'CONTEST' ? CONTEST : LAB).get(problemId);
  if (!problem) throw new HttpError(404, 'PROBLEM_NOT_FOUND', 'Không có bài này.');
  return problem;
}

const toPublicSubmission = (s) => ({
  id: String(s._id),
  problemId: s.problemId,
  mode: s.mode,
  language: s.language,
  verdict: s.verdict,
  score: s.scoreAwarded,
  penaltyMinutes: s.penaltyMinutes,
  accuracyPercent: s.accuracyPercent,
  submittedAt: s.submittedAt.toISOString(),
});

const toPublicStanding = (s) => ({
  accepted: s.accepted,
  pointsEarned: s.points,
  wrongAttempts: s.wrongAttempts,
  penaltyMinutes: s.penaltyMinutes,
  bestAccuracy: s.bestAccuracy ?? undefined,
  lastLanguage: s.lastLanguage ?? undefined,
  acceptedAt: s.acceptedAt?.toISOString(),
});

/**
 * Ghi một lần nộp. Bài thi chỉ nhận trong giờ mở cổng (kể cả 5 giây trễ), cách lần nộp trước của cùng bài
 * ít nhất 15 giây. Phạt = số phút từ lúc mở đề tới lần đúng đầu tiên + 5 phút cho mỗi lần sai trước đó;
 * lỗi biên dịch không bị phạt.
 */
export async function submit(contestant, input, now = new Date()) {
  const problem = findProblem(input.problemId, input.mode);
  const isContest = input.mode === 'CONTEST';
  let round = null;

  if (isContest) {
    if (!canCompete(contestant)) {
      throw new HttpError(403, 'CONSENT_REQUIRED', 'Hồ sơ cần phiếu đồng ý của phụ huynh được duyệt trước khi vào thi.');
    }
    round = await getRound(problem.round);
    const status = roundStatus(round, now);
    if (status === 'UPCOMING') throw new HttpError(403, 'ARENA_LOCKED', 'Chưa tới giờ mở đề.');
    if (status === 'LOCKED') throw new HttpError(403, 'GATE_LOCKED', 'Ban Tổ chức đang tạm khóa cổng nộp bài.');
    if (status === 'CLOSED') throw new HttpError(403, 'CONTEST_CLOSED', 'Đã hết giờ nộp bài của vòng này.');
  }

  const key = { contestant: contestant._id, problemId: problem.id, mode: input.mode };
  const standing = (await Standing.findOne(key)) ?? new Standing({ ...key, roundNo: problem.round });

  if (isContest && standing.lastSubmittedAt) {
    const gap = (now - standing.lastSubmittedAt) / 1000;
    if (gap < SUBMIT_RULES.minGapSeconds) {
      const retryIn = Math.ceil(SUBMIT_RULES.minGapSeconds - gap);
      throw new HttpError(429, 'RATE_LIMITED', `Bạn chờ ${retryIn} giây nữa rồi nộp lại bài này.`, { retryIn });
    }
  }

  const accepted = input.verdict === 'AC';
  const firstAccept = accepted && !standing.accepted;
  let score = 0;
  let penalty = 0;
  if (firstAccept) {
    standing.accepted = true;
    standing.acceptedAt = now;
    if (isContest) {
      score = problem.points;
      penalty =
        Math.max(0, Math.floor((now - round.startsAt) / 60000)) + standing.wrongAttempts * SUBMIT_RULES.wrongPenaltyMinutes;
      standing.points = score;
      standing.penaltyMinutes = penalty;
    }
  } else if (!accepted && !standing.accepted && input.verdict !== 'CE') {
    standing.wrongAttempts += 1;
  }
  if (typeof input.accuracyPercent === 'number') {
    standing.bestAccuracy = Math.max(standing.bestAccuracy ?? 0, input.accuracyPercent);
  }
  standing.lastLanguage = input.language;
  standing.lastSubmittedAt = now;

  const submission = await Submission.create({
    contestant: contestant._id,
    problemId: problem.id,
    roundNo: problem.round,
    mode: input.mode,
    language: input.language,
    sourceCode: input.sourceCode ?? '',
    blocklyJson: input.blocklyJson ?? '',
    verdict: input.verdict,
    scoreAwarded: score,
    penaltyMinutes: penalty,
    accuracyPercent: input.accuracyPercent ?? null,
    judgedBy: 'browser',
    submittedAt: now,
  });
  await standing.save();
  boardCache.at = 0;
  return { submission: toPublicSubmission(submission), standing: toPublicStanding(standing) };
}

export async function history(contestant, problemId, mode) {
  findProblem(problemId, mode);
  const rows = await Submission.find({ contestant: contestant._id, problemId, mode })
    .sort({ submittedAt: -1 })
    .limit(SUBMIT_RULES.historySize);
  return rows.map(toPublicSubmission);
}

export async function getSubmission(contestant, id) {
  const row = await Submission.findOne({ _id: id, contestant: contestant._id }).catch(() => null);
  if (!row) throw new HttpError(404, 'SUBMISSION_NOT_FOUND', 'Không có lần nộp này.');
  return toPublicSubmission(row);
}

export async function saveDraft(contestant, kind, key, content, now = new Date()) {
  await Draft.updateOne({ contestant: contestant._id, kind, key }, { $set: { content, updatedAt: now } }, { upsert: true });
  return { key, kind, savedAt: now.toISOString() };
}

export async function solveCipher(contestant, roundNo) {
  await Cipher.updateOne({ contestant: contestant._id, roundNo }, { $setOnInsert: { roundNo } }, { upsert: true });
}

/**
 * Tính lại điểm một bài thi cho mọi thí sinh từ nhật ký bài nộp: số lần sai trước lần đúng đầu tiên,
 * điểm theo danh mục bài hiện tại, phạt theo giờ mở đề hiện tại. Kết quả đúng/sai của từng lần nộp giữ nguyên
 * (chấm lại bằng bộ test mới cần máy chấm cody.ript.vn).
 */
export async function recalculateProblem(problemId) {
  const problem = CONTEST.get(problemId);
  if (!problem) return null;
  const round = await getRound(problem.round);
  const subs = await Submission.find({ problemId, mode: 'CONTEST' }).sort({ submittedAt: 1 }).lean();
  const byContestant = new Map();
  for (const s of subs) {
    const id = String(s.contestant);
    if (!byContestant.has(id)) byContestant.set(id, []);
    byContestant.get(id).push(s);
  }
  let changed = 0;
  for (const [contestant, list] of byContestant) {
    const firstAc = list.find((s) => s.verdict === 'AC');
    const before = firstAc ? list.filter((s) => s.submittedAt < firstAc.submittedAt) : list;
    const wrongAttempts = before.filter((s) => s.verdict !== 'AC' && s.verdict !== 'CE').length;
    const next = {
      accepted: Boolean(firstAc),
      acceptedAt: firstAc?.submittedAt ?? null,
      wrongAttempts,
      points: firstAc ? problem.points : 0,
      penaltyMinutes: firstAc
        ? Math.max(0, Math.floor((firstAc.submittedAt - round.startsAt) / 60000)) + wrongAttempts * SUBMIT_RULES.wrongPenaltyMinutes
        : 0,
    };
    const standing = await Standing.findOne({ contestant, problemId, mode: 'CONTEST' });
    if (!standing) continue;
    const same = ['accepted', 'wrongAttempts', 'points', 'penaltyMinutes'].every((k) => standing[k] === next[k]);
    if (same) continue;
    Object.assign(standing, next);
    await standing.save();
    changed += 1;
  }
  boardCache.at = 0;
  return { problemId, contestants: byContestant.size, submissions: subs.length, changed };
}

// Đáp án bộ 5 câu hỏi Khám phá Ngành; câu hỏi nằm ở frontend (src/arena/data/career.ts), giữ cùng thứ tự.
export const CAREER_QUIZ = { answers: [1, 0, 2, 0, 3], xp: 10 };

/** Chấm bộ câu hỏi Khám phá Ngành. Đúng cả 5 câu thì nhận 10 XP, chỉ một lần. */
export async function answerCareerQuiz(contestant, answers) {
  const wrong = CAREER_QUIZ.answers.flatMap((right, i) => (answers[i] === right ? [] : [i]));
  if (wrong.length > 0) return { passed: false, wrong, xpAwarded: 0 };
  const res = await Reward.updateOne(
    { contestant: contestant._id, kind: 'CAREER_QUIZ' },
    { $setOnInsert: { xp: CAREER_QUIZ.xp } },
    { upsert: true },
  );
  return { passed: true, wrong: [], xpAwarded: res.upsertedCount ? CAREER_QUIZ.xp : 0 };
}

/** Toàn bộ tiến độ của một thí sinh, để trình duyệt khôi phục khi đổi máy hoặc tải lại trang. */
export async function progressOf(contestant) {
  const [standings, drafts, ciphers, rewards] = await Promise.all([
    Standing.find({ contestant: contestant._id }),
    Draft.find({ contestant: contestant._id }),
    Cipher.find({ contestant: contestant._id }),
    Reward.find({ contestant: contestant._id }).lean(),
  ]);
  const contestProgress = {};
  const labAcceptedIds = [];
  let xp = ciphers.length * SUBMIT_RULES.cipherXp + rewards.reduce((sum, r) => sum + r.xp, 0);
  for (const s of standings) {
    if (s.mode === 'CONTEST') contestProgress[s.problemId] = toPublicStanding(s);
    else if (s.accepted) {
      labAcceptedIds.push(s.problemId);
      xp += LAB.get(s.problemId)?.xp ?? 0;
    }
  }
  const codeDrafts = {};
  const blocklyDrafts = {};
  for (const d of drafts) (d.kind === 'code' ? codeDrafts : blocklyDrafts)[d.key] = d.content;
  return {
    contestProgress,
    labAcceptedIds,
    solvedCiphers: ciphers.map((c) => c.roundNo).sort(),
    cluesCount: cluesFrom(standings),
    luckyDrawCode: cluesFrom(standings) >= CLUE_RULES.total ? luckyCodeOf(contestant.code) : null,
    xpPoints: xp,
    careerQuizDone: rewards.some((r) => r.kind === 'CAREER_QUIZ'),
    codeDrafts,
    blocklyDrafts,
  };
}

const boardCache = { at: 0, entries: [] };
export const BOARD_TTL_MS = 15000;
const zero = () => ({ 1: 0, 2: 0, 3: 0 });

/**
 * Dữ liệu thô cho ba bảng xếp hạng: mỗi thí sinh có kết quả một dòng, theo từng vòng.
 * Công khai, nên chỉ có biệt danh, trường, tỉnh, khối; không có họ tên, email, số điện thoại, ngày sinh.
 */
export async function leaderboardEntries(now = new Date()) {
  if (now.getTime() - boardCache.at < BOARD_TTL_MS) return boardCache.entries;
  const standings = await Standing.find({ $or: [{ mode: 'CONTEST' }, { mode: 'LAB', accepted: true }] }).lean();
  const byContestant = new Map();
  for (const s of standings) {
    const id = String(s.contestant);
    if (!byContestant.has(id)) {
      byContestant.set(id, {
        code: zero(), penalty: zero(), boss: zero(), udu: zero(), aiot: zero(), lastAccept: zero(), lab: zero(), rounds: new Set(),
      });
    }
    const e = byContestant.get(id);
    if (s.mode === 'LAB') {
      e.lab[s.roundNo] += 1;
      continue;
    }
    e.rounds.add(s.roundNo);
    if (!s.accepted) continue;
    const p = CONTEST.get(s.problemId);
    if (!p) continue;
    e.code[s.roundNo] += s.points;
    e.penalty[s.roundNo] += s.penaltyMinutes;
    if (p.tier === 'BOSS') e.boss[s.roundNo] += 1;
    if (p.track === 'UDU') e.udu[s.roundNo] += s.points;
    else e.aiot[s.roundNo] += s.points;
    e.lastAccept[s.roundNo] = Math.max(e.lastAccept[s.roundNo], s.penaltyMinutes - s.wrongAttempts * SUBMIT_RULES.wrongPenaltyMinutes);
  }
  const shares = await sharePointsByContestant();
  // Điều 4: người đã dự đêm thi của vòng được cộng tròn 6 điểm, tổng điểm Code một vòng không quá 100.
  const bonusRounds = (await Round.find({ article4Bonus: true }).select('roundNo').lean()).map((r) => r.roundNo);
  for (const e of byContestant.values()) {
    for (const r of bonusRounds) if (e.rounds.has(r)) e.code[r] = Math.min(100, e.code[r] + 6);
  }
  const people = await Contestant.find({ _id: { $in: [...byContestant.keys()] }, role: 'contestant' })
    .select('code nickname province school grade companion')
    .lean();
  const entries = people
    .map((c) => {
      const e = byContestant.get(String(c._id));
      return {
        id: c.code,
        nickname: c.nickname || c.code,
        schoolId: c.school.code ?? `pending:${c.school.name}`,
        schoolName: c.school.name,
        schoolVerified: c.school.status === 'listed',
        province: c.province,
        grade: c.grade,
        companion: c.companion,
        roundCodeScores: e.code,
        roundShareScores: shares.get(String(c._id)) ?? zero(),
        roundPenalties: e.penalty,
        roundBossSolved: e.boss,
        roundUduScores: e.udu,
        roundAiotScores: e.aiot,
        lastAcceptedMinuteByRound: e.lastAccept,
        labAcceptedByRound: e.lab,
        roundsParticipated: [...e.rounds].sort(),
      };
    })
    .filter((e) => e.roundsParticipated.length > 0);
  boardCache.at = now.getTime();
  boardCache.entries = entries;
  return entries;
}

export const CLUE_RULES = { perRound: 5, total: 15 };

/** Số mảnh manh mối: mỗi khu đã giải đúng (bài thi hoặc Lab) là một mảnh, tối đa 5 mảnh mỗi vòng. */
function cluesFrom(standings) {
  const zones = { 1: new Set(), 2: new Set(), 3: new Set() };
  for (const s of standings) {
    if (!s.accepted) continue;
    const p = (s.mode === 'CONTEST' ? CONTEST : LAB).get(s.problemId);
    if (p) zones[p.round].add(p.zoneId);
  }
  return [1, 2, 3].reduce((sum, r) => sum + Math.min(CLUE_RULES.perRound, zones[r].size), 0);
}

export const luckyCodeOf = (code) => `RIPT-LUCKY-${code.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-6)}`;

/** Thí sinh đủ 15/15 mảnh manh mối, kèm mã quay số may mắn. */
export async function luckyDrawList() {
  const standings = await Standing.find({ accepted: true }).lean();
  const byContestant = new Map();
  for (const s of standings) {
    const id = String(s.contestant);
    if (!byContestant.has(id)) byContestant.set(id, []);
    byContestant.get(id).push(s);
  }
  const ids = [...byContestant.entries()].filter(([, list]) => cluesFrom(list) >= CLUE_RULES.total).map(([id]) => id);
  const people = await Contestant.find({ _id: { $in: ids }, role: 'contestant' }).select('code nickname province school').lean();
  return people.map((c) => ({ luckyCode: luckyCodeOf(c.code), code: c.code, nickname: c.nickname, schoolName: c.school.name, province: c.province }));
}

export const resetBoardCache = () => {
  boardCache.at = 0;
};
