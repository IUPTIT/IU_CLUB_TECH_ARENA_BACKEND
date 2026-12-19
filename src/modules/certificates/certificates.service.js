import { randomInt } from 'node:crypto';
import { HttpError } from '../../lib/errors.js';
import { Contestant } from '../contestants/contestant.model.js';
import { Snapshot } from '../publication/publication.model.js';
import { Certificate } from './certificate.model.js';

export const CERT_RULES = { minRounds: 2, maxSeasonScore: 300, maxRoundScore: 100 };
// Bỏ các ký tự dễ nhầm khi đọc trên giấy: 0/O, 1/I/L.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CERT_ID = /^RIPT-2027-[2-9A-HJKMNP-Z]{6}$/;

const newCertId = () => `RIPT-2027-${Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')}`;

const seasonScore = (e) =>
  Math.min(
    CERT_RULES.maxSeasonScore,
    [1, 2, 3].reduce((sum, r) => sum + Math.min(CERT_RULES.maxRoundScore, Math.max(0, Math.round(e.roundCodeScores[r] ?? 0))), 0),
  );
const penalty = (e) => [1, 2, 3].reduce((sum, r) => sum + (e.roundPenalties?.[r] ?? 0), 0);

/** Danh hiệu theo thứ hạng Toàn mùa: 1 Đặc biệt, 2 Nhất, 3 Nhì, 5 Ba; còn lại là chứng nhận hoàn thành. */
function awardOf(position) {
  if (position === 1) return 'Giải Đặc biệt Toàn mùa';
  if (position <= 3) return 'Giải Nhất Toàn mùa';
  if (position <= 6) return 'Giải Nhì Toàn mùa';
  if (position <= 11) return 'Giải Ba Toàn mùa';
  return 'Hoàn thành cuộc thi';
}

const toPublic = (c) => ({
  certId: c.certId,
  fullName: c.fullName,
  schoolName: c.schoolName,
  gradeClass: c.gradeClass,
  awardTitle: c.awardTitle,
  seasonScore: c.seasonScore,
  roundsCount: c.roundsCount,
  issuedAt: c.issuedAt.toISOString(),
});

/**
 * Cấp loạt sau khi Bảng Tổng mùa đã công bố chính thức, cho thí sinh dự từ 2 đêm thi.
 * Chạy lại không cấp trùng: ai đã có chứng nhận thì giữ nguyên mã.
 */
export async function issueCertificates(staffEmail, now = new Date()) {
  const season = await Snapshot.findOne({ scope: 'SEASON' }).sort({ versionNo: -1 });
  if (season?.status !== 'OFFICIAL') {
    throw new HttpError(409, 'SEASON_NOT_OFFICIAL', 'Bảng Tổng mùa chưa công bố chính thức nên chưa cấp chứng nhận được.');
  }
  const ranked = season.entries
    .filter((e) => (e.roundsParticipated?.length ?? 0) >= CERT_RULES.minRounds)
    .sort((a, b) => seasonScore(b) - seasonScore(a) || penalty(a) - penalty(b));

  const people = await Contestant.find({ code: { $in: ranked.map((e) => e.id) }, role: 'contestant' }).select(
    'code fullName grade className school',
  );
  const byCode = new Map(people.map((c) => [c.code, c]));
  const have = new Set((await Certificate.find().select('contestant').lean()).map((c) => String(c.contestant)));

  let issued = 0;
  for (const [i, entry] of ranked.entries()) {
    const person = byCode.get(entry.id);
    if (!person || have.has(String(person._id))) continue;
    for (let attempt = 0; ; attempt += 1) {
      try {
        await Certificate.create({
          certId: newCertId(),
          contestant: person._id,
          fullName: person.fullName,
          schoolName: person.school.name,
          gradeClass: `Lớp ${person.className}`,
          awardTitle: awardOf(i + 1),
          seasonScore: seasonScore(entry),
          roundsCount: entry.roundsParticipated.length,
          issuedAt: now,
          issuedBy: staffEmail,
        });
        issued += 1;
        break;
      } catch (err) {
        // Trùng mã ngẫu nhiên: thử mã khác. Lỗi khác thì báo ra.
        if (err?.code !== 11000 || !err.keyPattern?.certId || attempt >= 5) throw err;
      }
    }
  }
  return { issued, total: await Certificate.countDocuments(), eligible: ranked.length };
}

/** Cổng tra cứu công khai: chỉ Họ tên, Trường lớp, Danh hiệu, Điểm. */
export async function verifyCertificate(rawId) {
  const certId = String(rawId).trim().toUpperCase();
  const cert = CERT_ID.test(certId) ? await Certificate.findOne({ certId }) : null;
  if (!cert) throw new HttpError(404, 'CERT_NOT_FOUND', 'Mã chứng nhận không tồn tại.');
  return toPublic(cert);
}

export async function myCertificate(contestant) {
  const cert = await Certificate.findOne({ contestant: contestant._id });
  return cert ? toPublic(cert) : null;
}

export const certificateCount = () => Certificate.countDocuments();
