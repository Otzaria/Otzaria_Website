import mongoose from 'mongoose';

/**
 * הודעה בשיחת AI. סדר ההודעות — seq (ייחודי בתוך השיחה), לא createdAt: שתי הודעות באותה מילישנייה.
 *
 * kind:
 *   user          — הודעה של אדם (userId/userName). content לא נשמר: הבלוקים נבנים בכל בקשה מ-text ומהקבצים.
 *   assistant     — תשובת המודל. content = מערך בלוקי ה-API כמו שהתקבלו (thinking עם חתימה, tool_use,
 *                   compaction, fallback...) — חוזרים ל-API כמו שהם. text — רק הטקסט, לתצוגה ולחיפוש.
 *   tool_results  — תור "user" של ה-API עם תוצאות הכלים (content = בלוקי tool_result). מוצג כחלק מפעילות הכלים.
 *
 * actions — פעולות כתיבה לגיטהאב שממתינות לאישור (או שהוחלט עליהן) מתוך הודעת assistant.
 * אין מחיקה ואין עריכה של הודעה קיימת: עריכה = הסתעפות חדשה (lib/ai/fork.js).
 */
const ActionSchema = new mongoose.Schema({
  toolUseId: { type: String, required: true },
  name: { type: String, required: true },
  input: { type: mongoose.Schema.Types.Mixed },
  // תצוגה מקדימה שחושבה בשרת: מאגר, ענף, קבצים ו-diff
  preview: { type: mongoose.Schema.Types.Mixed },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'done', 'failed'], default: 'pending' },
  result: { type: mongoose.Schema.Types.Mixed },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  decidedByName: String,
  decidedAt: Date,
}, { _id: false });

const UsageSchema = new mongoose.Schema({
  inputTokens: { type: Number, default: 0 },
  outputTokens: { type: Number, default: 0 },
  cacheReadTokens: { type: Number, default: 0 },
  cacheWriteTokens: { type: Number, default: 0 },
  webSearches: { type: Number, default: 0 },
  costUsd: { type: Number, default: 0 },
}, { _id: false });

const AiMessageSchema = new mongoose.Schema({
  conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiConversation', required: true },
  seq: { type: Number, required: true },
  kind: { type: String, enum: ['user', 'assistant', 'tool_results'], required: true },
  // השולח (user), או מי שביקש את התשובה (assistant / tool_results)
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  userName: { type: String },
  text: { type: String, default: '' },
  content: { type: mongoose.Schema.Types.Mixed, default: null },
  attachments: [{ type: mongoose.Schema.Types.ObjectId, ref: 'AiAttachment' }],
  model: { type: String, default: null },
  status: {
    type: String,
    enum: ['streaming', 'complete', 'error', 'stopped', 'awaiting_approval'],
    default: 'complete',
  },
  stopReason: { type: String, default: null },
  error: { type: String, default: null },
  actions: { type: [ActionSchema], default: undefined },
  // תוצאות של כלי קריאה מאותו תור, שמחכות עד שכל פעולות הכתיבה יוכרעו (כל התוצאות חוזרות למודל יחד)
  toolResultsDraft: { type: mongoose.Schema.Types.Mixed, default: undefined },
  usage: { type: UsageSchema, default: undefined },
  runId: { type: String, default: null },
  // מניעת שליחה כפולה: אותו clientRequestId באותה שיחה — אותה הודעה
  clientRequestId: { type: String, default: null },
  // הועתקה מהשיחה המקורית בהסתעפות (המקור — לניווט)
  copiedFrom: { type: mongoose.Schema.Types.ObjectId, ref: 'AiMessage', default: null },
}, { timestamps: true });

AiMessageSchema.index({ conversationId: 1, seq: 1 }, { unique: true });
AiMessageSchema.index(
  { conversationId: 1, clientRequestId: 1 },
  { unique: true, partialFilterExpression: { clientRequestId: { $type: 'string' } } }
);
AiMessageSchema.index({ conversationId: 1, updatedAt: 1 });
// סטטיסטיקת הניהול: ספירת הודעות לפי סוג בתקופה (adminStore.js)
AiMessageSchema.index({ kind: 1, createdAt: 1 });

const AiMessage = mongoose.models.AiMessage || mongoose.model('AiMessage', AiMessageSchema);

export default AiMessage;
