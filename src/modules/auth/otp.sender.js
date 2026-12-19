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

/** Gửi một tin ZNS theo mẫu. Trả về true nếu Zalo nhận. */
async function sendZns(phone, templateId, data, tag) {
  const res = await fetch(ZNS_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', access_token: config.zalo.accessToken },
    body: JSON.stringify({ phone: `84${phone.replace(/^0/, '')}`, template_id: templateId, template_data: data, tracking_id: `${tag}-${Date.now()}` }),
    signal: AbortSignal.timeout(8000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error !== 0) {
    console.error(`[ZNS] gửi ${tag} thất bại: HTTP ${res.status}, mã lỗi ${body.error ?? '?'} ${body.message ?? ''}`);
    return false;
  }
  return true;
}

/**
 * Gửi đường dẫn xin đồng ý tới phụ huynh qua mọi kênh đang bật: tin Zalo ZNS tới số của phụ huynh
 * (cần ZALO_CONSENT_TEMPLATE_ID) và email của phụ huynh (nếu thí sinh có nhập).
 * Trả về danh sách kênh đã gửi được; rỗng nghĩa là chưa có tin nào tới phụ huynh.
 * Một kênh hỏng không làm hỏng việc đăng ký: lỗi được ghi log, Ban Tổ chức vẫn duyệt tay được.
 */
export async function sendGuardianConsent({ phone, email, contestant, token, link }) {
  const channels = [];
  if (config.otpSender === 'zalo' && config.zalo.consentTemplateId) {
    const ok = await sendZns(phone, config.zalo.consentTemplateId, { student_name: contestant, token }, 'consent').catch((err) => {
      console.error(`[ZNS] gửi consent lỗi: ${err.message}`);
      return false;
    });
    if (ok) channels.push('zalo');
  }
  if (email) {
    const ok = await sendMail({ kind: 'guardian_consent', to: email, contestant, link }).catch((err) => {
      console.error(`[EMAIL] gửi thư xin đồng ý lỗi: ${err.message}`);
      return false;
    });
    // Bộ gửi console chỉ in ra log, không tính là đã tới tay phụ huynh.
    if (ok && config.emailSender !== 'console') channels.push('email');
  }
  if (config.otpSender === 'memory') outbox.push({ kind: 'guardian_consent', phone, email, contestant, token, link });
  else if (channels.length === 0) console.log(`[XIN ĐỒNG Ý] chưa có kênh gửi cho phụ huynh của ${contestant}: ${link}`);
  return channels;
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
