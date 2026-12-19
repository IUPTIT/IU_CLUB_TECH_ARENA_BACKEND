// Khôi phục từ tệp sao lưu vào cơ sở dữ liệu ĐANG TRỐNG:  npm run restore -- backups/backup-....json.gz
// Lệnh từ chối chạy nếu cơ sở dữ liệu đích đã có dữ liệu, để không ghi đè.
import { config } from '../config.js';
import { connectDb, disconnectDb } from '../db.js';
import { restoreBackup } from '../modules/ops/backup.service.js';

const file = process.argv[2];
if (!file) {
  console.error('Thiếu đường dẫn tệp sao lưu. Ví dụ: npm run restore -- backups/backup-20270117-110000-r1-truoc-thi.json.gz');
  process.exit(1);
}
await connectDb(config.mongoUri);
try {
  const started = Date.now();
  const r = await restoreBackup(file);
  console.log(`Đã khôi phục ${r.documents} bản ghi vào ${r.collections} bảng trong ${Math.round((Date.now() - started) / 1000)} giây.`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
await disconnectDb();
