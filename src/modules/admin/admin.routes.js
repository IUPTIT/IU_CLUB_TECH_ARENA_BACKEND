import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../../lib/errors.js';
import { Contestant } from '../contestants/contestant.model.js';
import { ageOn } from '../contestants/contestants.service.js';
import { requireSession } from '../contestants/contestants.routes.js';
import {
  INTERACTION_TYPES,
  PROBLEM_DIFFICULTIES,
  PROBLEM_MODES,
  PROBLEM_TRACKS,
  Problem,
} from '../problems/problem.model.js';
import {
  checkSet,
  findProblem,
  problemsForContestant,
  saveProblem,
  toAdminProblem,
  verifyProblem,
} from '../problems/problems.service.js';
import { controlRound, getRound, roundStatus } from '../rounds/rounds.service.js';
import { School, foldVietnamese } from '../schools/school.model.js';
import { requireRole, requireStaff } from '../staff/staff.routes.js';
import { AUDIT_ACTIONS, AuditLog, writeAudit } from './audit.model.js';

// Thể lệ: thao tác quản trị nào cũng phải ghi lý do, ít nhất 20 ký tự.
export const MIN_REASON = 20;
const reason = z.string().trim().min(MIN_REASON, `Bạn ghi lý do, ít nhất ${MIN_REASON} ký tự.`).max(500);
const roundNo = z.coerce.number().int().min(1).max(3);
const page = z.coerce.number().int().min(1).max(10000).default(1);
const PAGE_SIZE = 50;
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Hồ sơ đầy đủ cho Điều phối: có số điện thoại, email, ngày sinh. Không trả ra ngoài khu quản trị. */
const toAdminContestant = (c, now) => ({
  code: c.code,
  fullName: c.fullName,
  nickname: c.nickname,
  birthDate: c.birthDate.toISOString().slice(0, 10),
  age: ageOn(c.birthDate, now),
  email: c.email,
  phone: c.phone,
  province: c.province,
  school: { id: c.school.code, name: c.school.name, status: c.school.status },
  grade: c.grade,
  className: c.className,
  guardian: c.consent.status === 'not_required' ? null : { name: c.guardian.name, phone: c.guardian.phone },
  consentStatus: c.consent.status,
  consentDeadline: c.consent.purgeAt,
  consentRejectionReason: c.consent.rejectionReason || null,
  representativeRequired: c.representativeRequired,
  registeredAt: c.createdAt,
});

export const adminRouter = Router();
const staff = [requireStaff];
const coordinator = [requireStaff, requireRole('coordinator')];
const problemAdmin = [requireStaff, requireRole('problem_admin')];
const sysAdmin = [requireStaff, requireRole()];

/* ---------- Tổng quan: chỉ có số đếm, vai nào cũng xem được ---------- */

adminRouter.get('/admin/overview', staff, async (_req, res) => {
  const [contestants, pendingConsents, pendingSchools, problems, auditLogs] = await Promise.all([
    Contestant.countDocuments(),
    Contestant.countDocuments({ 'consent.status': 'pending' }),
    Contestant.distinct('school.name', { 'school.status': 'pending' }),
    Problem.countDocuments(),
    AuditLog.countDocuments(),
  ]);
  res.json({ contestants, pendingConsents, pendingSchools: pendingSchools.length, problems, auditLogs });
});

/* ---------- FN-36: thí sinh, phiếu phụ huynh, gộp trường ---------- */

const contestantQuery = z.object({
  q: z.string().trim().max(80).optional(),
  consent: z.enum(['not_required', 'pending', 'confirmed', 'rejected']).optional(),
  school: z.enum(['listed', 'pending']).optional(),
  page,
});

adminRouter.get('/admin/contestants', coordinator, async (req, res) => {
  const query = contestantQuery.parse(req.query);
  const filter = {};
  if (query.consent) filter['consent.status'] = query.consent;
  if (query.school) filter['school.status'] = query.school;
  if (query.q) {
    const rx = { $regex: escapeRegex(query.q), $options: 'i' };
    filter.$or = [{ fullName: rx }, { nickname: rx }, { code: rx }, { email: rx }, { phone: rx }, { 'school.name': rx }];
  }
  const now = new Date();
  const [total, rows] = await Promise.all([
    Contestant.countDocuments(filter),
    Contestant.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE),
  ]);
  res.json({ total, page: query.page, pageSize: PAGE_SIZE, contestants: rows.map((c) => toAdminContestant(c, now)) });
});

const consentBody = z.object({ action: z.enum(['APPROVE', 'REJECT']), reason });

adminRouter.post('/admin/contestants/:code/consent', coordinator, async (req, res) => {
  const body = consentBody.parse(req.body);
  const contestant = await Contestant.findOne({ code: req.params.code });
  if (!contestant) throw new HttpError(404, 'CONTESTANT_NOT_FOUND', 'Không tìm thấy thí sinh này.');
  if (!['pending', 'rejected'].includes(contestant.consent.status)) {
    throw new HttpError(409, 'CONSENT_NOT_PENDING', 'Hồ sơ này không có phiếu đồng ý đang chờ duyệt.');
  }
  const now = new Date();
  const before = { consentStatus: contestant.consent.status };
  if (body.action === 'APPROVE') {
    Object.assign(contestant.consent, {
      status: 'confirmed',
      confirmedAt: now,
      tokenHash: null,
      purgeAt: null,
      rejectionReason: '',
      reviewedBy: req.staff.email,
    });
  } else {
    // Từ chối: giữ hạn xóa 7 ngày để hồ sơ không nằm lại vô thời hạn.
    Object.assign(contestant.consent, { status: 'rejected', rejectionReason: body.reason, reviewedBy: req.staff.email });
  }
  await contestant.save();
  const log = await writeAudit(req, {
    action: body.action === 'APPROVE' ? 'APPROVE_CONSENT' : 'REJECT_CONSENT',
    targetType: 'contestant',
    targetId: contestant.code,
    reason: body.reason,
    before,
    after: { consentStatus: contestant.consent.status },
  });
  res.json({ contestant: toAdminContestant(contestant, now), auditLogId: String(log._id) });
});

adminRouter.get('/admin/schools/pending', coordinator, async (_req, res) => {
  const rows = await Contestant.aggregate([
    { $match: { 'school.status': 'pending' } },
    { $group: { _id: { name: '$school.name', province: '$province' }, contestants: { $sum: 1 } } },
    { $sort: { contestants: -1, '_id.name': 1 } },
  ]);
  res.json({ schools: rows.map((r) => ({ name: r._id.name, province: r._id.province, contestants: r.contestants })) });
});

const mergeBody = z.object({
  sourceName: z.string().trim().min(1).max(120),
  province: z.string().trim().min(1).max(60),
  targetSchoolId: z.string().trim().min(1).max(40),
  reason,
});

adminRouter.post('/admin/schools/merge', coordinator, async (req, res) => {
  const body = mergeBody.parse(req.body);
  const target = await School.findOne({ code: body.targetSchoolId });
  if (!target) throw new HttpError(404, 'SCHOOL_NOT_FOUND', 'Không có trường chuẩn này trong danh mục.');
  const filter = { 'school.status': 'pending', 'school.name': body.sourceName, province: body.province };
  const result = await Contestant.updateMany(filter, {
    $set: { school: { code: target.code, name: target.name, status: 'listed' } },
  });
  if (result.modifiedCount === 0) {
    throw new HttpError(404, 'NOTHING_TO_MERGE', 'Không còn hồ sơ nào dùng tên trường này.');
  }
  const log = await writeAudit(req, {
    action: 'MERGE_SCHOOL',
    targetType: 'school',
    targetId: target.code,
    reason: body.reason,
    before: { name: body.sourceName, province: body.province, status: 'pending' },
    after: { name: target.name, merged: result.modifiedCount },
  });
  res.json({ merged: result.modifiedCount, target: { id: target.code, name: target.name }, auditLogId: String(log._id) });
});

adminRouter.get('/admin/schools/search', coordinator, async (req, res) => {
  const q = z.string().trim().max(80).parse(req.query.q ?? '');
  const rows = await School.find(q ? { searchName: { $regex: escapeRegex(foldVietnamese(q)) } } : {})
    .sort({ name: 1 })
    .limit(20)
    .lean();
  res.json({ schools: rows.map((s) => ({ id: s.code, name: s.name, province: s.province })) });
});

/* ---------- FN-38: điều hành đêm thi (chỉ Quản trị Hệ thống) ---------- */

const controlBody = z.discriminatedUnion('action', [
  z.object({ action: z.literal('EXTEND_TIME'), extraMinutes: z.number().int().min(1).max(30), reason }),
  z.object({ action: z.literal('LOCK_GATE'), reason }),
  z.object({ action: z.literal('OPEN_GATE'), reason }),
  z.object({ action: z.literal('SWITCH_BACKUP'), reason }),
  z.object({
    action: z.literal('UPDATE_SCHEDULE'),
    startsAt: z.string().datetime({ offset: true }),
    endsAt: z.string().datetime({ offset: true }),
    reason,
  }),
]);

adminRouter.post('/admin/arena/:roundNo/control', sysAdmin, async (req, res) => {
  const no = roundNo.parse(req.params.roundNo);
  const body = controlBody.parse(req.body);
  if (body.action === 'SWITCH_BACKUP') {
    const set = await checkSet(no, 'BACKUP');
    if (set.total < set.need) {
      throw new HttpError(409, 'BACKUP_NOT_READY', `Đề dự phòng Vòng ${no} mới có ${set.total}/${set.need} bài.`);
    }
  }
  const { before, after } = await controlRound(no, body);
  const log = await writeAudit(req, {
    action: body.action,
    targetType: 'round',
    targetId: no,
    reason: body.reason,
    before,
    after,
  });
  res.json({ actionApplied: body.action, round: after, auditLogId: String(log._id) });
});

/* ---------- FN-37: ngân hàng đề (Quản trị Đề) ---------- */

const problemQuery = z.object({ roundNo, mode: z.enum(PROBLEM_MODES) });

adminRouter.get('/admin/problems', problemAdmin, async (req, res) => {
  const query = problemQuery.parse(req.query);
  const problems = await Problem.find(query).sort({ order: 1 });
  res.json({ problems: problems.map(toAdminProblem), check: await checkSet(query.roundNo, query.mode) });
});

const problemBody = z.object({
  roundNo: z.number().int().min(1).max(3),
  mode: z.enum(PROBLEM_MODES),
  order: z.number().int().min(1).max(15),
  title: z.string().trim().min(2, 'Bạn nhập tên bài.').max(120),
  statement: z.string().trim().max(8000).default(''),
  track: z.enum(PROBLEM_TRACKS),
  zoneCode: z.number().int().min(1).max(10),
  difficulty: z.enum(PROBLEM_DIFFICULTIES),
  points: z.union([z.literal(0), z.literal(6), z.literal(10), z.literal(18)]),
  interactionType: z.enum(INTERACTION_TYPES),
  maxBlocks: z.number().int().min(1).max(500).nullable().default(null),
  codyProblemId: z.string().trim().max(100).default(''),
  reason,
});

/** Đề thi và đề dự phòng bị khóa sửa từ lúc đêm thi bắt đầu. */
async function assertEditable(problemRoundNo, mode) {
  if (mode === 'LAB') return;
  const round = await getRound(problemRoundNo);
  if (roundStatus(round) !== 'UPCOMING') {
    throw new HttpError(409, 'PROBLEM_FROZEN', 'Đêm thi đã bắt đầu nên đề của vòng này không sửa được nữa.');
  }
}

adminRouter.put('/admin/problems', problemAdmin, async (req, res) => {
  const { reason: why, ...input } = problemBody.parse(req.body);
  await assertEditable(input.roundNo, input.mode);
  const { before, after } = await saveProblem(input, req.staff.email);
  const log = await writeAudit(req, {
    action: 'SAVE_PROBLEM',
    targetType: 'problem',
    targetId: after.id,
    reason: why,
    before,
    after,
  });
  res.json({ problem: after, auditLogId: String(log._id) });
});

adminRouter.post('/admin/problems/:id/verify', problemAdmin, async (req, res) => {
  const body = z.object({ reason }).parse(req.body);
  const { before, after } = await verifyProblem(req.params.id, req.staff.email);
  const log = await writeAudit(req, {
    action: 'VERIFY_PROBLEM',
    targetType: 'problem',
    targetId: after.id,
    reason: body.reason,
    before: { verifiedAt: before.verifiedAt },
    after: { verifiedAt: after.verifiedAt, verifiedBy: after.verifiedBy },
  });
  res.json({ problem: after, auditLogId: String(log._id) });
});

adminRouter.delete('/admin/problems/:id', problemAdmin, async (req, res) => {
  const body = z.object({ reason }).parse(req.body);
  const problem = await findProblem(req.params.id);
  await assertEditable(problem.roundNo, problem.mode);
  const before = toAdminProblem(problem);
  await problem.deleteOne();
  const log = await writeAudit(req, {
    action: 'DELETE_PROBLEM',
    targetType: 'problem',
    targetId: before.id,
    reason: body.reason,
    before,
  });
  res.json({ deleted: true, auditLogId: String(log._id) });
});

/* ---------- FN-40: nhật ký bất biến (chỉ Quản trị Hệ thống, chỉ đọc) ---------- */

const auditQuery = z.object({ action: z.enum(AUDIT_ACTIONS).optional(), q: z.string().trim().max(80).optional(), page });

adminRouter.get('/admin/audit-logs', sysAdmin, async (req, res) => {
  const query = auditQuery.parse(req.query);
  const filter = {};
  if (query.action) filter.action = query.action;
  if (query.q) {
    const rx = { $regex: escapeRegex(query.q), $options: 'i' };
    filter.$or = [{ actorEmail: rx }, { targetId: rx }, { reason: rx }];
  }
  const [total, rows] = await Promise.all([
    AuditLog.countDocuments(filter),
    AuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .lean(),
  ]);
  res.json({
    total,
    page: query.page,
    pageSize: PAGE_SIZE,
    logs: rows.map((l) => ({
      id: String(l._id),
      at: l.createdAt,
      actorEmail: l.actorEmail,
      actorRole: l.actorRole,
      action: l.action,
      targetType: l.targetType,
      targetId: l.targetId,
      reason: l.reason,
      before: l.before,
      after: l.after,
    })),
  });
});

/* ---------- Đề cho thí sinh ---------- */

adminRouter.get('/rounds/:roundNo/problems', requireSession, async (req, res) => {
  const no = roundNo.parse(req.params.roundNo);
  const mode = z.enum(['LAB', 'CONTEST']).default('CONTEST').parse(req.query.mode);
  if (mode === 'CONTEST' && !['not_required', 'confirmed'].includes(req.contestant.consent.status)) {
    throw new HttpError(403, 'CONSENT_REQUIRED', 'Hồ sơ cần phiếu đồng ý của phụ huynh được duyệt trước khi vào thi.');
  }
  const now = new Date();
  res.json({ serverTime: now.toISOString(), ...(await problemsForContestant(no, mode, now)) });
});
