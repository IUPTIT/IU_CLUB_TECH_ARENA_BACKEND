import { HttpError } from '../../lib/errors.js';
import { LOGIN_RULES, hashPassword, noteFailedLogin, verifyPassword } from '../../lib/password.js';
import { STAFF_ROLES, Staff, normalizeRole } from './staff.model.js';

// Tối đa 4 tài khoản Quản trị Đề được xem đề trước giờ thi (tài liệu bàn giao 02, FN-37).
export const STAFF_RULES = { minPasswordLength: 10, maxProblemAdmins: 4, ...LOGIN_RULES };

export const toPublicStaff = (staff) => ({ email: staff.email, name: staff.name, role: normalizeRole(staff.role) });

/** Tạo tài khoản mới, hoặc đặt lại mật khẩu nếu email đã có. */
export async function upsertStaff({ email, name, password, role, minLength = STAFF_RULES.minPasswordLength }) {
  if (role !== undefined && !STAFF_ROLES.includes(role)) {
    throw new HttpError(400, 'BAD_ROLE', `Vai phải là một trong: ${STAFF_ROLES.join(', ')}.`);
  }
  if (typeof password !== 'string' || password.length < minLength) {
    throw new HttpError(400, 'PASSWORD_TOO_SHORT', `Mật khẩu cần ít nhất ${minLength} ký tự.`);
  }
  const key = email.trim().toLowerCase();
  if (role === 'problem_admin') {
    const others = await Staff.countDocuments({ role: 'problem_admin', email: { $ne: key } });
    if (others >= STAFF_RULES.maxProblemAdmins) {
      throw new HttpError(
        409,
        'TOO_MANY_PROBLEM_ADMINS',
        `Chỉ được có tối đa ${STAFF_RULES.maxProblemAdmins} tài khoản Quản trị Đề.`,
      );
    }
  }
  return Staff.findOneAndUpdate(
    { email: key },
    {
      $set: { name, ...(await hashPassword(password)), failedLogins: 0, lockedUntil: null, ...(role ? { role } : {}) },
      ...(role ? {} : { $setOnInsert: { role: 'sys_admin' } }),
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );
}

const badCredentials = () => new HttpError(401, 'BAD_CREDENTIALS', 'Tài khoản hoặc mật khẩu chưa đúng.');

/** Sai email và sai mật khẩu trả cùng một câu, để không lộ email nào có tài khoản. */
export async function loginStaff(email, password, now = new Date()) {
  const staff = await Staff.findOne({ email: email.trim().toLowerCase() });
  if (staff?.lockedUntil && staff.lockedUntil > now) {
    const retryIn = Math.ceil((staff.lockedUntil - now) / 1000);
    throw new HttpError(429, 'STAFF_LOCKED', 'Nhập sai quá nhiều lần. Bạn thử lại sau ít phút.', { retryIn });
  }
  if (!(await verifyPassword(password, staff))) {
    if (staff) {
      noteFailedLogin(staff, now);
      await staff.save();
    }
    throw badCredentials();
  }
  staff.failedLogins = 0;
  staff.lockedUntil = null;
  staff.lastLoginAt = now;
  await staff.save();
  return staff;
}
