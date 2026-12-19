// Máy chủ thử nghiệm: chạy API với MongoDB trong bộ nhớ và vài tài khoản mẫu, để kiểm thử giao diện
// mà không đụng tới cơ sở dữ liệu thật. Tắt là mất hết dữ liệu.
//   npm run sandbox            (mặc định cổng 4100)
import express from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../app.js';
import { config } from '../config.js';
import { mailbox } from '../lib/mailer.js';
import { connectDb } from '../db.js';
import { registerContestant } from '../modules/contestants/contestants.service.js';
import { seedSchools } from '../modules/schools/schools.service.js';
import { upsertStaff } from '../modules/staff/staff.service.js';

const port = Number(process.env.SANDBOX_PORT ?? 4100);
const PASSWORD = 'sandbox-12345';
const year = new Date().getUTCFullYear();

const mongo = await MongoMemoryServer.create();
await connectDb(mongo.getUri());
await seedSchools();

const staff = [
  ['kt@sandbox.test', 'Tổ Kỹ thuật', 'sys_admin'],
  ['cm@sandbox.test', 'Tổ Chuyên môn', 'problem_admin'],
  ['cm2@sandbox.test', 'Tổ Chuyên môn 2', 'problem_admin'],
  ['dh@sandbox.test', 'Tổ Điều hành', 'coordinator'],
  ['gk@sandbox.test', 'Giám khảo', 'judge'],
];
for (const [email, name, role] of staff) await upsertStaff({ email, name, role, password: PASSWORD });

const base = { password: PASSWORD, province: 'Hà Nội', grade: 11, className: '11A1', companion: 'byte', acceptedTerms: true };
const contestants = [
  ['0900000101', { fullName: 'Thí Sinh Mười Bảy', nickname: 'ts17', birthDate: `${year - 17}-03-02`, schoolId: 'hn-cva' }],
  ['0900000102', { fullName: 'Thí Sinh Mười Bốn', nickname: 'ts14', birthDate: `${year - 14}-06-10`, schoolId: 'hn-cva', guardianName: 'Phụ Huynh Thử', guardianPhone: '0900000199' }],
  ['0900000103', { fullName: 'Thí Sinh Trường Lạ', nickname: 'tsla', birthDate: `${year - 18}-01-20`, customSchoolName: 'THPT Thử Nghiệm Sandbox' }],
  ['0900000104', { fullName: 'Thí Sinh Trường Lạ Hai', nickname: 'tsla2', birthDate: `${year - 16}-09-09`, customSchoolName: 'THPT Thử Nghiệm Sandbox' }],
];
for (const [phone, input] of contestants) {
  await registerContestant(phone, { ...base, ...input, birthDate: new Date(`${input.birthDate}T00:00:00Z`), email: `${phone}@sandbox.test` });
}

// Thư không gửi đi đâu: giữ trong bộ nhớ và xem ở /api/sandbox/mailbox (chỉ có ở máy chủ thử nghiệm này).
config.emailSender = 'memory';
const app = express();
app.get('/sandbox/mailbox', (_req, res) => res.json({ mails: mailbox.slice(-20) }));
app.use(createApp());

app.listen(port, () => {
  console.log(`Sandbox API ở http://localhost:${port}/api (dữ liệu trong bộ nhớ)`);
  console.log(`Mật khẩu chung: ${PASSWORD}`);
  for (const [email, , role] of staff) console.log(`  ${role.padEnd(14)} ${email}`);
  for (const [phone, input] of contestants) console.log(`  thí sinh       ${phone}  ${input.fullName}`);
});
