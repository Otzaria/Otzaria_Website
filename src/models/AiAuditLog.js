import mongoose from 'mongoose';

/**
 * יומן הפעולות של מערכת ה-AI (נכתב דרך lib/ai/audit.js; גלוי למנהל כללי בלבד).
 * אין מחיקה ואין עדכון של רשומה.
 */
export const AI_AUDIT_ACTIONS = [
  'conversation.create',
  'message.send',
  'conversation.rename',
  'conversation.fork',
  'conversation.export',
  'github.approve',
  'github.reject',
  'limits.update',
  'settings.provider',
  'settings.models',
  'settings.general',
  'settings.repos',
];

const AiAuditLogSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  userName: String,
  action: { type: String, enum: AI_AUDIT_ACTIONS, required: true },
  conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiConversation', default: null },
  details: { type: mongoose.Schema.Types.Mixed, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });

AiAuditLogSchema.index({ createdAt: -1 });
AiAuditLogSchema.index({ action: 1, createdAt: -1 });

const AiAuditLog = mongoose.models.AiAuditLog || mongoose.model('AiAuditLog', AiAuditLogSchema);

export default AiAuditLog;
