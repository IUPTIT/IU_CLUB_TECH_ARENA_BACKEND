import { createHash, randomInt } from 'node:crypto';
import { HttpError } from '../../lib/errors.js';
import { getFile, putFile } from '../../lib/storage.js';
import { Contestant } from '../contestants/contestant.model.js';
import { OutreachProof } from './outreach.model.js';

export const OUTREACH_RULES = { samplePercent: 10, maxImageBytes: 3 * 1024 * 1024, capPerRound: 10, minViewpointWords: 150, points: { SHARE_5: 5, VIEWPOINT_10: 10 } };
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
  imageStored: Boolean(p.imageType),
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
export async function listForReview({ status, roundNo, secondCheck, page, pageSize }) {
  const filter = {};
  // Hàng đợi kiểm tra lần 2: bài đã duyệt, được chọn mẫu, chưa ai kiểm tra.
  if (secondCheck) Object.assign(filter, { status: 'APPROVED', sampled: true, secondCheckedBy: '' });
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
      hasImage: Boolean(p.imageType),
      sampled: p.sampled,
      reviewedBy: p.reviewedBy,
      secondCheckedBy: p.secondCheckedBy,
      contestant: p.contestant
        ? { code: p.contestant.code, nickname: p.contestant.nickname, schoolName: p.contestant.school.name }
        : null,
    })),
  };
}

const MAGIC = [
  ['png', (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['jpg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['webp', (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'],
];
const imageKey = (p) => `proofs/${p._id}.${p.imageType}`;

/** Lưu ảnh chụp bài chia sẻ. Ảnh phải khớp mã băm đã khai lúc nộp, nên không tráo được ảnh khác vào. */
export async function saveProofImage(contestant, id, buffer) {
  const proof = await OutreachProof.findOne({ _id: id, contestant: contestant._id }).catch(() => null);
  if (!proof) throw new HttpError(404, 'PROOF_NOT_FOUND', 'Không có minh chứng này.');
  if (proof.status !== 'PENDING') throw new HttpError(409, 'ALREADY_REVIEWED', 'Minh chứng đã được xử lý, không đổi ảnh được.');
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new HttpError(400, 'IMAGE_REQUIRED', 'Chưa có ảnh. Chỉ nhận ảnh PNG, JPG hoặc WebP.');
  const type = MAGIC.find(([, test]) => test(buffer))?.[0];
  if (!type) throw new HttpError(400, 'BAD_IMAGE', 'Tệp không phải ảnh PNG, JPG hoặc WebP.');
  if (createHash('sha256').update(buffer).digest('hex') !== proof.imageHash) {
    throw new HttpError(400, 'IMAGE_MISMATCH', 'Ảnh tải lên không khớp với ảnh đã khai lúc nộp minh chứng.');
  }
  proof.imageType = type;
  await putFile(imageKey(proof), buffer);
  await proof.save();
  return toOwn(proof);
}

/** Ảnh cho người duyệt xem. */
export async function readProofImage(id) {
  const proof = await OutreachProof.findById(id).catch(() => null);
  const data = proof?.imageType ? await getFile(imageKey(proof)) : null;
  if (!data) throw new HttpError(404, 'IMAGE_NOT_FOUND', 'Minh chứng này không có ảnh trên máy chủ.');
  return { data, contentType: { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[proof.imageType] };
}

// Tách ra để test thay được.
export const sampling = { pick: () => randomInt(100) < OUTREACH_RULES.samplePercent };
const pickSample = () => sampling.pick();

/**
 * Duyệt, từ chối, hoặc hủy điểm khi kiểm tra lần 2. Trả về { before, after, proof } để ghi nhật ký.
 * Điểm cộng thực tế không vượt trần 10 điểm của vòng.
 */
export async function reviewProof(id, action, note, staffEmail) {
  const proof = await OutreachProof.findById(id).catch(() => null);
  if (!proof) throw new HttpError(404, 'PROOF_NOT_FOUND', 'Không có minh chứng này.');
  const before = { status: proof.status, pointsAwarded: proof.pointsAwarded };

  if (action === 'CONFIRM_SECOND_CHECK') {
    if (proof.status !== 'APPROVED') throw new HttpError(409, 'NOT_APPROVED', 'Chỉ kiểm tra lần 2 với minh chứng đã duyệt.');
    if (proof.secondCheckedBy) throw new HttpError(409, 'ALREADY_CHECKED', 'Minh chứng này đã được kiểm tra lần 2.');
    proof.secondCheckedBy = staffEmail;
  } else if (action === 'REVOKE_SECOND_CHECK') {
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
      // Đối soát ngẫu nhiên: 10% bài đã duyệt vào hàng đợi kiểm tra lần 2 của Điều phối.
      proof.sampled = pickSample();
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
