import jwt from 'jsonwebtoken';
import { config } from '../../config.js';
import { HttpError } from '../../lib/errors.js';

const ISSUER = 'ript-tech-arena';

/** Vé chứng minh số điện thoại vừa được xác thực; dùng để đăng ký hoặc đăng nhập trong 30 phút. */
export function signPhoneToken(phone) {
  return jwt.sign({ typ: 'phone', phone }, config.jwtSecret, { expiresIn: '30m', issuer: ISSUER });
}

/** Vé đặt lại mật khẩu gửi qua email: 30 phút, gắn với mật khẩu hiện tại nên dùng xong là hết hiệu lực. */
export function signResetToken(contestantId, passwordMark) {
  return jwt.sign({ typ: 'reset', pwm: passwordMark }, config.jwtSecret, { subject: String(contestantId), expiresIn: '30m', issuer: ISSUER });
}

export function readResetToken(token) {
  try {
    const payload = jwt.verify(token, config.jwtSecret, { issuer: ISSUER, algorithms: ['HS256'] });
    if (payload.typ !== 'reset') throw new Error('wrong type');
    return payload;
  } catch {
    throw new HttpError(400, 'RESET_LINK_INVALID', 'Đường dẫn đặt lại mật khẩu đã hết hạn hoặc không đúng. Bạn yêu cầu gửi lại.');
  }
}

export function signSessionToken({ contestantId, sessionId, role }) {
  return jwt.sign({ typ: 'session', sid: sessionId, role }, config.jwtSecret, {
    subject: String(contestantId),
    expiresIn: '7d',
    issuer: ISSUER,
  });
}

/** Phiên của Ban Tổ chức, ngắn hơn phiên thí sinh. */
export function signStaffToken({ staffId, role }) {
  return jwt.sign({ typ: 'staff', role }, config.jwtSecret, { subject: String(staffId), expiresIn: '12h', issuer: ISSUER });
}

export function readToken(req, expectedType) {
  const header = req.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new HttpError(401, 'UNAUTHENTICATED', 'Bạn cần xác thực số Zalo trước.');
  try {
    const payload = jwt.verify(token, config.jwtSecret, { issuer: ISSUER, algorithms: ['HS256'] });
    if (payload.typ !== expectedType) throw new Error('wrong type');
    return payload;
  } catch {
    throw new HttpError(401, 'UNAUTHENTICATED', 'Phiên đã hết hạn. Bạn xác thực lại số Zalo.');
  }
}
