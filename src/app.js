import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { config } from './config.js';
import { errorHandler, notFound } from './lib/errors.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { contestantsRouter } from './modules/contestants/contestants.routes.js';
import { outreachRouter } from './modules/outreach/outreach.routes.js';
import { progressRouter } from './modules/progress/progress.routes.js';
import { certificatesRouter } from './modules/certificates/certificates.routes.js';
import { opsRouter } from './modules/ops/ops.routes.js';
import { publicationRouter } from './modules/publication/publication.routes.js';
import { roundsRouter } from './modules/rounds/rounds.routes.js';
import { schoolsRouter } from './modules/schools/schools.routes.js';
import { staffRouter } from './modules/staff/staff.routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy > 0) app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' });
  });

  app.use('/api', schoolsRouter);
  app.use('/api', authRouter);
  app.use('/api', contestantsRouter);
  app.use('/api', staffRouter);
  app.use('/api', roundsRouter);
  app.use('/api', adminRouter);
  app.use('/api', progressRouter);
  app.use('/api', outreachRouter);
  app.use('/api', publicationRouter);
  app.use('/api', certificatesRouter);
  app.use('/api', opsRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
