import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from '../../lib/errors.js';
import { Staff } from './staff.model.js';

const scryptAsync = promisify(scrypt);

export const STAFF_RULES = { minPasswordLength: 10, maxFailedLogins: 5, lockMinutes: 15 };

async function hashPassword(password, salt) {
  const key = await scryptAsync(password, salt, 64);
  return key.toString('hex');
}

export const toPublicStaff = (staff) => ({ email: staff.email, name: staff.name, role: staff.role });

/** Tạo tài khoản mới, hoặc đặt lại mật khẩu nếu email đã có. */
export async function upsertStaff({ email, name, password }) {
  if (typeof password !== 'string' || password.length < STAFF_RULES.minPasswordLength) {
    throw new HttpError(400, 'PASSWORD_TOO_SHORT', `Mật khẩu cần ít nhất ${STAFF_RULES.minPasswordLength} ký tự.`);
  }
  const passwordSalt = randomBytes(16).toString('hex');
  const passwordHash = await hashPassword(password, passwordSalt);
  return Staff.findOneAndUpdate(
    { email: email.trim().toLowerCase() },
    { $set: { name, passwordHash, passwordSalt, failedLogins: 0, lockedUntil: null }, $setOnInsert: { role: 'admin' } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );
}

const badCredentials = () => new HttpError(401, 'BAD_CREDENTIALS', 'Email hoặc mật khẩu chưa đúng.');

/** Sai email và sai mật khẩu trả cùng một câu, để không lộ email nào có tài khoản. */
export async function loginStaff(email, password, now = new Date()) {
  const staff = await Staff.findOne({ email: email.trim().toLowerCase() });
  if (!staff) {
    // Vẫn băm một lần để thời gian phản hồi không khác trường hợp có tài khoản.
    await hashPassword(password, 'no-such-account');
    throw badCredentials();
  }
  if (staff.lockedUntil && staff.lockedUntil > now) {
    const retryIn = Math.ceil((staff.lockedUntil - now) / 1000);
    throw new HttpError(429, 'STAFF_LOCKED', 'Nhập sai quá nhiều lần. Bạn thử lại sau ít phút.', { retryIn });
  }
  const got = Buffer.from(await hashPassword(password, staff.passwordSalt), 'hex');
  const want = Buffer.from(staff.passwordHash, 'hex');
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    staff.failedLogins += 1;
    if (staff.failedLogins >= STAFF_RULES.maxFailedLogins) {
      staff.lockedUntil = new Date(now.getTime() + STAFF_RULES.lockMinutes * 60 * 1000);
      staff.failedLogins = 0;
    }
    await staff.save();
    throw badCredentials();
  }
  staff.failedLogins = 0;
  staff.lockedUntil = null;
  staff.lastLoginAt = now;
  await staff.save();
  return staff;
}
