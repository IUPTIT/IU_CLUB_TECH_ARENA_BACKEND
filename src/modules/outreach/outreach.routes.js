import express, { Router } from 'express';
import { z } from 'zod';
import { MIN_REASON } from '../admin/admin.routes.js';
import { writeAudit } from '../admin/audit.model.js';
import { requireSession } from '../contestants/contestants.routes.js';
import { resetBoardCache } from '../progress/progress.service.js';
import { requireRole, requireStaff } from '../staff/staff.routes.js';
import { PROOF_STATUSES, PROOF_TYPES } from './outreach.model.js';
import {
  OUTREACH_RULES,
  listForReview,
  myProofs,
  readProofImage,
  reviewProof,
  saveProofImage,
  submitProof,
} from './outreach.service.js';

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
    action: z.enum(['APPROVE', 'REJECT', 'REVOKE_SECOND_CHECK', 'CONFIRM_SECOND_CHECK']),
    reason: z.string().trim().max(500).default(''),
  })
  .refine((b) => b.action === 'APPROVE' || b.action === 'CONFIRM_SECOND_CHECK' || b.reason.length >= MIN_REASON, {
    path: ['reason'],
    message: `Bạn ghi lý do, ít nhất ${MIN_REASON} ký tự.`,
  });

const AUDIT = {
  APPROVE: 'APPROVE_SHARE',
  REJECT: 'REJECT_SHARE',
  REVOKE_SECOND_CHECK: 'REVOKE_SHARE',
  CONFIRM_SECOND_CHECK: 'CONFIRM_SHARE',
};
const SECOND_CHECK = ['REVOKE_SECOND_CHECK', 'CONFIRM_SECOND_CHECK'];

export const outreachRouter = Router();

outreachRouter.post('/outreach', requireSession, async (req, res) => {
  res.status(201).json({ proof: await submitProof(req.contestant, submitBody.parse(req.body)) });
});

// Ảnh gửi dạng nhị phân, tối đa 3 MB. Loại tệp thật được kiểm tra lại bằng chữ ký đầu tệp.
outreachRouter.put(
  '/outreach/:id/image',
  requireSession,
  express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: OUTREACH_RULES.maxImageBytes }),
  async (req, res) => {
    res.json({ proof: await saveProofImage(req.contestant, req.params.id, req.body) });
  },
);

outreachRouter.get('/admin/outreach/:id/image', requireStaff, requireRole('judge', 'coordinator'), async (req, res) => {
  const { data, contentType } = await readProofImage(req.params.id);
  res.set('content-type', contentType).set('cache-control', 'private, no-store').set('x-content-type-options', 'nosniff').send(data);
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
      secondCheck: z.enum(['PENDING']).optional(),
      page: z.coerce.number().int().min(1).max(10000).default(1),
    })
    .parse(req.query);
  res.json({ page: q.page, pageSize: PAGE_SIZE, ...(await listForReview({ ...q, pageSize: PAGE_SIZE })) });
});

outreachRouter.post('/admin/outreach/:id/review', requireStaff, async (req, res) => {
  const body = reviewBody.parse(req.body);
  // Hủy điểm khi kiểm tra lần 2 là việc của Điều phối; duyệt và từ chối là việc của Giám khảo.
  requireRole(SECOND_CHECK.includes(body.action) ? 'coordinator' : 'judge')(req, res, () => {});
  const note = body.reason || (body.action === 'CONFIRM_SECOND_CHECK' ? 'Kiểm tra lần 2: giữ điểm.' : 'Hợp lệ.');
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
  res.json({ status: result.after.status, pointsAwarded: result.after.pointsAwarded, sampled: result.proof.sampled });
});
