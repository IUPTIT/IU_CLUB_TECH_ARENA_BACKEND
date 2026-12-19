import mongoose from 'mongoose';

/** Mã thao tác theo tài liệu bàn giao 05 (bảng audit_logs), thêm các thao tác riêng của cổng này. */
export const AUDIT_ACTIONS = [
  'EXTEND_TIME',
  'LOCK_GATE',
  'OPEN_GATE',
  'SWITCH_BACKUP',
  'UPDATE_SCHEDULE',
  'REJUDGE',
  'ARTICLE4_BONUS_6',
  'APPROVE_CONSENT',
  'REJECT_CONSENT',
  'APPROVE_SHARE',
  'REJECT_SHARE',
  'REVOKE_SHARE',
  'CONFIRM_SHARE',
  'MERGE_SCHOOL',
  'SESSION_KICK',
  'PUBLISH_BXH',
  'DELETE_EXPIRED_UNDER16',
  'SAVE_PROBLEM',
  'VERIFY_PROBLEM',
  'LOCK_PROBLEM',
  'DELETE_PROBLEM',
  'EXPORT_DATA',
  'BACKUP_DATA',
  'ISSUE_CERTIFICATES',
  'RESOLVE_APPEAL',
  'MANUAL_ZALO_VERIFY',
];

const auditSchema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, default: null },
    actorEmail: { type: String, required: true },
    actorRole: { type: String, required: true },
    action: { type: String, enum: AUDIT_ACTIONS, required: true, index: true },
    targetType: { type: String, required: true },
    targetId: { type: String, required: true },
    reason: { type: String, required: true },
    before: { type: mongoose.Schema.Types.Mixed, default: null },
    after: { type: mongoose.Schema.Types.Mixed, default: null },
    ip: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
auditSchema.index({ createdAt: -1 });

// Nhật ký chỉ ghi thêm: chặn mọi đường sửa và xóa qua model.
const READ_ONLY = () => {
  throw new Error('Nhật ký hệ thống chỉ ghi thêm, không sửa và không xóa.');
};
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete']) {
  auditSchema.pre(op, READ_ONLY);
}
auditSchema.pre('save', function () {
  if (!this.isNew) READ_ONLY();
});

export const AuditLog = mongoose.model('AuditLog', auditSchema);

/** Ghi một dòng nhật ký. Mọi thao tác quản trị đều phải có lý do. */
export function writeAudit(req, { action, targetType, targetId, reason, before = null, after = null }) {
  return AuditLog.create({
    actorId: req.staff._id,
    actorEmail: req.staff.email,
    actorRole: req.staffRole,
    action,
    targetType,
    targetId: String(targetId),
    reason,
    before,
    after,
    ip: req.ip ?? '',
  });
}
