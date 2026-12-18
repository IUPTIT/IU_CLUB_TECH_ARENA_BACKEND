import { Router } from 'express';
import { z } from 'zod';
import { PROVINCES, findSchools } from './schools.service.js';

const query = z.object({
  province: z.string().trim().max(60).optional(),
  q: z.string().trim().max(80).optional(),
});

export const schoolsRouter = Router();

schoolsRouter.get('/provinces', (_req, res) => {
  res.json({ provinces: PROVINCES });
});

schoolsRouter.get('/schools', async (req, res) => {
  res.json({ schools: await findSchools(query.parse(req.query)) });
});
