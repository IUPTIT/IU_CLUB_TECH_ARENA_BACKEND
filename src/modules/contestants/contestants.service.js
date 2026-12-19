import { AuditLog } from '../admin/audit.model.js';
import { listRounds } from '../rounds/rounds.service.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { HttpError } from '../../lib/errors.js';
import { sendGuardianConsent, sendNotice } from '../auth/otp.sender.js';
import { hashPassword, noteFailedLogin, verifyPassword } from '../../lib/password.js';
import { config } from '../../config.js';
import { readResetToken, signResetToken, signSessionToken } from '../auth/tokens.js';
import { School } from '../schools/school.model.js';
import { Contestant, Counter } from './contestant.model.js';

const HOUR = 60 * 60 * 1000;
export const CONSENT_RULES = { purgeAfterHours: 168, remindAfterHours: 144, resendGapMinutes: 10 };

const VN_OFFSET_MS = 7 * HOUR;

/** Tuổi tròn tính theo ngày ở Việt Nam. */
export function ageOn(birthDate, now) {
  const today = new Date(now.getTime() + VN_OFFSET_MS);
  let age = today.getUTCFullYear() - birthDate.getUTCFullYear();
  const beforeBirthday =
    today.getUTCMonth() < birthDate.getUTCMonth() ||
    (today.getUTCMonth() === birthDate.getUTCMonth() && today.getUTCDate() < birthDate.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age;
}

const hashToken = (token) => createHash('sha256').update(token).digest('hex');

async function nextCode() {
  const counter = await Counter.findByIdAndUpdate(
    'contestant',
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  );
  return `RTA-2027-${String(counter.seq).padStart(4, '0')}`;
}

/** Hồ sơ trả cho chính chủ. Không dùng hàm này cho dữ liệu công khai. */
export function toOwnProfile(c) {
  return {
    code: c.code,
    role: c.role,
    fullName: c.fullName,
    nickname: c.nickname,
    birthDate: c.birthDate.toISOString().slice(0, 10),
    email: c.email,
    phone: c.phone,
    province: c.province,
    school: { id: c.school.code, name: c.school.name, status: c.school.status },
    grade: c.grade,
    className: c.className,
    companion: c.companion,
    guardian:
      c.consent.status === 'not_required' ? null : { name: c.guardian.name, phone: c.guardian.phone, email: c.guardian.email || null },
    consentStatus: c.consent.status,
    consentDeadline: ['pending', 'rejected'].includes(c.consent.status) ? c.consent.purgeAt : null,
    consentRejectionReason: c.consent.status === 'rejected' ? c.consent.rejectionReason : null,
    representativeRequired: c.representativeRequired,
    canCompete: ['not_required', 'confirmed'].includes(c.consent.status),
  };
}

/**
 * Mở phiên mới, phiên cũ hết hiệu lực. Nếu đang trong giờ thi mà tài khoản còn phiên ở máy khác
 * thì ghi một dòng SESSION_KICK vào nhật ký để Ban Tổ chức đối chiếu khi cần.
 */
async function openSession(contestant, now = new Date()) {
  const hadSession = Boolean(contestant.sessionId);
  contestant.sessionId = randomUUID();
  await contestant.save();
  if (hadSession) {
    const live = (await listRounds(now)).find((r) => r.status === 'OPEN' || r.status === 'LOCKED');
    if (live) {
      await AuditLog.create({
        actorEmail: 'he-thong',
        actorRole: 'system',
        action: 'SESSION_KICK',
        targetType: 'contestant',
        targetId: contestant.code,
        reason: `Đăng nhập ở máy khác trong giờ thi Vòng ${live.roundNo}; phiên cũ bị đóng.`,
      });
    }
  }
  return signSessionToken({ contestantId: contestant._id, sessionId: contestant.sessionId, role: contestant.role });
}

export async function registerContestant(phone, input, now = new Date()) {
  const age = ageOn(input.birthDate, now);
  if (age < 10 || age > 25) {
    throw new HttpError(400, 'BIRTHDATE_INVALID', 'Ngày sinh chưa đúng. Cuộc thi dành cho học sinh lớp 10–12.');
  }
  const needsConsent = age < 16;
  if (needsConsent && !(input.guardianName && input.guardianPhone)) {
    throw new HttpError(400, 'GUARDIAN_REQUIRED', 'Bạn dưới 16 tuổi nên cần họ tên và số điện thoại của phụ huynh.');
  }
  if (needsConsent && input.guardianEmail && input.guardianEmail === input.email) {
    throw new HttpError(400, 'GUARDIAN_EMAIL_SAME', 'Email của phụ huynh phải khác email của bạn.');
  }
  if (needsConsent && input.guardianPhone === phone) {
    throw new HttpError(400, 'GUARDIAN_PHONE_SAME', 'Số của phụ huynh phải khác số Zalo của bạn.');
  }

  let school;
  if (input.schoolId) {
    const found = await School.findOne({ code: input.schoolId }).lean();
    if (!found) throw new HttpError(400, 'SCHOOL_UNKNOWN', 'Không tìm thấy trường này trong danh mục.');
    school = { code: found.code, name: found.name, status: 'listed' };
  } else {
    school = { code: null, name: input.customSchoolName, status: 'pending' };
  }

  if (await Contestant.exists({ phone })) {
    throw new HttpError(409, 'PHONE_TAKEN', 'Số Zalo này đã đăng ký. Bạn đăng nhập bằng số này.');
  }
  if (await Contestant.exists({ email: input.email })) {
    throw new HttpError(409, 'EMAIL_TAKEN', 'Email này đã được dùng cho một hồ sơ khác.');
  }

  const consentToken = needsConsent ? randomBytes(24).toString('base64url') : null;
  let contestant;
  try {
    contestant = await Contestant.create({
      code: await nextCode(),
      fullName: input.fullName,
      nickname: input.nickname ?? '',
      birthDate: input.birthDate,
      email: input.email,
      phone,
      province: input.province,
      school,
      grade: input.grade,
      className: input.className,
      companion: input.companion,
      acceptedTermsAt: now,
      guardian: needsConsent ? { name: input.guardianName, phone: input.guardianPhone, email: input.guardianEmail ?? '' } : {},
      consent: needsConsent
        ? {
            status: 'pending',
            tokenHash: hashToken(consentToken),
            linkSentAt: now,
            purgeAt: new Date(now.getTime() + CONSENT_RULES.purgeAfterHours * HOUR),
            reminderAt: new Date(now.getTime() + CONSENT_RULES.remindAfterHours * HOUR),
          }
        : { status: 'not_required' },
      representativeRequired: age >= 16 && age < 18,
      ...(await hashPassword(input.password)),
    });
  } catch (err) {
    // Hai yêu cầu đăng ký cùng lúc: chỉ mục duy nhất của MongoDB chặn bản thứ hai.
    if (err?.code === 11000) {
      const field = Object.keys(err.keyPattern ?? {})[0];
      if (field === 'email') throw new HttpError(409, 'EMAIL_TAKEN', 'Email này đã được dùng cho một hồ sơ khác.');
      throw new HttpError(409, 'PHONE_TAKEN', 'Số Zalo này đã đăng ký. Bạn đăng nhập bằng số này.');
    }
    throw err;
  }

  const consentChannels = needsConsent ? await sendConsentLink(contestant, consentToken) : [];
  return { contestant, sessionToken: await openSession(contestant), consentChannels };
}

const sendConsentLink = (contestant, token) =>
  sendGuardianConsent({
    phone: contestant.guardian.phone,
    email: contestant.guardian.email,
    contestant: contestant.fullName,
    token,
    link: `${config.frontendUrl}/xac-nhan-phu-huynh?token=${token}`,
  });

/** Thí sinh xin gửi lại đường dẫn cho phụ huynh. Đường dẫn cũ hết hiệu lực; hạn 7 ngày không đổi. */
export async function resendConsentLink(contestant, now = new Date()) {
  if (contestant.consent.status !== 'pending') {
    throw new HttpError(409, 'CONSENT_NOT_PENDING', 'Hồ sơ của bạn không có phiếu đồng ý đang chờ phụ huynh xác nhận.');
  }
  const last = contestant.consent.linkSentAt;
  const wait = last ? CONSENT_RULES.resendGapMinutes * 60 - (now - last) / 1000 : 0;
  if (wait > 0) {
    const retryIn = Math.ceil(wait);
    throw new HttpError(429, 'RATE_LIMITED', `Đường dẫn vừa được gửi. Bạn chờ ${Math.ceil(retryIn / 60)} phút nữa rồi gửi lại.`, { retryIn });
  }
  const token = randomBytes(24).toString('base64url');
  contestant.consent.tokenHash = hashToken(token);
  contestant.consent.linkSentAt = now;
  await contestant.save();
  return sendConsentLink(contestant, token);
}

/** Tìm theo { phone } hoặc { email }. Sai tài khoản và sai mật khẩu trả cùng một câu, để không lộ tài khoản nào đã đăng ký. */
export async function loginWithPassword(who, password, now = new Date()) {
  const contestant = await Contestant.findOne(who);
  if (contestant?.lockedUntil && contestant.lockedUntil > now) {
    const retryIn = Math.ceil((contestant.lockedUntil - now) / 1000);
    throw new HttpError(429, 'LOGIN_LOCKED', 'Nhập sai quá nhiều lần. Bạn thử lại sau ít phút hoặc đặt lại mật khẩu.', { retryIn });
  }
  if (!(await verifyPassword(password, contestant))) {
    if (contestant) {
      noteFailedLogin(contestant, now);
      await contestant.save();
    }
    throw new HttpError(401, 'BAD_CREDENTIALS', 'Tài khoản hoặc mật khẩu chưa đúng.');
  }
  contestant.failedLogins = 0;
  contestant.lockedUntil = null;
  return { contestant, sessionToken: await openSession(contestant) };
}

/** Quên mật khẩu: số Zalo vừa xác thực bằng mã OTP được đặt mật khẩu mới và vào luôn. */
export async function resetPassword(phone, password) {
  const contestant = await Contestant.findOne({ phone });
  if (!contestant) throw new HttpError(404, 'NOT_REGISTERED', 'Số này chưa có hồ sơ. Bạn đăng ký trước.');
  Object.assign(contestant, await hashPassword(password), { failedLogins: 0, lockedUntil: null });
  return { contestant, sessionToken: await openSession(contestant) };
}

export const RESET_RULES = { resendSeconds: 60 };
const passwordMark = (c) => createHash('sha256').update(String(c.passwordHash ?? '')).digest('hex').slice(0, 16);

/**
 * Quên mật khẩu qua email: gửi đường dẫn đặt lại tới email đã đăng ký.
 * Không báo email có tồn tại hay không, và không gửi dồn dập hơn một thư mỗi phút.
 */
export async function requestPasswordResetByEmail(email, now = new Date()) {
  const contestant = await Contestant.findOne({ email: email.toLowerCase() });
  if (!contestant) return;
  if (contestant.resetMailSentAt && now - contestant.resetMailSentAt < RESET_RULES.resendSeconds * 1000) return;
  contestant.resetMailSentAt = now;
  await contestant.save();
  const token = signResetToken(contestant._id, passwordMark(contestant));
  await sendNotice({ kind: 'password_reset', to: contestant.email, link: `${config.frontendUrl}/dat-lai-mat-khau?token=${token}` });
}

export async function resetPasswordByEmailToken(token, password) {
  const payload = readResetToken(token);
  const contestant = await Contestant.findById(payload.sub).catch(() => null);
  if (!contestant || payload.pwm !== passwordMark(contestant)) {
    throw new HttpError(400, 'RESET_LINK_INVALID', 'Đường dẫn đặt lại mật khẩu đã được dùng hoặc không còn hiệu lực. Bạn yêu cầu gửi lại.');
  }
  Object.assign(contestant, await hashPassword(password), { failedLogins: 0, lockedUntil: null });
  return { contestant, sessionToken: await openSession(contestant) };
}

export async function confirmConsent(token, now = new Date()) {
  const contestant = await Contestant.findOne({ 'consent.tokenHash': hashToken(token), 'consent.status': 'pending' });
  if (!contestant) {
    throw new HttpError(404, 'CONSENT_NOT_FOUND', 'Đường dẫn xác nhận không còn hiệu lực.');
  }
  contestant.consent.status = 'confirmed';
  contestant.consent.confirmedAt = now;
  contestant.consent.tokenHash = null;
  contestant.consent.purgeAt = null;
  await contestant.save();
  return contestant;
}

/** Chạy định kỳ: nhắc ở ngày thứ 6, xóa hồ sơ chờ đồng ý quá 7 ngày. */
export async function runConsentJobs(now = new Date()) {
  const purged = await Contestant.deleteMany({
    'consent.status': { $in: ['pending', 'rejected'] },
    'consent.purgeAt': { $lte: now },
  });

  const due = await Contestant.find({
    'consent.status': 'pending',
    'consent.reminderAt': { $lte: now },
    'consent.reminderSentAt': null,
  });
  for (const c of due) {
    await sendNotice({ kind: 'consent_reminder', email: c.email, contestant: c.fullName, deadline: c.consent.purgeAt });
    c.consent.reminderSentAt = now;
    await c.save();
  }
  return { purged: purged.deletedCount, reminded: due.length };
}
