import mongoose from 'mongoose';

/**
 * Bốn vai nội bộ theo ma trận phân quyền của tài liệu bàn giao 02:
 * judge (Giám khảo), coordinator (Điều phối ĐH/TS), problem_admin (Quản trị Đề CM), sys_admin (Quản trị Hệ thống KT).
 * 'admin' là giá trị cũ, được coi như sys_admin.
 */
export const STAFF_ROLES = ['judge', 'coordinator', 'problem_admin', 'sys_admin'];
export const normalizeRole = (role) => (role === 'admin' ? 'sys_admin' : role);

/** Tài khoản Ban Tổ chức: đăng nhập bằng email và mật khẩu, tách hẳn khỏi hồ sơ thí sinh. */
const staffSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: [...STAFF_ROLES, 'admin'], default: 'sys_admin' },
    passwordHash: { type: String, required: true },
    passwordSalt: { type: String, required: true },
    failedLogins: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const Staff = mongoose.model('Staff', staffSchema);
