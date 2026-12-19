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
  mongoUri: process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/ript_tech_arena',
  jwtSecret,
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3000').split(',').map((s) => s.trim()),
  otpSender: process.env.OTP_SENDER ?? 'console',
  // Kết quả chấm hiện do trình duyệt gửi lên; máy chấm cody.ript.vn chưa được nối.
  allowBrowserJudge: process.env.ALLOW_BROWSER_JUDGE === 'true',
};
