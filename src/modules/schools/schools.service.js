import { readFileSync } from 'node:fs';
import { School, foldVietnamese } from './school.model.js';

const data = JSON.parse(readFileSync(new URL('./data.json', import.meta.url), 'utf8'));

export const PROVINCES = data.provinces;

/** Nạp danh mục trường chuẩn. Chạy lại nhiều lần không tạo bản trùng. */
export async function seedSchools() {
  await School.bulkWrite(
    data.schools.map((s) => ({
      updateOne: {
        filter: { code: s.id },
        update: { $set: { name: s.name, searchName: foldVietnamese(s.name), province: s.province, region: s.region } },
        upsert: true,
      },
    })),
  );
  return data.schools.length;
}

export async function findSchools({ province, q }) {
  const filter = {};
  if (province) filter.province = province;
  if (q) filter.searchName = { $regex: foldVietnamese(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') };
  const rows = await School.find(filter).sort({ name: 1 }).limit(50).lean();
  return rows.map((s) => ({ id: s.code, name: s.name, province: s.province, region: s.region }));
}
