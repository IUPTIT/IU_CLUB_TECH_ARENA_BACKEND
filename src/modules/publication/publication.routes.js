import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../../lib/errors.js';
import { MIN_REASON } from '../admin/admin.routes.js';
import { AuditLog, writeAudit } from '../admin/audit.model.js';
import { issueManualOtp, normalizePhone } from '../auth/otp.service.js';
import { Contestant } from '../contestants/contestant.model.js';
import { requireSession } from '../contestants/contestants.routes.js';
import { OutreachProof } from '../outreach/outreach.model.js';
import { leaderboardEntries, luckyDrawList, resetBoardCache } from '../progress/progress.service.js';
import { Round } from '../rounds/round.model.js';
import { getRound, toPublicRound } from '../rounds/rounds.service.js';
import { requireRole, requireStaff } from '../staff/staff.routes.js';
import { APPEAL_CATEGORIES, SCOPES } from './publication.model.js';
import { listAppeals, myAppeals, publicationState, publish, resolveAppeal, submitAppeal } from './publication.service.js';

const reason = z.string().trim().min(MIN_REASON, `Bạn ghi lý do, ít nhất ${MIN_REASON} ký tự.`).max(500);
const roundNo = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const PAGE_SIZE = 50;

export const publicationRouter = Router();

/** Công khai: bảng nào đang Tạm thời, bảng nào đã Chính thức, hạn khiếu nại. */
publicationRouter.get('/leaderboards/publication', async (_req, res) => {
  res.json(await publicationState());
});

// Điều phối đối soát rồi công bố tạm thời; công bố chính thức là quyền của Quản trị Hệ thống.
publicationRouter.post('/admin/leaderboards/:scope/publish', requireStaff, async (req, res) => {
  const scope = z.enum(SCOPES).parse(req.params.scope);
  const body = z.object({ status: z.enum(['PROVISIONAL', 'OFFICIAL']), reason }).parse(req.body);
  requireRole(...(body.status === 'OFFICIAL' ? [] : ['coordinator']))(req, res, () => {});
  const { before, after } = await publish(scope, body.status, req.staff.email);
  await writeAudit(req, { action: 'PUBLISH_BXH', targetType: 'leaderboard', targetId: scope, reason: body.reason, before, after });
  res.json({ scope, publication: after });
});

publicationRouter.post('/appeals', requireSession, async (req, res) => {
  const body = z
    .object({
      roundNo,
      category: z.enum(APPEAL_CATEGORIES),
      description: z.string().trim().min(20, 'Bạn mô tả rõ nội dung khiếu nại, ít nhất 20 ký tự.').max(2000),
    })
    .parse(req.body);
  res.status(201).json({ appeal: await submitAppeal(req.contestant, body) });
});

publicationRouter.get('/appeals/mine', requireSession, async (req, res) => {
  res.json({ appeals: await myAppeals(req.contestant) });
});

publicationRouter.get('/admin/appeals', requireStaff, requireRole('coordinator', 'problem_admin'), async (req, res) => {
  const q = z
    .object({ status: z.enum(['OPEN', 'RESOLVED', 'REJECTED']).optional(), page: z.coerce.number().int().min(1).max(10000).default(1) })
    .parse(req.query);
  res.json({ page: q.page, pageSize: PAGE_SIZE, ...(await listAppeals({ ...q, pageSize: PAGE_SIZE })) });
});

publicationRouter.post('/admin/appeals/:id/resolve', requireStaff, requireRole('coordinator'), async (req, res) => {
  const body = z.object({ status: z.enum(['RESOLVED', 'REJECTED']), reason }).parse(req.body);
  const { appeal, ownerCode } = await resolveAppeal(req.params.id, body.status, body.reason, req.staff.email);
  await writeAudit(req, {
    action: 'RESOLVE_APPEAL',
    targetType: 'appeal',
    targetId: `${ownerCode} · Vòng ${appeal.roundNo} · ${appeal.id}`,
    reason: body.reason,
    before: { status: 'OPEN' },
    after: { status: appeal.status },
  });
  res.json({ appeal });
});

/** Điều 4: bài lỗi do Ban Tổ chức thì mọi thí sinh đã dự đêm thi được cộng tròn 6 điểm, không tính phạt. */
publicationRouter.post('/admin/arena/:roundNo/article4', requireStaff, requireRole(), async (req, res) => {
  const no = roundNo.parse(Number(req.params.roundNo));
  const body = z.object({ reason }).parse(req.body);
  const round = await getRound(no);
  if (round.article4Bonus) throw new HttpError(409, 'ALREADY_APPLIED', `Vòng ${no} đã được cộng 6 điểm theo Điều 4.`);
  const before = toPublicRound(round);
  await Round.updateOne({ roundNo: no }, { article4Bonus: true });
  resetBoardCache();
  const after = toPublicRound(await getRound(no));
  await writeAudit(req, { action: 'ARTICLE4_BONUS_6', targetType: 'round', targetId: no, reason: body.reason, before, after });
  res.json({ round: after });
});

/** Thí sinh không nhận được mã qua Zalo: Điều phối cấp một mã dùng một lần rồi gửi cho thí sinh qua Zalo OA. */
publicationRouter.post('/admin/zalo/manual-code', requireStaff, requireRole('coordinator'), async (req, res) => {
  const body = z.object({ phone: z.string(), reason }).parse(req.body);
  const phone = normalizePhone(body.phone);
  if (!phone) return res.status(400).json({ error: { code: 'BAD_PHONE', message: 'Số điện thoại chưa đúng.' } });
  const issued = await issueManualOtp(phone);
  await writeAudit(req, {
    action: 'MANUAL_ZALO_VERIFY',
    targetType: 'phone',
    targetId: `${phone.slice(0, 3)}****${phone.slice(-3)}`,
    reason: body.reason,
  });
  res.json(issued);
});

const csvCell = (v) => {
  const text = v === null || v === undefined ? '' : String(v);
  // Chặn công thức khi mở bằng Excel, rồi bọc ngoặc kép.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};
const toCsv = (header, rows) => `﻿${[header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

const EXPORTS = {
  leaderboard: {
    roles: ['coordinator'],
    build: async () => {
      resetBoardCache();
      const entries = await leaderboardEntries();
      const sum = (o) => o[1] + o[2] + o[3];
      return toCsv(
        ['Mã dự thi', 'Biệt danh', 'Trường', 'Tỉnh/TP', 'Khối', 'Code V1', 'Lan tỏa V1', 'Phạt V1', 'Code V2', 'Lan tỏa V2', 'Phạt V2', 'Code V3', 'Lan tỏa V3', 'Phạt V3', 'Tổng Code mùa', 'Số vòng đã dự'],
        entries
          .sort((a, b) => sum(b.roundCodeScores) - sum(a.roundCodeScores))
          .map((e) => [
            e.id, e.nickname, e.schoolName, e.province, e.grade,
            ...[1, 2, 3].flatMap((r) => [e.roundCodeScores[r], e.roundShareScores[r], e.roundPenalties[r]]),
            sum(e.roundCodeScores), e.roundsParticipated.length,
          ]),
      );
    },
  },
  outreach: {
    roles: ['coordinator', 'judge'],
    build: async () => {
      const rows = await OutreachProof.find().sort({ createdAt: 1 }).populate('contestant', 'code nickname');
      return toCsv(
        ['Mã dự thi', 'Biệt danh', 'Vòng', 'Loại', 'Đường dẫn', 'Trạng thái', 'Điểm', 'Ghi chú duyệt', 'Người duyệt', 'Kiểm tra lần 2', 'Nộp lúc'],
        rows.map((p) => [p.contestant?.code, p.contestant?.nickname, p.roundNo, p.proofType, p.publicUrl, p.status, p.pointsAwarded, p.reviewNote, p.reviewedBy, p.secondCheckedBy, p.createdAt.toISOString()]),
      );
    },
  },
  'lucky-draw': {
    roles: ['coordinator'],
    build: async () => {
      const list = await luckyDrawList();
      return toCsv(['Mã quay số', 'Mã dự thi', 'Biệt danh', 'Trường', 'Tỉnh/TP'], list.map((l) => [l.luckyCode, l.code, l.nickname, l.schoolName, l.province]));
    },
  },
  audit: {
    roles: [],
    build: async () => {
      const rows = await AuditLog.find().sort({ createdAt: 1 }).lean();
      return toCsv(
        ['Thời gian', 'Người thực hiện', 'Vai', 'Việc đã làm', 'Loại đối tượng', 'Đối tượng', 'Lý do'],
        rows.map((l) => [l.createdAt.toISOString(), l.actorEmail, l.actorRole, l.action, l.targetType, l.targetId, l.reason]),
      );
    },
  },
};

publicationRouter.get('/admin/exports/:kind', requireStaff, async (req, res) => {
  const kind = z.enum(Object.keys(EXPORTS)).parse(req.params.kind);
  requireRole(...EXPORTS[kind].roles)(req, res, () => {});
  const csv = await EXPORTS[kind].build();
  await writeAudit(req, { action: 'EXPORT_DATA', targetType: 'export', targetId: kind, reason: `Xuất tệp CSV: ${kind}.` });
  res
    .set('content-type', 'text/csv; charset=utf-8')
    .set('content-disposition', `attachment; filename="ript-tech-arena-${kind}.csv"`)
    .send(csv);
});

// Đếm số thí sinh để trang quản trị biết có gì để xuất.
publicationRouter.get('/admin/exports', requireStaff, async (_req, res) => {
  res.json({ contestants: await Contestant.countDocuments({ role: 'contestant' }), proofs: await OutreachProof.countDocuments() });
});
