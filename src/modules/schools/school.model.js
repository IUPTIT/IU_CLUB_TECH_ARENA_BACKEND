import mongoose from 'mongoose';

const schoolSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    // Tên bỏ dấu, viết thường: dùng để tìm kiếm không phân biệt dấu.
    searchName: { type: String, required: true, index: true },
    province: { type: String, required: true, index: true },
    region: { type: String, enum: ['BAC', 'TRUNG', 'NAM'], required: true },
  },
  { timestamps: true },
);

export const School = mongoose.model('School', schoolSchema);

export function foldVietnamese(text) {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}
