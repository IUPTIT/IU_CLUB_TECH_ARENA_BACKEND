import mongoose from 'mongoose';

export const VERDICTS = ['AC', 'WA', 'TLE', 'CE', 'RE'];
export const LANGUAGES = ['BLOCKLY_PY', 'PYTHON3', 'C', 'CPP17'];
export const MODES = ['LAB', 'CONTEST'];

/** Mỗi lần nộp là một dòng, không sửa sau khi ghi (trừ khi chấm lại). */
const submissionSchema = new mongoose.Schema(
  {
    contestant: { type: mongoose.Schema.Types.ObjectId, ref: 'Contestant', required: true },
    problemId: { type: String, required: true },
    roundNo: { type: Number, enum: [1, 2, 3], required: true },
    mode: { type: String, enum: MODES, required: true },
    language: { type: String, enum: LANGUAGES, required: true },
    sourceCode: { type: String, default: '' },
    blocklyJson: { type: String, default: '' },
    verdict: { type: String, enum: VERDICTS, required: true },
    scoreAwarded: { type: Number, default: 0 },
    penaltyMinutes: { type: Number, default: 0 },
    accuracyPercent: { type: Number, default: null },
    // browser: kết quả do trình duyệt chấm gửi lên. cody: máy chấm cody.ript.vn trả về.
    judgedBy: { type: String, enum: ['browser', 'cody'], required: true },
    submittedAt: { type: Date, required: true },
  },
  { timestamps: false },
);
submissionSchema.index({ contestant: 1, problemId: 1, mode: 1, submittedAt: -1 });
submissionSchema.index({ roundNo: 1, mode: 1 });
export const Submission = mongoose.model('Submission', submissionSchema);

/** Kết quả gộp của một thí sinh trên một bài: dùng để tính phạt, chặn nộp dồn và dựng bảng xếp hạng. */
const standingSchema = new mongoose.Schema(
  {
    contestant: { type: mongoose.Schema.Types.ObjectId, ref: 'Contestant', required: true },
    problemId: { type: String, required: true },
    roundNo: { type: Number, required: true },
    mode: { type: String, enum: MODES, required: true },
    accepted: { type: Boolean, default: false },
    points: { type: Number, default: 0 },
    wrongAttempts: { type: Number, default: 0 },
    penaltyMinutes: { type: Number, default: 0 },
    bestAccuracy: { type: Number, default: null },
    lastLanguage: { type: String, default: null },
    acceptedAt: { type: Date, default: null },
    lastSubmittedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
standingSchema.index({ contestant: 1, problemId: 1, mode: 1 }, { unique: true });
standingSchema.index({ mode: 1, roundNo: 1 });
export const Standing = mongoose.model('Standing', standingSchema);

/** Bản nháp mới nhất của một thí sinh cho một khóa (mã bài, kèm ngôn ngữ nếu là code). */
const draftSchema = new mongoose.Schema(
  {
    contestant: { type: mongoose.Schema.Types.ObjectId, ref: 'Contestant', required: true },
    kind: { type: String, enum: ['code', 'blockly'], required: true },
    key: { type: String, required: true },
    content: { type: String, default: '' },
  },
  { timestamps: true },
);
draftSchema.index({ contestant: 1, kind: 1, key: 1 }, { unique: true });
export const Draft = mongoose.model('Draft', draftSchema);

/** Mật mã cuối chương truyện đã giải: mỗi vòng một lần. */
const cipherSchema = new mongoose.Schema(
  {
    contestant: { type: mongoose.Schema.Types.ObjectId, ref: 'Contestant', required: true },
    roundNo: { type: Number, enum: [1, 2, 3], required: true },
  },
  { timestamps: true },
);
cipherSchema.index({ contestant: 1, roundNo: 1 }, { unique: true });
export const Cipher = mongoose.model('Cipher', cipherSchema);
