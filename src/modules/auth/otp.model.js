import mongoose from 'mongoose';

const otpSchema = new mongoose.Schema({
  phone: { type: String, required: true, index: true },
  codeHash: { type: String, required: true },
  // Ngày theo giờ Việt Nam (YYYY-MM-DD), dùng để đếm giới hạn gửi mỗi ngày.
  day: { type: String, required: true },
  sentAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  wrongAttempts: { type: Number, default: 0 },
  usedAt: { type: Date, default: null },
  // MongoDB tự xóa bản ghi sau 2 ngày.
  purgeAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
});
otpSchema.index({ phone: 1, day: 1 });

export const Otp = mongoose.model('Otp', otpSchema);
