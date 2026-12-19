import { createApp } from './app.js';
import { config } from './config.js';
import { connectDb } from './db.js';
import { assertOtpSenderUsable } from './modules/auth/otp.sender.js';
import { assertMailerUsable } from './lib/mailer.js';
import { assertJudgeUsable } from './modules/progress/progress.service.js';
import { runScheduledBackups } from './modules/ops/backup.service.js';
import { runConsentJobs } from './modules/contestants/contestants.service.js';

assertOtpSenderUsable();
assertMailerUsable();
assertJudgeUsable();

await connectDb(config.mongoUri);
createApp().listen(config.port, () => {
  console.log(`RIPT Tech Arena API chạy ở cổng ${config.port} (${config.env})`);
});

// Mỗi phút: kiểm tra mốc sao lưu tự động quanh đêm thi (2 giờ trước giờ mở đề, 15 phút sau giờ đóng).
setInterval(
  () =>
    runScheduledBackups()
      .then((made) => made.forEach((b) => console.log(`[SAO LƯU] ${b.file} (${b.sizeKb} KB, ${b.documents} bản ghi)`)))
      .catch((err) => console.error(err)),
  60 * 1000,
).unref();

// Mỗi giờ: nhắc và xóa hồ sơ dưới 16 tuổi chưa có đồng ý của phụ huynh.
setInterval(() => runConsentJobs().catch((err) => console.error(err)), 60 * 60 * 1000).unref();
