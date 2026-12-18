// Tạo tài khoản Ban Tổ chức hoặc đặt lại mật khẩu: npm run create-staff -- <email> ["Tên hiển thị"]
// Mật khẩu được sinh ngẫu nhiên và chỉ in ra một lần ở đây; cơ sở dữ liệu chỉ lưu bản băm.
import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { connectDb, disconnectDb } from '../db.js';
import { upsertStaff } from '../modules/staff/staff.service.js';

const [email, name = 'Ban Tổ chức'] = process.argv.slice(2);
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Cách dùng: npm run create-staff -- <email> ["Tên hiển thị"]');
  process.exit(1);
}

const password = randomBytes(12).toString('base64url');
await connectDb(config.mongoUri);
const staff = await upsertStaff({ email, name, password });
await disconnectDb();
console.log(`Email: ${staff.email}`);
console.log(`Mật khẩu: ${password}`);
