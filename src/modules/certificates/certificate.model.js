import mongoose from 'mongoose';

/** Giấy chứng nhận điện tử. Chỉ giữ những gì cổng tra cứu công khai được phép hiện. */
const certificateSchema = new mongoose.Schema(
  {
    certId: { type: String, required: true, unique: true },
    contestant: { type: mongoose.Schema.Types.ObjectId, ref: 'Contestant', required: true, unique: true },
    fullName: { type: String, required: true },
    schoolName: { type: String, required: true },
    gradeClass: { type: String, required: true },
    awardTitle: { type: String, required: true },
    seasonScore: { type: Number, required: true },
    roundsCount: { type: Number, required: true },
    issuedAt: { type: Date, required: true },
    issuedBy: { type: String, required: true },
  },
  { timestamps: true },
);

export const Certificate = mongoose.model('Certificate', certificateSchema);
