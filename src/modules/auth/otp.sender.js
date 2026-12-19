import { config } from '../../config.js';
import { HttpError } from '../../lib/errors.js';
import { sendMail } from '../../lib/mailer.js';

const ZNS_URL = 'https://business.openapi.zalo.me/message/template';

/** Hộp thư trong bộ nhớ, chỉ dùng khi OTP_SENDER=memory (chạy test). */
export const outbox = [];

const senders = {
  console: async (phone, code) => {
    console.log(`[OTP] ${phone}: ${code}`);
  },
  memory: async (phone, code) => {
    outbox.push({ phone, code });
  },
  /** Gửi mã qua tin Zalo ZNS theo mẫu OTP của OA. Số gửi đi ở dạng 84xxxxxxxxx. */
  zalo: async (phone, code) => {
    const res = await fetch(ZNS_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', access_token: config.zalo.accessToken },
      body: JSON.stringify({
        phone: `84${phone.replace(/^0/, '')}`,
        template_id: config.zalo.otpTemplateId,
        template_data: { otp: code },
        tracking_id: `otp-${Date.now()}`,
      }),
      signal: AbortSignal.timeout(8000),
    });
    const body = await res.json().catch(() => ({}));
    // Zalo trả HTTP 200 kèm error khác 0 khi từ chối (hết hạn mã truy cập, số chưa dùng Zalo, hết hạn mức).
    if (!res.ok || body.error !== 0) {
      console.error(`[ZNS] gửi thất bại: HTTP ${res.status}, mã lỗi ${body.error ?? '?'} ${body.message ?? ''}`);
      throw new HttpError(502, 'OTP_SEND_FAILED', 'Chưa gửi được mã qua Zalo. Bạn thử lại sau ít phút hoặc nhắn Zalo OA của cuộc thi.');
    }
  },
};

export function assertOtpSenderUsable() {
  if (!senders[config.otpSender]) {
    throw new Error(`OTP_SENDER="${config.otpSender}" chưa được hỗ trợ. Dùng console, memory hoặc zalo.`);
  }
  if (config.otpSender === 'zalo' && !(config.zalo.accessToken && config.zalo.otpTemplateId)) {
    throw new Error('OTP_SENDER=zalo cần ZALO_ACCESS_TOKEN và ZALO_OTP_TEMPLATE_ID.');
  }
  if (config.isProd && config.otpSender !== 'zalo') {
    throw new Error('Production cần OTP_SENDER=zalo: bộ gửi console và memory làm lộ mã OTP.');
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

/**
 * Gửi thông báo ngoài OTP. Thông báo có địa chỉ email và có mẫu thư thì đi bằng email;
 * còn lại (đường dẫn xin đồng ý gửi tới số Zalo của phụ huynh) hiện chỉ ghi ra log vì chưa có mẫu tin ZNS.
 */
export async function sendNotice(notice) {
  if (await sendMail(notice)) {
    if (config.otpSender === 'memory') outbox.push(notice);
    return;
  }
  await (notices[config.otpSender] ?? notices.console)(notice);
}
