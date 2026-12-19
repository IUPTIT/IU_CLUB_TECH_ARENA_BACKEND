import { HttpError } from '../../lib/errors.js';
import { Round } from './round.model.js';

/** Lịch theo Thể lệ: 20:00–21:30 giờ Việt Nam, ba tối Chủ nhật. */
export const DEFAULT_SCHEDULE = [
  { roundNo: 1, startsAt: '2027-01-17T20:00:00+07:00', endsAt: '2027-01-17T21:30:00+07:00' },
  { roundNo: 2, startsAt: '2027-01-31T20:00:00+07:00', endsAt: '2027-01-31T21:30:00+07:00' },
  { roundNo: 3, startsAt: '2027-02-28T20:00:00+07:00', endsAt: '2027-02-28T21:30:00+07:00' },
];
export const ROUND_RULES = { maxExtraMinutes: 30, graceSeconds: 5 };

/** Tạo ba vòng theo lịch mặc định nếu chưa có; không ghi đè vòng đã chỉnh. */
export async function ensureRounds() {
  await Round.bulkWrite(
    DEFAULT_SCHEDULE.map((r) => ({
      updateOne: {
        filter: { roundNo: r.roundNo },
        update: { $setOnInsert: { startsAt: new Date(r.startsAt), endsAt: new Date(r.endsAt) } },
        upsert: true,
      },
    })),
  );
}

export const effectiveEnd = (round) => new Date(round.endsAt.getTime() + round.extraMinutes * 60 * 1000);

/** UPCOMING: chưa tới giờ. OPEN: đang nhận bài. LOCKED: trong giờ thi nhưng cổng bị khóa. CLOSED: đã hết giờ. */
export function roundStatus(round, now = new Date()) {
  if (now < round.startsAt) return 'UPCOMING';
  if (now.getTime() > effectiveEnd(round).getTime() + ROUND_RULES.graceSeconds * 1000) return 'CLOSED';
  return round.gateLocked ? 'LOCKED' : 'OPEN';
}

export const toPublicRound = (round, now = new Date()) => ({
  roundNo: round.roundNo,
  startsAt: round.startsAt.toISOString(),
  endsAt: effectiveEnd(round).toISOString(),
  scheduledEndsAt: round.endsAt.toISOString(),
  extraMinutes: round.extraMinutes,
  gateLocked: round.gateLocked,
  usingBackup: round.usingBackup,
  article4Bonus: Boolean(round.article4Bonus),
  status: roundStatus(round, now),
});

export async function listRounds(now = new Date()) {
  await ensureRounds();
  const rounds = await Round.find().sort({ roundNo: 1 });
  return rounds.map((r) => toPublicRound(r, now));
}

export async function getRound(roundNo) {
  await ensureRounds();
  const round = await Round.findOne({ roundNo });
  if (!round) throw new HttpError(404, 'ROUND_NOT_FOUND', 'Không có vòng thi này.');
  return round;
}

/**
 * Áp một lệnh điều hành lên vòng thi. Trả về { before, after } để ghi nhật ký.
 * Bù giờ cộng dồn, tổng không quá 30 phút; quá mức đó phải chuyển đề dự phòng.
 */
export async function controlRound(roundNo, command, now = new Date()) {
  const round = await getRound(roundNo);
  const before = toPublicRound(round, now);

  switch (command.action) {
    case 'EXTEND_TIME': {
      const total = round.extraMinutes + command.extraMinutes;
      if (total > ROUND_RULES.maxExtraMinutes) {
        throw new HttpError(
          409,
          'EXTEND_LIMIT',
          `Bù giờ tối đa ${ROUND_RULES.maxExtraMinutes} phút cho một đêm thi; vòng này đã bù ${round.extraMinutes} phút. Gián đoạn lâu hơn thì chuyển sang đề dự phòng.`,
        );
      }
      round.extraMinutes = total;
      break;
    }
    case 'LOCK_GATE':
      round.gateLocked = true;
      break;
    case 'OPEN_GATE':
      round.gateLocked = false;
      break;
    case 'SWITCH_BACKUP':
      round.usingBackup = true;
      break;
    case 'UPDATE_SCHEDULE': {
      const startsAt = new Date(command.startsAt);
      const endsAt = new Date(command.endsAt);
      if (!(endsAt > startsAt)) {
        throw new HttpError(400, 'BAD_SCHEDULE', 'Giờ kết thúc phải sau giờ bắt đầu.');
      }
      round.startsAt = startsAt;
      round.endsAt = endsAt;
      round.extraMinutes = 0;
      round.gateLocked = false;
      round.usingBackup = false;
      break;
    }
    default:
      throw new HttpError(400, 'BAD_ACTION', 'Lệnh điều hành không hợp lệ.');
  }
  await round.save();
  return { before, after: toPublicRound(round, now) };
}
