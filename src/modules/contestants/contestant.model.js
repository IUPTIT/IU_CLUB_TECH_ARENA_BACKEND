import mongoose from 'mongoose';

export const COMPANIONS = ['byte', 'lua', 'cu_dem', 'mach'];

const contestantSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true },
    role: { type: String, enum: ['contestant', 'admin'], default: 'contestant' },
    fullName: { type: String, required: true },
    nickname: { type: String, default: '' },
    birthDate: { type: Date, required: true },
    email: { type: String, required: true, unique: true },
    phone: { type: String, required: true, unique: true },
    province: { type: String, required: true },
    school: {
      code: { type: String, default: null },
      name: { type: String, required: true },
      // pending: trường do thí sinh tự nhập, chờ Ban Tổ chức chuẩn hóa.
      status: { type: String, enum: ['listed', 'pending'], required: true },
    },
    grade: { type: Number, enum: [10, 11, 12], required: true },
    className: { type: String, required: true },
    companion: { type: String, enum: COMPANIONS, required: true },
    acceptedTermsAt: { type: Date, required: true },
    guardian: { name: { type: String, default: '' }, phone: { type: String, default: '' }, email: { type: String, default: '' } },
    // Dưới 16 tuổi: phải có đồng ý của phụ huynh mới được thi.
    consent: {
      status: { type: String, enum: ['not_required', 'pending', 'confirmed', 'rejected'], required: true },
      // Ban Tổ chức từ chối phiếu: ghi lý do; hồ sơ vẫn bị xóa đúng hạn 7 ngày nếu không nộp lại.
      rejectionReason: { type: String, default: '' },
      reviewedBy: { type: String, default: '' },
      tokenHash: { type: String, default: null, index: true },
      purgeAt: { type: Date, default: null },
      reminderAt: { type: Date, default: null },
      reminderSentAt: { type: Date, default: null },
      // Lần gần nhất gửi đường dẫn xin đồng ý, để thí sinh không bấm gửi lại dồn dập.
      linkSentAt: { type: Date, default: null },
      confirmedAt: { type: Date, default: null },
    },
    // Từ 16 đến dưới 18 tuổi: người đại diện xác nhận trước khi công khai hình ảnh hoặc nhận thưởng.
    representativeRequired: { type: Boolean, default: false },
    sessionId: { type: String, default: null },
    passwordHash: { type: String, default: null },
    passwordSalt: { type: String, default: null },
    // Lần gần nhất gửi thư đặt lại mật khẩu, để không gửi dồn dập.
    resetMailSentAt: { type: Date, default: null },
    failedLogins: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
  },
  { timestamps: true },
);

export const Contestant = mongoose.model('Contestant', contestantSchema);

const counterSchema = new mongoose.Schema({ _id: String, seq: { type: Number, default: 0 } });
export const Counter = mongoose.model('Counter', counterSchema);
