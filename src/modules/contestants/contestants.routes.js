import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../../lib/errors.js';
import { normalizePhone } from '../auth/otp.service.js';
import { readToken, signStaffToken } from '../auth/tokens.js';
import { Staff } from '../staff/staff.model.js';
import { loginStaff, toPublicStaff } from '../staff/staff.service.js';
import { COMPANIONS, Contestant } from './contestant.model.js';
import {
  confirmConsent,
  resendConsentLink,
  loginWithPassword,
  registerContestant,
  requestPasswordResetByEmail,
  resetPassword,
  resetPasswordByEmailToken,
  toOwnProfile,
} from './contestants.service.js';

const text = (max) => z.string().trim().min(1, 'Không được để trống.').max(max);

export const PASSWORD_RULES = { min: 8, max: 72 };
const password = z
  .string()
  .min(PASSWORD_RULES.min, `Mật khẩu cần ít nhất ${PASSWORD_RULES.min} ký tự.`)
  .max(PASSWORD_RULES.max, `Mật khẩu dài tối đa ${PASSWORD_RULES.max} ký tự.`);

const registerBody = z
  .object({
    fullName: text(80),
    password,
    nickname: z.string().trim().max(30).optional(),
    birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày sinh dạng YYYY-MM-DD.').transform((v, ctx) => {
      const d = new Date(`${v}T00:00:00Z`);
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) {
        ctx.addIssue({ code: 'custom', message: 'Ngày sinh không tồn tại.' });
        return z.NEVER;
      }
      return d;
    }),
    email: z.email('Email chưa đúng định dạng.').max(120).transform((v) => v.toLowerCase()),
    province: text(60),
    schoolId: z.string().trim().max(40).optional(),
    customSchoolName: z.string().trim().min(5, 'Tên trường cần ít nhất 5 ký tự.').max(120).optional(),
    grade: z.union([z.literal(10), z.literal(11), z.literal(12)], { message: 'Khối là 10, 11 hoặc 12.' }),
    className: text(20),
    companion: z.enum(COMPANIONS, { message: 'Bạn chọn một trong bốn bạn đồng hành.' }),
    acceptedTerms: z.literal(true, { message: 'Bạn cần đồng ý với Thể lệ cuộc thi.' }),
    guardianName: z.string().trim().max(80).optional(),
    guardianEmail: z
      .union([z.literal(''), z.email('Email của phụ huynh chưa đúng định dạng.').max(120)])
      .optional()
      .transform((v) => (v ? v.toLowerCase() : undefined)),
    guardianPhone: z
      .string()
      .optional()
      .transform((v, ctx) => {
        if (!v) return undefined;
        const p = normalizePhone(v);
        if (!p) {
          ctx.addIssue({ code: 'custom', message: 'Số điện thoại phụ huynh chưa đúng.' });
          return z.NEVER;
        }
        return p;
      }),
  })
  .refine((b) => Boolean(b.schoolId) !== Boolean(b.customSchoolName), {
    path: ['schoolId'],
    message: 'Bạn chọn trường trong danh mục hoặc tự nhập tên trường, không gửi cả hai.',
  });

const patchBody = z
  .object({
    nickname: z.string().trim().max(30),
    className: text(20),
    companion: z.enum(COMPANIONS),
  })
  .partial()
  .strict();

/** Chỉ nhận phiên mới nhất: đăng nhập ở máy khác làm phiên cũ hết hiệu lực. */
export async function requireSession(req, _res, next) {
  const payload = readToken(req, 'session');
  const contestant = await Contestant.findById(payload.sub);
  if (!contestant) throw new HttpError(401, 'UNAUTHENTICATED', 'Phiên đã hết hạn. Bạn xác thực lại số Zalo.');
  if (contestant.sessionId !== payload.sid) {
    throw new HttpError(401, 'SESSION_REPLACED', 'Tài khoản vừa đăng nhập ở một máy khác nên phiên này đã đóng.');
  }
  req.contestant = contestant;
  next();
}

export const contestantsRouter = Router();

contestantsRouter.post('/contestants', async (req, res) => {
  const { phone } = readToken(req, 'phone');
  const { contestant, sessionToken, consentChannels } = await registerContestant(phone, registerBody.parse(req.body));
  res.status(201).json({ contestant: toOwnProfile(contestant), sessionToken, consentChannels });
});

/**
 * Một cửa đăng nhập cho mọi người: tài khoản là số Zalo hoặc email, kèm mật khẩu.
 * Vai do tài khoản quyết định: email của Ban Tổ chức trả phiên quản trị, còn lại trả phiên thí sinh.
 */
contestantsRouter.post('/auth/login', async (req, res) => {
  const body = z
    .object({ account: z.string().trim().min(1, 'Bạn chưa nhập tài khoản.').max(200), password: z.string().min(1, 'Bạn chưa nhập mật khẩu.').max(200) })
    .parse(req.body);
  if (body.account.includes('@')) {
    const email = body.account.toLowerCase();
    if (await Staff.exists({ email })) {
      const staff = await loginStaff(email, body.password);
      return res.json({ role: 'admin', staff: toPublicStaff(staff), staffToken: signStaffToken({ staffId: staff.id, role: staff.role }) });
    }
    const { contestant, sessionToken } = await loginWithPassword({ email }, body.password);
    return res.json({ role: 'contestant', contestant: toOwnProfile(contestant), sessionToken });
  }
  // Số sai định dạng cũng đi qua bước so mật khẩu để phản hồi giống hệt trường hợp số chưa đăng ký.
  const { contestant, sessionToken } = await loginWithPassword({ phone: normalizePhone(body.account) ?? '' }, body.password);
  res.json({ role: 'contestant', contestant: toOwnProfile(contestant), sessionToken });
});

contestantsRouter.post('/auth/password/reset', async (req, res) => {
  const { phone } = readToken(req, 'phone');
  const body = z.object({ password }).parse(req.body);
  const { contestant, sessionToken } = await resetPassword(phone, body.password);
  res.json({ contestant: toOwnProfile(contestant), sessionToken });
});

contestantsRouter.post('/auth/password/forgot', async (req, res) => {
  const { email } = z.object({ email: z.string().trim().toLowerCase().email('Email chưa đúng dạng.').max(200) }).parse(req.body);
  await requestPasswordResetByEmail(email);
  // Trả lời giống nhau dù email có hồ sơ hay không.
  res.status(202).json({ ok: true });
});

contestantsRouter.post('/auth/password/reset-by-email', async (req, res) => {
  const body = z.object({ token: z.string().min(20).max(2000), password }).parse(req.body);
  const { contestant, sessionToken } = await resetPasswordByEmailToken(body.token, body.password);
  res.json({ contestant: toOwnProfile(contestant), sessionToken });
});

contestantsRouter.get('/me', requireSession, (req, res) => {
  res.json({ contestant: toOwnProfile(req.contestant) });
});

contestantsRouter.patch('/me', requireSession, async (req, res) => {
  Object.assign(req.contestant, patchBody.parse(req.body));
  await req.contestant.save();
  res.json({ contestant: toOwnProfile(req.contestant) });
});

/** Thí sinh dưới 16 tuổi xin gửi lại đường dẫn đồng ý cho phụ huynh. `channels` rỗng nghĩa là chưa kênh nào gửi được. */
contestantsRouter.post('/me/consent/resend', requireSession, async (req, res) => {
  res.json({ channels: await resendConsentLink(req.contestant) });
});

contestantsRouter.post('/consent/confirm', async (req, res) => {
  const { token } = z.object({ token: z.string().min(10).max(200) }).parse(req.body);
  const contestant = await confirmConsent(token);
  res.json({ contestant: { fullName: contestant.fullName, consentStatus: contestant.consent.status } });
});
