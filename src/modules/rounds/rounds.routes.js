import { Router } from 'express';
import { listRounds } from './rounds.service.js';

export const roundsRouter = Router();

/** Lịch và trạng thái ba đêm thi, kèm giờ máy chủ để trình duyệt đếm ngược cho đúng. */
roundsRouter.get('/rounds', async (_req, res) => {
  const now = new Date();
  res.json({ serverTime: now.toISOString(), rounds: await listRounds(now) });
});
