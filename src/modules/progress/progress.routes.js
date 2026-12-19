import { Router } from 'express';
import { z } from 'zod';
import { requireSession } from '../contestants/contestants.routes.js';
import { LANGUAGES, MODES, VERDICTS } from './progress.model.js';
import {
  SUBMIT_RULES,
  getSubmission,
  history,
  leaderboardEntries,
  progressOf,
  saveDraft,
  solveCipher,
  submit, answerCareerQuiz } from './progress.service.js';

const problemId = z.string().trim().min(1).max(60);
const mode = z.enum(MODES);
const source = z.string().max(SUBMIT_RULES.draftMaxChars);

const submitBody = z.object({
  problemId,
  mode,
  language: z.enum(LANGUAGES),
  verdict: z.enum(VERDICTS),
  sourceCode: source.optional(),
  blocklyJson: source.optional(),
  accuracyPercent: z.number().min(0).max(100).optional(),
});

const draftBody = z.object({ kind: z.enum(['code', 'blockly']), content: source });
const draftKey = z.string().regex(/^[A-Za-z0-9_:.-]{1,80}$/, 'Khóa bản nháp không hợp lệ.');

export const progressRouter = Router();

progressRouter.get('/me/progress', requireSession, async (req, res) => {
  res.json(await progressOf(req.contestant));
});

progressRouter.post('/me/ciphers', requireSession, async (req, res) => {
  const { roundNo } = z.object({ roundNo: z.union([z.literal(1), z.literal(2), z.literal(3)]) }).parse(req.body);
  await solveCipher(req.contestant, roundNo);
  res.status(204).end();
});

progressRouter.post('/me/career-quiz', requireSession, async (req, res) => {
  const { answers } = z.object({ answers: z.array(z.number().int().min(0).max(3)).length(5) }).parse(req.body);
  res.json(await answerCareerQuiz(req.contestant, answers));
});

progressRouter.put('/drafts/:key', requireSession, async (req, res) => {
  const body = draftBody.parse(req.body);
  res.json(await saveDraft(req.contestant, body.kind, draftKey.parse(req.params.key), body.content));
});

progressRouter.post('/submissions', requireSession, async (req, res) => {
  res.status(201).json(await submit(req.contestant, submitBody.parse(req.body)));
});

progressRouter.get('/submissions', requireSession, async (req, res) => {
  const q = z.object({ problemId, mode }).parse(req.query);
  res.json({ submissions: await history(req.contestant, q.problemId, q.mode) });
});

progressRouter.get('/submissions/:id', requireSession, async (req, res) => {
  res.json(await getSubmission(req.contestant, req.params.id));
});

/** Công khai: không cần đăng nhập, không có thông tin cá nhân. */
progressRouter.get('/leaderboards/entries', async (_req, res) => {
  res.json({ entries: await leaderboardEntries() });
});
