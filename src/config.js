import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');

const env = process.env.NODE_ENV ?? 'development';
const isProd = env === 'production';

const jwtSecret = process.env.JWT_SECRET ?? (isProd ? '' : 'dev-only-secret');
if (isProd && jwtSecret.length < 32) {
  throw new Error('JWT_SECRET phải dài ít nhất 32 ký tự khi chạy production.');
}

export const config = {
  env,
  isProd,
  port: Number(process.env.PORT ?? 4000),
  // Số lớp proxy đứng trước máy chủ (Render, nginx...). Đặt 1 để nhật ký ghi đúng IP người dùng.
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
  mongoUri: process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/ript_tech_arena',
  jwtSecret,
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3000').split(',').map((s) => s.trim()),
  otpSender: process.env.OTP_SENDER ?? 'console',
  // Zalo ZNS: mã truy cập của OA và mã mẫu tin OTP đã được Zalo duyệt.
  zalo: {
    accessToken: process.env.ZALO_ACCESS_TOKEN ?? '',
    otpTemplateId: process.env.ZALO_OTP_TEMPLATE_ID ?? '',
    // Mẫu tin xin phụ huynh đồng ý, tham số "student_name" và "token".
    consentTemplateId: process.env.ZALO_CONSENT_TEMPLATE_ID ?? '',
  },
  emailSender: process.env.EMAIL_SENDER ?? (process.env.OTP_SENDER === 'memory' ? 'memory' : 'console'),
  smtp: {
    host: process.env.SMTP_HOST ?? '',
    port: Number(process.env.SMTP_PORT ?? 587),
    user: process.env.SMTP_USER ?? '',
    pass: process.env.SMTP_PASS ?? '',
  },
  // Ảnh minh chứng lưu trên đĩa máy chủ; thư mục sao lưu dữ liệu.
  uploadDir: process.env.UPLOAD_DIR ?? 'uploads',
  backupDir: process.env.BACKUP_DIR ?? 'backups',
  mailFrom: process.env.MAIL_FROM ?? 'RIPT Tech Arena <no-reply@localhost>',
  // Địa chỉ trang web, dùng trong đường dẫn gửi qua thư.
  frontendUrl: (process.env.FRONTEND_URL ?? (process.env.CORS_ORIGINS ?? 'http://localhost:3000').split(',')[0]).trim().replace(/\/$/, ''),
  // Kết quả chấm hiện do trình duyệt gửi lên; máy chấm cody.ript.vn chưa được nối.
  allowBrowserJudge: process.env.ALLOW_BROWSER_JUDGE === 'true',
};
