import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../../lib/errors.js';
import { readToken, signStaffToken } from '../auth/tokens.js';
import { Staff, normalizeRole } from './staff.model.js';
import { loginStaff, toPublicStaff } from './staff.service.js';

const loginBody = z.object({
  email: z.string().trim().email('Email chưa đúng định dạng.').max(200),
  password: z.string().min(1, 'Bạn chưa nhập mật khẩu.').max(200),
});

/** Chỉ cho tài khoản Ban Tổ chức còn tồn tại đi tiếp; gắn tài khoản vào req.staff. */
export async function requireStaff(req, _res, next) {
  const payload = readToken(req, 'staff');
  const staff = await Staff.findById(payload.sub);
  if (!staff) throw new HttpError(401, 'UNAUTHENTICATED', 'Phiên đã hết hạn. Bạn đăng nhập lại.');
  req.staff = staff;
  req.staffRole = normalizeRole(staff.role);
  next();
}

/** Chỉ cho các vai được nêu; Quản trị Hệ thống (sys_admin) luôn được qua. Đặt sau requireStaff. */
export const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (req.staffRole !== 'sys_admin' && !roles.includes(req.staffRole)) {
      throw new HttpError(403, 'FORBIDDEN', 'Vai của bạn không có quyền làm việc này.');
    }
    next();
  };

export const staffRouter = Router();

staffRouter.post('/auth/staff/login', async (req, res) => {
  const body = loginBody.parse(req.body);
  const staff = await loginStaff(body.email, body.password);
  res.json({ staff: toPublicStaff(staff), staffToken: signStaffToken({ staffId: staff.id, role: normalizeRole(staff.role) }) });
});

staffRouter.get('/staff/me', requireStaff, (req, res) => {
  res.json({ staff: toPublicStaff(req.staff) });
});
