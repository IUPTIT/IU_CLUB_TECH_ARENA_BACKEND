// Sao lưu toàn bộ cơ sở dữ liệu ra thư mục BACKUP_DIR:  npm run backup
import { config } from '../config.js';
import { connectDb, disconnectDb } from '../db.js';
import { createBackup } from '../modules/ops/backup.service.js';

await connectDb(config.mongoUri);
const b = await createBackup('lenh');
console.log(`Đã sao lưu ${b.documents} bản ghi của ${b.collections} bảng vào ${config.backupDir}/${b.file} (${b.sizeKb} KB).`);
await disconnectDb();
