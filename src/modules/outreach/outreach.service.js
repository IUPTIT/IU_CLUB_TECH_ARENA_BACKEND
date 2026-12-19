import { HttpError } from '../../lib/errors.js';
import { Contestant } from '../contestants/contestant.model.js';
import { OutreachProof } from './outreach.model.js';

export const OUTREACH_RULES = { capPerRound: 10, minViewpointWords: 150, points: { SHARE_5: 5, VIEWPOINT_10: 10 } };
const LIVE = ['PENDING', 'APPROVED'];

/** Bỏ giao thức, www, tham số theo dõi và dấu gạch cuối, để cùng một bài viết không nộp được hai lần. */
export function urlKey(raw) {
  const u = new URL(raw);
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mibextid)/i.test(k)) u.searchParams.delete(k);
  const query = u.searchParams.toString();
  return `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/+$/, '')}${query ? `?${query}` : ''}`;
}

export const wordCount = (text) => text.trim().split(/\s+/).filter(Boolean).length;

const toOwn = (p) => ({
  id: String(p._id),
  roundNo: p.roundNo,
  proofType: p.proofType,
  publicUrl: p.publicUrl,
  imageName: p.imageName,
  contentText: p.contentText,
  status: p.status,
  pointsAwarded: p.pointsAwarded,
  reviewNote: p.reviewNote,
  submittedAt: p.createdAt.toISOString(),
});

export async function submitProof(contestant, input) {
  if (input.proofType === 'SHARE_5') {
    if (!input.contentText.includes(contestant.code)) {
      throw new HttpError(400, 'CODE_MISSING', `Lời dẫn của bài chia sẻ phải có Mã dự thi của bạn: ${contestant.code}.`);
    }
    if (!input.imageHash) throw new HttpError(400, 'IMAGE_REQUIRED', 'Bạn chọn ảnh chụp bài chia sẻ ở chế độ công khai.');
  } else if (wordCount(input.contentText) < OUTREACH_RULES.minViewpointWords) {
    throw new HttpError(
      400,
      'VIEWPOINT_TOO_SHORT',
      `Bài "Góc nhìn của tôi" cần ít nhất ${OUTREACH_RULES.minViewpointWords} chữ; bài này mới có ${wordCount(input.contentText)} chữ.`,
    );
  }

  let key;
  try {
    key = urlKey(input.publicUrl);
  } catch {
    throw new HttpError(400, 'BAD_URL', 'Đường dẫn bài viết chưa đúng.');
  }
  if (await OutreachProof.exists({ roundNo: input.roundNo, urlKey: key })) {
    throw new HttpError(409, 'DUPLICATE_URL', 'Đường dẫn này đã được nộp làm minh chứng trong vòng này.');
  }
  if (input.imageHash && (await OutreachProof.exists({ imageHash: input.imageHash }))) {
    throw new HttpError(409, 'DUPLICATE_IMAGE', 'Ảnh này đã được dùng cho một minh chứng khác.');
  }

  const live = await OutreachProof.find({ contestant: contestant._id, roundNo: input.roundNo, status: { $in: LIVE } });
  const claimed = live.reduce((sum, p) => sum + OUTREACH_RULES.points[p.proofType], 0);
  if (claimed + OUTREACH_RULES.points[input.proofType] > OUTREACH_RULES.capPerRound) {
    throw new HttpError(
      409,
      'OUTREACH_LIMIT',
      `Mỗi vòng tối đa ${OUTREACH_RULES.capPerRound} điểm lan tỏa: hai bài chia sẻ hoặc một bài "Góc nhìn của tôi". Bạn đã nộp đủ cho vòng này.`,
    );
  }

  const proof = await OutreachProof.create({
    contestant: contestant._id,
    roundNo: input.roundNo,
    proofType: input.proofType,
    publicUrl: input.publicUrl,
    urlKey: key,
    imageHash: input.imageHash ?? null,
    imageName: input.imageName ?? '',
    contentText: input.contentText,
  }).catch((err) => {
    if (err?.code === 11000) throw new HttpError(409, 'DUPLICATE_URL', 'Đường dẫn này đã được nộp làm minh chứng trong vòng này.');
    throw err;
  });
  return toOwn(proof);
}

export async function myProofs(contestant) {
  return (await OutreachProof.find({ contestant: contestant._id }).sort({ createdAt: -1 })).map(toOwn);
}

/** Dòng cho Giám khảo: có mã dự thi, biệt danh và trường; không có số điện thoại, email, ngày sinh. */
export async function listForReview({ status, roundNo, page, pageSize }) {
  const filter = {};
  if (status) filter.status = status;
  if (roundNo) filter.roundNo = roundNo;
  const [total, rows] = await Promise.all([
    OutreachProof.countDocuments(filter),
    OutreachProof.find(filter)
      .sort({ createdAt: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .populate('contestant', 'code nickname school'),
  ]);
  return {
    total,
    proofs: rows.map((p) => ({
      ...toOwn(p),
      hasImage: Boolean(p.imageHash),
      reviewedBy: p.reviewedBy,
      secondCheckedBy: p.secondCheckedBy,
      contestant: p.contestant
        ? { code: p.contestant.code, nickname: p.contestant.nickname, schoolName: p.contestant.school.name }
        : null,
    })),
  };
}

/**
 * Duyệt, từ chối, hoặc hủy điểm khi kiểm tra lần 2. Trả về { before, after, proof } để ghi nhật ký.
 * Điểm cộng thực tế không vượt trần 10 điểm của vòng.
 */
export async function reviewProof(id, action, note, staffEmail) {
  const proof = await OutreachProof.findById(id).catch(() => null);
  if (!proof) throw new HttpError(404, 'PROOF_NOT_FOUND', 'Không có minh chứng này.');
  const before = { status: proof.status, pointsAwarded: proof.pointsAwarded };

  if (action === 'REVOKE_SECOND_CHECK') {
    if (proof.status !== 'APPROVED') throw new HttpError(409, 'NOT_APPROVED', 'Chỉ hủy điểm được với minh chứng đã duyệt.');
    proof.status = 'REVOKED_SECOND_CHECK';
    proof.pointsAwarded = 0;
    proof.secondCheckedBy = staffEmail;
  } else {
    if (proof.status !== 'PENDING') throw new HttpError(409, 'ALREADY_REVIEWED', 'Minh chứng này đã được xử lý.');
    if (action === 'APPROVE') {
      const approved = await OutreachProof.find({ contestant: proof.contestant, roundNo: proof.roundNo, status: 'APPROVED' });
      const used = approved.reduce((sum, p) => sum + p.pointsAwarded, 0);
      const room = Math.max(0, OUTREACH_RULES.capPerRound - used);
      proof.status = 'APPROVED';
      // Điểm chỉ nhận 0, 5 hoặc 10: lấy mức cao nhất còn vừa trần của vòng.
      const want = OUTREACH_RULES.points[proof.proofType];
      proof.pointsAwarded = want <= room ? want : room >= 5 ? 5 : 0;
    } else {
      proof.status = 'REJECTED';
      proof.pointsAwarded = 0;
    }
    proof.reviewedBy = staffEmail;
  }
  proof.reviewNote = note;
  await proof.save();
  const owner = await Contestant.findById(proof.contestant).select('code');
  return { before, after: { status: proof.status, pointsAwarded: proof.pointsAwarded }, proof, ownerCode: owner?.code ?? '' };
}

/** Điểm lan tỏa đã duyệt theo từng thí sinh và vòng: Map<contestantId, {1,2,3}>. */
export async function sharePointsByContestant() {
  const rows = await OutreachProof.aggregate([
    { $match: { status: 'APPROVED' } },
    { $group: { _id: { c: '$contestant', r: '$roundNo' }, points: { $sum: '$pointsAwarded' } } },
  ]);
  const out = new Map();
  for (const row of rows) {
    const id = String(row._id.c);
    if (!out.has(id)) out.set(id, { 1: 0, 2: 0, 3: 0 });
    out.get(id)[row._id.r] = Math.min(OUTREACH_RULES.capPerRound, row.points);
  }
  return out;
}
