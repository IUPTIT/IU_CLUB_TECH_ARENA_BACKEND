import { createApp } from './app.js';
import { config } from './config.js';
import { connectDb } from './db.js';
import { assertOtpSenderUsable } from './modules/auth/otp.sender.js';
import { assertMailerUsable } from './lib/mailer.js';
import { assertJudgeUsable } from './modules/progress/progress.service.js';
import { runConsentJobs } from './modules/contestants/contestants.service.js';

assertOtpSenderUsable();
assertMailerUsable();
assertJudgeUsable();

await connectDb(config.mongoUri);
createApp().listen(config.port, () => {
  console.log(`RIPT Tech Arena API chạy ở cổng ${config.port} (${config.env})`);
});

// Mỗi giờ: nhắc và xóa hồ sơ dưới 16 tuổi chưa có đồng ý của phụ huynh.
setInterval(() => runConsentJobs().catch((err) => console.error(err)), 60 * 60 * 1000).unref();
