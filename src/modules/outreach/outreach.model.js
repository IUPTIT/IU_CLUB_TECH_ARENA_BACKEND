import mongoose from 'mongoose';

export const PROOF_TYPES = ['SHARE_5', 'VIEWPOINT_10'];
export const PROOF_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'REVOKED_SECOND_CHECK'];

/** Một minh chứng lan tỏa. Điểm chỉ cộng vào Bảng Vòng, tối đa 10 điểm mỗi vòng. */
const proofSchema = new mongoose.Schema(
  {
    contestant: { type: mongoose.Schema.Types.ObjectId, ref: 'Contestant', required: true, index: true },
    roundNo: { type: Number, enum: [1, 2, 3], required: true },
    proofType: { type: String, enum: PROOF_TYPES, required: true },
    publicUrl: { type: String, required: true },
    // Đường dẫn đã chuẩn hóa để chặn nộp trùng trong cùng một vòng.
    urlKey: { type: String, required: true },
    // SHA-256 của tệp ảnh, tính ở trình duyệt. Máy chủ chưa có kho lưu ảnh nên chỉ giữ mã băm và tên tệp.
    imageHash: { type: String, default: null },
    imageName: { type: String, default: '' },
    // Loại tệp ảnh đã lưu trên máy chủ ('' khi chưa tải ảnh lên).
    imageType: { type: String, enum: ['', 'png', 'jpg', 'webp'], default: '' },
    contentText: { type: String, default: '' },
    pointsAwarded: { type: Number, enum: [0, 5, 10], default: 0 },
    status: { type: String, enum: PROOF_STATUSES, default: 'PENDING' },
    reviewNote: { type: String, default: '' },
    reviewedBy: { type: String, default: '' },
    secondCheckedBy: { type: String, default: '' },
    // Được chọn ngẫu nhiên (10%) lúc duyệt để Điều phối kiểm tra lần 2.
    sampled: { type: Boolean, default: false },
  },
  { timestamps: true },
);
proofSchema.index({ roundNo: 1, urlKey: 1 }, { unique: true });
proofSchema.index({ imageHash: 1 });
proofSchema.index({ status: 1, roundNo: 1 });

export const OutreachProof = mongoose.model('OutreachProof', proofSchema);
