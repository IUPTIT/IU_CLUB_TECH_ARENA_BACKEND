import { Router } from 'express';
import { z } from 'zod';
import { MIN_REASON } from '../admin/admin.routes.js';
import { writeAudit } from '../admin/audit.model.js';
import { requireSession } from '../contestants/contestants.routes.js';
import { resetBoardCache } from '../progress/progress.service.js';
import { requireRole, requireStaff } from '../staff/staff.routes.js';
import { PROOF_STATUSES, PROOF_TYPES } from './outreach.model.js';
import { listForReview, myProofs, reviewProof, submitProof } from './outreach.service.js';

const roundNo = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const PAGE_SIZE = 50;

const submitBody = z.object({
  roundNo,
  proofType: z.enum(PROOF_TYPES),
  publicUrl: z.string().trim().max(500).regex(/^https?:\/\/\S+$/i, 'Đường dẫn bắt đầu bằng http:// hoặc https://.'),
  contentText: z.string().trim().min(1, 'Bạn nhập lời dẫn hoặc bài viết.').max(6000),
  imageHash: z.string().regex(/^[a-f0-9]{64}$/, 'Mã băm ảnh không hợp lệ.').optional(),
  imageName: z.string().trim().max(160).optional(),
});

const reviewBody = z
  .object({
    action: z.enum(['APPROVE', 'REJECT', 'REVOKE_SECOND_CHECK']),
    reason: z.string().trim().max(500).default(''),
  })
  .refine((b) => b.action === 'APPROVE' || b.reason.length >= MIN_REASON, {
    path: ['reason'],
    message: `Bạn ghi lý do, ít nhất ${MIN_REASON} ký tự.`,
  });

const AUDIT = { APPROVE: 'APPROVE_SHARE', REJECT: 'REJECT_SHARE', REVOKE_SECOND_CHECK: 'REVOKE_SHARE' };

export const outreachRouter = Router();

outreachRouter.post('/outreach', requireSession, async (req, res) => {
  res.status(201).json({ proof: await submitProof(req.contestant, submitBody.parse(req.body)) });
});

outreachRouter.get('/outreach/mine', requireSession, async (req, res) => {
  res.json({ proofs: await myProofs(req.contestant) });
});

// Giám khảo duyệt và từ chối; Điều phối xem hàng đợi và làm bước kiểm tra lần 2.
outreachRouter.get('/admin/outreach', requireStaff, requireRole('judge', 'coordinator'), async (req, res) => {
  const q = z
    .object({
      status: z.enum(PROOF_STATUSES).optional(),
      roundNo: z.coerce.number().int().min(1).max(3).optional(),
      page: z.coerce.number().int().min(1).max(10000).default(1),
    })
    .parse(req.query);
  res.json({ page: q.page, pageSize: PAGE_SIZE, ...(await listForReview({ ...q, pageSize: PAGE_SIZE })) });
});

outreachRouter.post('/admin/outreach/:id/review', requireStaff, async (req, res) => {
  const body = reviewBody.parse(req.body);
  // Hủy điểm khi kiểm tra lần 2 là việc của Điều phối; duyệt và từ chối là việc của Giám khảo.
  requireRole(body.action === 'REVOKE_SECOND_CHECK' ? 'coordinator' : 'judge')(req, res, () => {});
  const note = body.reason || 'Hợp lệ.';
  const result = await reviewProof(req.params.id, body.action, note, req.staff.email);
  await writeAudit(req, {
    action: AUDIT[body.action],
    targetType: 'outreach_proof',
    targetId: `${result.ownerCode} · Vòng ${result.proof.roundNo} · ${req.params.id}`,
    reason: note,
    before: result.before,
    after: result.after,
  });
  resetBoardCache();
  res.json({ status: result.after.status, pointsAwarded: result.after.pointsAwarded });
});
