import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { config } from '../../config.js';
import { HttpError } from '../../lib/errors.js';
import { MIN_REASON } from '../admin/admin.routes.js';
import { writeAudit } from '../admin/audit.model.js';
import { Contestant } from '../contestants/contestant.model.js';
import { OutreachProof } from '../outreach/outreach.model.js';
import { Submission } from '../progress/progress.model.js';
import { recalculateProblem } from '../progress/progress.service.js';
import { Appeal } from '../publication/publication.model.js';
import { requireRole, requireStaff } from '../staff/staff.routes.js';
import { createBackup, listBackups } from './backup.service.js';

const reason = z.string().trim().min(MIN_REASON, `Bạn ghi lý do, ít nhất ${MIN_REASON} ký tự.`).max(500);
const sysAdmin = [requireStaff, requireRole()];
const DB_STATE = ['disconnected', 'connected', 'connecting', 'disconnecting'];

export const opsRouter = Router();

/** Sức khỏe hệ thống và độ dài các hàng đợi, cho Tổ Kỹ thuật theo dõi trong đêm thi. */
opsRouter.get('/admin/system/health', sysAdmin, async (_req, res) => {
  const now = Date.now();
  const started = performance.now();
  await mongoose.connection.db.admin().ping();
  const pingMs = Math.round(performance.now() - started);
  const since = (minutes) => ({ submittedAt: { $gte: new Date(now - minutes * 60000) } });
  const [last1, last5, last60, pendingProofs, secondChecks, openAppeals, pendingConsents, backups] = await Promise.all([
    Submission.countDocuments(since(1)),
    Submission.countDocuments(since(5)),
    Submission.countDocuments(since(60)),
    OutreachProof.countDocuments({ status: 'PENDING' }),
    OutreachProof.countDocuments({ status: 'APPROVED', sampled: true, secondCheckedBy: '' }),
    Appeal.countDocuments({ status: 'OPEN' }),
    Contestant.countDocuments({ 'consent.status': 'pending' }),
    listBackups(),
  ]);
  res.json({
    checkedAt: new Date(now).toISOString(),
    database: { state: DB_STATE[mongoose.connection.readyState] ?? 'unknown', pingMs },
    server: { uptimeSeconds: Math.round(process.uptime()), memoryMb: Math.round(process.memoryUsage().rss / 1048576) },
    // Chưa nối máy chấm nên không có hàng đợi chấm; số bài nộp theo thời gian cho biết tải hiện tại.
    submissions: { lastMinute: last1, last5Minutes: last5, lastHour: last60, judge: 'browser' },
    queues: { pendingProofs, secondChecks, openAppeals, pendingConsents },
    senders: { otp: config.otpSender, email: config.emailSender },
    backups,
  });
});

opsRouter.post('/admin/system/backup', sysAdmin, async (req, res) => {
  const body = z.object({ reason }).parse(req.body);
  const backup = await createBackup('thu-cong');
  await writeAudit(req, { action: 'BACKUP_DATA', targetType: 'backup', targetId: backup.file, reason: body.reason, after: backup });
  res.status(201).json({ backup });
});

/** Tính lại điểm một bài thi từ nhật ký bài nộp (sau khi đổi lịch vòng hoặc sửa điểm bài). */
opsRouter.post('/admin/problems/:problemId/rejudge', sysAdmin, async (req, res) => {
  const problemId = z.string().regex(/^[a-z0-9-]{3,60}$/).parse(req.params.problemId);
  const body = z.object({ reason }).parse(req.body);
  const result = await recalculateProblem(problemId);
  if (!result) throw new HttpError(404, 'PROBLEM_NOT_FOUND', 'Không có bài thi này.');
  await writeAudit(req, { action: 'REJUDGE', targetType: 'problem', targetId: problemId, reason: body.reason, after: result });
  res.json(result);
});
