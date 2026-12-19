import mongoose from 'mongoose';

/** Trạng thái điều hành của một đêm thi. Ngày giờ mặc định lấy theo Thể lệ. */
const roundSchema = new mongoose.Schema(
  {
    roundNo: { type: Number, enum: [1, 2, 3], required: true, unique: true },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    // Bù giờ cho cả phòng thi, tối đa 30 phút (Điều 4).
    extraMinutes: { type: Number, default: 0, min: 0, max: 30 },
    // Khóa cổng nộp bài bằng tay khi có sự cố.
    gateLocked: { type: Boolean, default: false },
    // Gián đoạn quá 30 phút: chuyển sang đề dự phòng.
    usingBackup: { type: Boolean, default: false },
    // Điều 4: bài lỗi do Ban Tổ chức, mọi thí sinh đã dự đêm thi được cộng tròn 6 điểm.
    article4Bonus: { type: Boolean, default: false },
  },
  { timestamps: true },
);

export const Round = mongoose.model('Round', roundSchema);
