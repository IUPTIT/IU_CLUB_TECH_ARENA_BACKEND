import { Router } from 'express';
import { z } from 'zod';
import { MIN_REASON } from '../admin/admin.routes.js';
import { writeAudit } from '../admin/audit.model.js';
import { requireSession } from '../contestants/contestants.routes.js';
import { requireRole, requireStaff } from '../staff/staff.routes.js';
import { certificateCount, issueCertificates, myCertificate, verifyCertificate } from './certificates.service.js';

export const certificatesRouter = Router();

certificatesRouter.get('/certificates/verify/:certId', async (req, res) => {
  res.json({ certificate: await verifyCertificate(req.params.certId) });
});

certificatesRouter.get('/me/certificate', requireSession, async (req, res) => {
  res.json({ certificate: await myCertificate(req.contestant) });
});

certificatesRouter.get('/admin/certificates', requireStaff, requireRole('coordinator'), async (_req, res) => {
  res.json({ total: await certificateCount() });
});

certificatesRouter.post('/admin/certificates/issue', requireStaff, requireRole(), async (req, res) => {
  const body = z
    .object({ reason: z.string().trim().min(MIN_REASON, `Bạn ghi lý do, ít nhất ${MIN_REASON} ký tự.`).max(500) })
    .parse(req.body);
  const result = await issueCertificates(req.staff.email);
  await writeAudit(req, {
    action: 'ISSUE_CERTIFICATES',
    targetType: 'certificate',
    targetId: 'SEASON',
    reason: body.reason,
    after: result,
  });
  res.json(result);
});
