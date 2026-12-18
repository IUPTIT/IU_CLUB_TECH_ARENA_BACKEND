import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const digest = async (password, salt) => (await scryptAsync(password, salt, 64)).toString('hex');

/** Băm mật khẩu bằng scrypt với muối riêng cho từng tài khoản. Cơ sở dữ liệu chỉ lưu hai chuỗi này. */
export async function hashPassword(password) {
  const passwordSalt = randomBytes(16).toString('hex');
  return { passwordSalt, passwordHash: await digest(password, passwordSalt) };
}

/** So mật khẩu với bản băm. Thiếu bản băm vẫn băm một lần để thời gian phản hồi không lộ tài khoản nào tồn tại. */
export async function verifyPassword(password, account) {
  if (!account?.passwordHash || !account.passwordSalt) {
    await digest(password, 'no-such-account');
    return false;
  }
  const got = Buffer.from(await digest(password, account.passwordSalt), 'hex');
  const want = Buffer.from(account.passwordHash, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

export const LOGIN_RULES = { maxFailedLogins: 5, lockMinutes: 15 };

/** Ghi nhận một lần nhập sai; đủ số lần thì khóa tài khoản một lúc. Trả về true nếu vừa khóa. */
export function noteFailedLogin(account, now) {
  account.failedLogins += 1;
  if (account.failedLogins < LOGIN_RULES.maxFailedLogins) return false;
  account.lockedUntil = new Date(now.getTime() + LOGIN_RULES.lockMinutes * 60 * 1000);
  account.failedLogins = 0;
  return true;
}
