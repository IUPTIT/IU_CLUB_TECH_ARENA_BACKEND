import mongoose from 'mongoose';

export const PROBLEM_MODES = ['LAB', 'CONTEST', 'BACKUP'];
export const PROBLEM_TRACKS = ['UDU', 'AIOT'];
export const PROBLEM_DIFFICULTIES = ['INTRO', 'BASIC', 'CHALLENGE', 'BOSS'];
export const INTERACTION_TYPES = ['PUZZLE', 'MAZE', 'BIRD', 'TURTLE', 'IFTTT', 'UDU_APP', 'DEBUG', 'CODE'];
/** Mỗi vòng: 15 bài Lab, 10 bài đề chính, 10 bài đề dự phòng (3 vòng = 105 bài). */
export const SLOTS_PER_MODE = { LAB: 15, CONTEST: 10, BACKUP: 10 };

/**
 * Hồ sơ một bài trong ngân hàng đề (tài liệu bàn giao 05, bảng problems).
 * Bộ test nằm ở máy chấm cody.ript.vn; ở đây chỉ giữ mã liên kết codyProblemId.
 */
const problemSchema = new mongoose.Schema(
  {
    roundNo: { type: Number, enum: [1, 2, 3], required: true },
    mode: { type: String, enum: PROBLEM_MODES, required: true },
    // Thứ tự của bài trong bộ đề: 1..15 với Lab, 1..10 với đề chính và đề dự phòng.
    order: { type: Number, required: true, min: 1, max: 15 },
    title: { type: String, required: true, trim: true },
    statement: { type: String, default: '' },
    track: { type: String, enum: PROBLEM_TRACKS, required: true },
    zoneCode: { type: Number, required: true, min: 1, max: 10 },
    difficulty: { type: String, enum: PROBLEM_DIFFICULTIES, required: true },
    // Bài thi chấm 6, 10 hoặc 18 điểm; bài Lab không tính điểm thi nên là 0.
    points: { type: Number, enum: [0, 6, 10, 18], required: true },
    interactionType: { type: String, enum: INTERACTION_TYPES, required: true },
    maxBlocks: { type: Number, default: null },
    codyProblemId: { type: String, default: '', trim: true },
    // Người kiểm thử độc lập đã giải thử đủ bộ test (phải khác người sửa cuối).
    verifiedAt: { type: Date, default: null },
    verifiedBy: { type: String, default: '' },
    isLocked: { type: Boolean, default: true },
    updatedBy: { type: String, required: true },
  },
  { timestamps: true },
);
problemSchema.index({ roundNo: 1, mode: 1, order: 1 }, { unique: true });

export const Problem = mongoose.model('Problem', problemSchema);
