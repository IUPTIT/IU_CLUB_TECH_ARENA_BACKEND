import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { config } from '../../config.js';
import { HttpError } from '../../lib/errors.js';
import { Otp } from './otp.model.js';
import { sendOtp } from './otp.sender.js';

export const OTP_RULES = {
  digits: 6,
  ttlSeconds: 300,
  resendSeconds: 60,
  maxSendsPerDay: 3,
  maxWrongAttempts: 5,
};

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

export function vietnamDay(now) {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Đưa số về dạng 0xxxxxxxxx; trả null nếu không phải số di động Việt Nam. */
export function normalizePhone(raw) {
  const digits = String(raw ?? '').replace(/[\s.-]/g, '').replace(/^\+?84/, '0');
  return /^0[35789]\d{8}$/.test(digits) ? digits : null;
}

function hashCode(phone, code) {
  return createHmac('sha256', config.jwtSecret).update(`${phone}:${code}`).digest('hex');
}

export async function requestOtp(phone, now = new Date()) {
  const day = vietnamDay(now);
  const sentToday = await Otp.find({ phone, day }).sort({ sentAt: -1 }).lean();

  const last = sentToday[0];
  if (last) {
    const waited = (now - last.sentAt) / 1000;
    if (waited < OTP_RULES.resendSeconds) {
      const retryIn = Math.ceil(OTP_RULES.resendSeconds - waited);
      throw new HttpError(429, 'OTP_RESEND_WAIT', `Bạn chờ ${retryIn} giây nữa rồi gửi lại mã.`, { retryIn });
    }
  }
  if (sentToday.length >= OTP_RULES.maxSendsPerDay) {
    throw new HttpError(
      429,
      'OTP_DAILY_LIMIT',
      'Số này đã nhận đủ 3 mã hôm nay. Bạn nhắn Zalo OA của cuộc thi để được hỗ trợ xác thực.',
    );
  }

  const code = String(randomInt(0, 10 ** OTP_RULES.digits)).padStart(OTP_RULES.digits, '0');
  await Otp.create({
    phone,
    codeHash: hashCode(phone, code),
    day,
    sentAt: now,
    expiresAt: new Date(now.getTime() + OTP_RULES.ttlSeconds * 1000),
    purgeAt: new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000),
  });
  await sendOtp(phone, code);

  return {
    expiresIn: OTP_RULES.ttlSeconds,
    resendIn: OTP_RULES.resendSeconds,
    sendsLeftToday: OTP_RULES.maxSendsPerDay - sentToday.length - 1,
  };
}

/**
 * Cấp mã dùng một lần cho số không nhận được tin Zalo. Mã không gửi đi đâu: trả về cho Điều phối
 * để chuyển cho thí sinh qua Zalo OA. Hiệu lực 15 phút.
 */
export async function issueManualOtp(phone, now = new Date()) {
  const ttlSeconds = 15 * 60;
  const code = String(randomInt(0, 10 ** OTP_RULES.digits)).padStart(OTP_RULES.digits, '0');
  await Otp.create({
    phone,
    codeHash: hashCode(phone, code),
    day: vietnamDay(now),
    sentAt: now,
    expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    purgeAt: new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000),
  });
  return { code, expiresIn: ttlSeconds };
}

export async function verifyOtp(phone, code, now = new Date()) {
  const otp = await Otp.findOne({ phone, usedAt: null }).sort({ sentAt: -1 });
  if (!otp || otp.expiresAt <= now) {
    throw new HttpError(400, 'OTP_EXPIRED', 'Mã đã hết hạn hoặc chưa được gửi. Bạn bấm gửi lại mã.');
  }
  if (otp.wrongAttempts >= OTP_RULES.maxWrongAttempts) {
    throw new HttpError(429, 'OTP_LOCKED', 'Bạn nhập sai quá nhiều lần. Bạn bấm gửi lại để nhận mã mới.');
  }

  const given = Buffer.from(hashCode(phone, code));
  const expected = Buffer.from(otp.codeHash);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    otp.wrongAttempts += 1;
    await otp.save();
    const left = OTP_RULES.maxWrongAttempts - otp.wrongAttempts;
    throw new HttpError(400, 'OTP_WRONG', `Mã chưa đúng. Bạn còn ${left} lần thử.`, { attemptsLeft: left });
  }

  otp.usedAt = now;
  await otp.save();
}
