import mongoose from 'mongoose';

/**
 * קובץ שצורף לשיחת AI. הבתים עצמם ב-GridFS (gridfs-service.js); נשמרים לצמיתות יחד עם השיחה.
 * הקובץ מוגש רק דרך /api/ai/attachments/[id], שבודק hasAiChatAccess.
 * extractedText — טקסט שחולץ בשרת (DOCX / TXT), כדי לא לפענח שוב בכל בקשה. PDF ותמונות נשלחים למודל כמו שהם.
 */
const AiAttachmentSchema = new mongoose.Schema({
  conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiConversation', default: null },
  messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiMessage', default: null },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  uploadedByName: String,
  filename: { type: String, required: true },
  contentType: { type: String, required: true },
  kind: { type: String, enum: ['pdf', 'docx', 'text', 'image'], required: true },
  size: { type: Number, required: true },
  gridfsId: { type: mongoose.Schema.Types.ObjectId, required: true },
  fileStorageId: { type: mongoose.Schema.Types.ObjectId, ref: 'FileStorage' },
  sha256: String,
  extractedText: { type: String, default: null },
}, { timestamps: true });

AiAttachmentSchema.index({ conversationId: 1 });

const AiAttachment = mongoose.models.AiAttachment || mongoose.model('AiAttachment', AiAttachmentSchema);

export default AiAttachment;
