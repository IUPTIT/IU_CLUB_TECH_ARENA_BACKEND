import nodemailer from 'nodemailer';
import { config } from '../config.js';

/** Thư đã "gửi" khi EMAIL_SENDER=memory (chạy test). */
export const mailbox = [];

let transport;
const smtp = () =>
  (transport ??= nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.port === 465,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  }));

const senders = {
  // Bản phát triển: chỉ in người nhận và tiêu đề, không in nội dung vì thư có thể chứa đường dẫn đặt lại mật khẩu.
  console: async (mail) => console.log(`[EMAIL] tới ${mail.to}: ${mail.subject}`),
  memory: async (mail) => void mailbox.push(mail),
  smtp: async (mail) => void (await smtp().sendMail({ from: config.mailFrom, ...mail })),
};

export function assertMailerUsable() {
  if (!senders[config.emailSender]) throw new Error(`EMAIL_SENDER="${config.emailSender}" chưa được hỗ trợ.`);
  if (config.emailSender === 'smtp' && !config.smtp.host) throw new Error('EMAIL_SENDER=smtp cần SMTP_HOST.');
  if (config.isProd && config.emailSender !== 'smtp') {
    throw new Error('Production cần EMAIL_SENDER=smtp để thư tới được thí sinh.');
  }
}

const day = (date) =>
  new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' }).format(
    new Date(date),
  );
const SIGN = '\n\nBan Tổ chức RIPT Tech Arena 2026–2027';

/** Nội dung thư theo từng loại thông báo. Thư chỉ có chữ, không nhúng ảnh hay mã theo dõi. */
const TEMPLATES = {
  password_reset: (n) => ({
    subject: 'Đặt lại mật khẩu RIPT Tech Arena',
    text: `Chào bạn,\n\nBạn vừa yêu cầu đặt lại mật khẩu. Mở đường dẫn dưới đây trong 30 phút để đặt mật khẩu mới:\n${n.link}\n\nNếu bạn không yêu cầu, bạn bỏ qua thư này; mật khẩu hiện tại vẫn giữ nguyên.${SIGN}`,
  }),
  appeal_reply: (n) => ({
    subject: `Trả lời khiếu nại Vòng ${n.roundNo}`,
    text: `Chào bạn,\n\nBan Tổ chức đã xử lý khiếu nại Vòng ${n.roundNo} của bạn.\nKết quả: ${n.status === 'RESOLVED' ? 'Đã giải quyết' : 'Không chấp nhận'}.\nNội dung trả lời: ${n.note}\n\nBạn xem lại ở trang Bảng xếp hạng, mục Khiếu nại.${SIGN}`,
  }),
  guardian_consent: (n) => ({
    subject: `Xin phụ huynh đồng ý cho ${n.contestant} dự thi RIPT Tech Arena`,
    text: `Kính gửi phụ huynh,\n\n${n.contestant} đã đăng ký dự thi RIPT Tech Arena 2026–2027, cuộc thi lập trình trực tuyến miễn phí cho học sinh lớp 10–12. Vì em chưa đủ 16 tuổi, Ban Tổ chức cần phụ huynh đồng ý trước khi em vào thi.\n\nPhụ huynh mở đường dẫn dưới đây để xem thông tin và bấm đồng ý:\n${n.link}\n\nNếu trong 7 ngày chưa có xác nhận, hồ sơ của em sẽ bị xóa. Nếu phụ huynh không biết về việc đăng ký này, xin bỏ qua thư.${SIGN}`,
  }),
  consent_reminder: (n) => ({
    subject: 'Nhắc nộp xác nhận của phụ huynh',
    text: `Chào ${n.contestant},\n\nHồ sơ dự thi của bạn chưa có xác nhận đồng ý của phụ huynh. Hồ sơ sẽ bị xóa sau ngày ${day(n.deadline)} nếu chưa được xác nhận. Bạn nhắc phụ huynh mở đường dẫn đã gửi qua Zalo.${SIGN}`,
  }),
};

/** Gửi thư cho một thông báo. Trả về false nếu loại thông báo này không có mẫu thư hoặc thiếu địa chỉ. */
export async function sendMail(notice) {
  const to = notice.to ?? notice.email;
  const template = TEMPLATES[notice.kind];
  if (!to || !template) return false;
  await senders[config.emailSender]({ to, ...template(notice) });
  return true;
}
