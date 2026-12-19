import mongoose from 'mongoose';

export const SCOPES = ['ROUND_1', 'ROUND_2', 'ROUND_3', 'SEASON', 'SCHOOL'];
export const APPEAL_CATEGORIES = ['SCORE', 'SHARE', 'TECHNICAL', 'DISCIPLINE'];

/** Một lần công bố bảng xếp hạng. Bản Chính thức giữ nguyên dữ liệu tại thời điểm phê duyệt. */
const snapshotSchema = new mongoose.Schema(
  {
    scope: { type: String, enum: SCOPES, required: true },
    versionNo: { type: Number, required: true },
    status: { type: String, enum: ['PROVISIONAL', 'OFFICIAL'], required: true },
    entries: { type: [mongoose.Schema.Types.Mixed], default: [] },
    publishedAt: { type: Date, required: true },
    // Hạn khiếu nại: 48 giờ sau khi công bố tạm thời.
    appealDeadlineAt: { type: Date, default: null },
    publishedBy: { type: String, required: true },
  },
  { timestamps: true },
);
snapshotSchema.index({ scope: 1, versionNo: -1 });
export const Snapshot = mongoose.model('LeaderboardSnapshot', snapshotSchema);

const appealSchema = new mongoose.Schema(
  {
    contestant: { type: mongoose.Schema.Types.ObjectId, ref: 'Contestant', required: true, index: true },
    roundNo: { type: Number, enum: [1, 2, 3], required: true },
    category: { type: String, enum: APPEAL_CATEGORIES, required: true },
    description: { type: String, required: true },
    status: { type: String, enum: ['OPEN', 'RESOLVED', 'REJECTED'], default: 'OPEN' },
    resolutionNote: { type: String, default: '' },
    handledBy: { type: String, default: '' },
    resolvedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
appealSchema.index({ roundNo: 1, status: 1 });
export const Appeal = mongoose.model('Appeal', appealSchema);
