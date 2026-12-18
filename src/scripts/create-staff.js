// Tạo tài khoản Ban Tổ chức hoặc đặt lại mật khẩu:
//   npm run create-staff -- <email> ["Tên hiển thị"] [vai]        mật khẩu sinh ngẫu nhiên, in ra một lần
//   STAFF_PASSWORD=... npm run create-staff -- <email> ["Tên"]   dùng mật khẩu tự chọn (ít nhất 6 ký tự)
// Vai: judge | coordinator | problem_admin | sys_admin. Bỏ trống: tài khoản mới là sys_admin, tài khoản cũ giữ vai đang có.
// Cơ sở dữ liệu chỉ lưu bản băm.
import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { connectDb, disconnectDb } from '../db.js';
import { upsertStaff } from '../modules/staff/staff.service.js';

const [email, name = 'Ban Tổ chức', role] = process.argv.slice(2);
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Cách dùng: npm run create-staff -- <email> ["Tên hiển thị"]');
  process.exit(1);
}

const chosen = process.env.STAFF_PASSWORD;
const password = chosen || randomBytes(12).toString('base64url');
await connectDb(config.mongoUri);
const staff = await upsertStaff({ email, name, password, role, ...(chosen ? { minLength: 6 } : {}) });
await disconnectDb();
console.log(`Email: ${staff.email}`);
console.log(`Vai: ${staff.role}`);
console.log(chosen ? 'Mật khẩu: như bạn đã đặt trong STAFF_PASSWORD' : `Mật khẩu: ${password}`);
