import { Router } from 'express';
import { z } from 'zod';
import { OTP_RULES, normalizePhone, requestOtp, verifyOtp } from './otp.service.js';
import { Contestant } from '../contestants/contestant.model.js';
import { signPhoneToken } from './tokens.js';

const phone = z
  .string()
  .transform((v, ctx) => {
    const normalized = normalizePhone(v);
    if (!normalized) {
      ctx.addIssue({ code: 'custom', message: 'Số điện thoại cần 10 chữ số, bắt đầu bằng 03, 05, 07, 08 hoặc 09.' });
      return z.NEVER;
    }
    return normalized;
  });

const requestBody = z.object({ phone });
const verifyBody = z.object({
  phone,
  code: z.string().regex(new RegExp(`^\\d{${OTP_RULES.digits}}$`), `Mã gồm ${OTP_RULES.digits} chữ số.`),
});

export const authRouter = Router();

authRouter.post('/auth/otp/request', async (req, res) => {
  const body = requestBody.parse(req.body);
  res.json(await requestOtp(body.phone));
});

authRouter.post('/auth/otp/verify', async (req, res) => {
  const body = verifyBody.parse(req.body);
  await verifyOtp(body.phone, body.code);
  // registered cho màn đăng ký biết số này đã có hồ sơ; chỉ người vừa chứng minh giữ số đó mới nhận được.
  const registered = Boolean(await Contestant.exists({ phone: body.phone }));
  res.json({ phoneToken: signPhoneToken(body.phone), registered });
});
