import mongoose from 'mongoose';

/** Tài khoản Ban Tổ chức: đăng nhập bằng email và mật khẩu, tách hẳn khỏi hồ sơ thí sinh. */
const staffSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: ['admin'], default: 'admin' },
    passwordHash: { type: String, required: true },
    passwordSalt: { type: String, required: true },
    failedLogins: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const Staff = mongoose.model('Staff', staffSchema);
