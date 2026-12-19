import { HttpError } from '../../lib/errors.js';
import { sendNotice } from '../auth/otp.sender.js';
import { Contestant } from '../contestants/contestant.model.js';
import { leaderboardEntries, resetBoardCache } from '../progress/progress.service.js';
import { Appeal, SCOPES, Snapshot } from './publication.model.js';

export const PUBLISH_RULES = { appealHours: 48, maxOpenAppealsPerRound: 3 };
const HOUR = 60 * 60 * 1000;
const scopeOfRound = (roundNo) => `ROUND_${roundNo}`;
const roundOfScope = (scope) => (scope.startsWith('ROUND_') ? Number(scope.slice(6)) : null);

const latest = (scope) => Snapshot.findOne({ scope }).sort({ versionNo: -1 });

const toPublic = (s) =>
  s
    ? {
        status: s.status,
        versionNo: s.versionNo,
        publishedAt: s.publishedAt.toISOString(),
        appealDeadlineAt: s.appealDeadlineAt?.toISOString() ?? null,
      }
    : null;

/** Trạng thái công bố của cả năm bảng, và dữ liệu đã chốt của những bảng Chính thức. */
export async function publicationState() {
  const state = {};
  const official = {};
  for (const scope of SCOPES) {
    const snap = await latest(scope);
    state[scope] = toPublic(snap);
    if (snap?.status === 'OFFICIAL') official[scope] = snap.entries;
  }
  return { state, official };
}

/**
 * Công bố Tạm thời (mở 48 giờ khiếu nại) hoặc Chính thức (chốt dữ liệu để trao giải).
 * Chính thức cần đã có bản Tạm thời và không còn khiếu nại nào đang mở của vòng đó.
 */
export async function publish(scope, status, staffEmail, now = new Date()) {
  const prev = await latest(scope);
  if (prev?.status === 'OFFICIAL') {
    throw new HttpError(409, 'ALREADY_OFFICIAL', 'Bảng này đã công bố chính thức, không công bố lại được.');
  }
  if (status === 'OFFICIAL') {
    if (!prev) throw new HttpError(409, 'NO_PROVISIONAL', 'Bạn công bố tạm thời trước, hết thời hạn khiếu nại rồi mới công bố chính thức.');
    const roundNo = roundOfScope(scope);
    const open = await Appeal.countDocuments(roundNo ? { roundNo, status: 'OPEN' } : { status: 'OPEN' });
    if (open > 0) {
      throw new HttpError(409, 'OPEN_APPEALS', `Còn ${open} khiếu nại chưa xử lý. Xử lý xong mới công bố chính thức được.`);
    }
  }
  resetBoardCache();
  const snap = await Snapshot.create({
    scope,
    versionNo: (prev?.versionNo ?? 0) + 1,
    status,
    entries: status === 'OFFICIAL' ? await leaderboardEntries(now) : [],
    publishedAt: now,
    appealDeadlineAt: status === 'PROVISIONAL' ? new Date(now.getTime() + PUBLISH_RULES.appealHours * HOUR) : (prev?.appealDeadlineAt ?? null),
    publishedBy: staffEmail,
  });
  return { before: toPublic(prev), after: toPublic(snap) };
}

const toOwnAppeal = (a) => ({
  id: String(a._id),
  roundNo: a.roundNo,
  category: a.category,
  description: a.description,
  status: a.status,
  resolutionNote: a.resolutionNote,
  createdAt: a.createdAt.toISOString(),
  resolvedAt: a.resolvedAt?.toISOString() ?? null,
});

/** Khiếu nại chỉ nhận trong 48 giờ sau khi bảng của vòng đó được công bố tạm thời. */
export async function submitAppeal(contestant, input, now = new Date()) {
  const snap = await latest(scopeOfRound(input.roundNo));
  if (!snap) throw new HttpError(400, 'APPEAL_NOT_OPEN', `Bảng Vòng ${input.roundNo} chưa công bố kết quả tạm thời nên chưa nhận khiếu nại.`);
  if (snap.status === 'OFFICIAL' || !snap.appealDeadlineAt || now > snap.appealDeadlineAt) {
    throw new HttpError(400, 'APPEAL_CLOSED', `Đã hết 48 giờ nhận khiếu nại của Vòng ${input.roundNo}.`);
  }
  const open = await Appeal.countDocuments({ contestant: contestant._id, roundNo: input.roundNo, status: 'OPEN' });
  if (open >= PUBLISH_RULES.maxOpenAppealsPerRound) {
    throw new HttpError(409, 'APPEAL_LIMIT', 'Bạn đang có 3 khiếu nại chờ xử lý cho vòng này. Bạn chờ phản hồi rồi gửi tiếp.');
  }
  return toOwnAppeal(await Appeal.create({ contestant: contestant._id, ...input }));
}

export const myAppeals = async (contestant) =>
  (await Appeal.find({ contestant: contestant._id }).sort({ createdAt: -1 })).map(toOwnAppeal);

export async function listAppeals({ status, page, pageSize }) {
  const filter = status ? { status } : {};
  const [total, rows] = await Promise.all([
    Appeal.countDocuments(filter),
    Appeal.find(filter).sort({ createdAt: 1 }).skip((page - 1) * pageSize).limit(pageSize).populate('contestant', 'code nickname school'),
  ]);
  return {
    total,
    appeals: rows.map((a) => ({
      ...toOwnAppeal(a),
      handledBy: a.handledBy,
      contestant: a.contestant ? { code: a.contestant.code, nickname: a.contestant.nickname, schoolName: a.contestant.school.name } : null,
    })),
  };
}

export async function resolveAppeal(id, status, note, staffEmail, now = new Date()) {
  const appeal = await Appeal.findById(id).catch(() => null);
  if (!appeal) throw new HttpError(404, 'APPEAL_NOT_FOUND', 'Không có khiếu nại này.');
  if (appeal.status !== 'OPEN') throw new HttpError(409, 'ALREADY_RESOLVED', 'Khiếu nại này đã được xử lý.');
  appeal.status = status;
  appeal.resolutionNote = note;
  appeal.handledBy = staffEmail;
  appeal.resolvedAt = now;
  await appeal.save();
  const owner = await Contestant.findById(appeal.contestant).select('code email');
  // Thể lệ: phản hồi qua email trong 2 ngày làm việc. Kênh gửi thư thật chưa nối, nên hiện chỉ ghi ra log.
  if (owner) await sendNotice({ kind: 'appeal_reply', to: owner.email, roundNo: appeal.roundNo, status, note });
  return { appeal: toOwnAppeal(appeal), ownerCode: owner?.code ?? '' };
}
