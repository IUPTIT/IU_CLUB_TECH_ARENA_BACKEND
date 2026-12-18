import { config } from '../../config.js';

/** Hộp thư trong bộ nhớ, chỉ dùng khi OTP_SENDER=memory (chạy test). */
export const outbox = [];

const senders = {
  console: async (phone, code) => {
    console.log(`[OTP] ${phone}: ${code}`);
  },
  memory: async (phone, code) => {
    outbox.push({ phone, code });
  },
};

export function assertOtpSenderUsable() {
  if (!senders[config.otpSender]) {
    throw new Error(`OTP_SENDER="${config.otpSender}" chưa được hỗ trợ. Bộ gửi Zalo thật chưa được nối.`);
  }
  if (config.isProd) {
    throw new Error('Chưa có bộ gửi OTP qua Zalo cho production: bộ gửi console và memory làm lộ mã OTP.');
  }
}

export async function sendOtp(phone, code) {
  const send = senders[config.otpSender];
  if (!send) throw new Error(`OTP_SENDER="${config.otpSender}" chưa được hỗ trợ.`);
  await send(phone, code);
}

const notices = {
  console: async (notice) => {
    console.log(`[THÔNG BÁO] ${JSON.stringify(notice)}`);
  },
  memory: async (notice) => {
    outbox.push(notice);
  },
};

/** Gửi thông báo ngoài OTP (đường dẫn xin đồng ý của phụ huynh, thư nhắc). Chưa có kênh gửi thật. */
export async function sendNotice(notice) {
  const send = notices[config.otpSender];
  if (!send) throw new Error(`OTP_SENDER="${config.otpSender}" chưa được hỗ trợ.`);
  await send(notice);
}
