import mongoose from 'mongoose';

/** Phần thưởng XP nhận một lần, ví dụ bộ 5 câu hỏi của trang Khám phá Ngành. */
const rewardSchema = new mongoose.Schema(
  {
    contestant: { type: mongoose.Schema.Types.ObjectId, ref: 'Contestant', required: true },
    kind: { type: String, enum: ['CAREER_QUIZ'], required: true },
    xp: { type: Number, required: true },
  },
  { timestamps: true },
);
rewardSchema.index({ contestant: 1, kind: 1 }, { unique: true });

export const Reward = mongoose.model('Reward', rewardSchema);
