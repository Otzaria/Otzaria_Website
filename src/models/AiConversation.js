import mongoose from 'mongoose';

/**
 * שיחת צ'אט AI. כל השיחות משותפות לכל המורשים (hasAiChatAccess) — אין כאן שדה בעלות שמגביל גישה.
 * אין מחיקה: אין ראוט מחיקה, וגם אין כאן שום עזר מחיקה (ראו docs/ai-chat/README.md).
 *
 * activeRun — הנעילה של "תשובת AI אחת בכל פעם בכל שיחה": נלקחת באטומיות (findOneAndUpdate עם תנאי)
 * ומשתחררת בסוף הריצה; ריצה שה-heartbeat שלה ישן (תהליך שנפל) נחשבת פנויה (lib/ai/runLock.js).
 */
const ActiveRunSchema = new mongoose.Schema({
  runId: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  userName: String,
  startedAt: Date,
  heartbeatAt: Date,
  stopRequested: { type: Boolean, default: false },
}, { _id: false });

const AiConversationSchema = new mongoose.Schema({
  title: { type: String, default: 'שיחה חדשה', trim: true, maxlength: 200 },
  // auto — נוצרה אוטומטית מהתוכן; manual — שונתה ביד; pending — עוד לא נוצרה
  titleSource: { type: String, enum: ['pending', 'auto', 'manual'], default: 'pending' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  createdByName: { type: String, required: true },
  // הסתעפות: השיחה המקורית וההודעה שעד אליה (כולל) הועתקה ההיסטוריה
  forkedFrom: {
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiConversation', default: null },
    messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiMessage', default: null },
    title: { type: String, default: null },
  },
  forkCount: { type: Number, default: 0 },
  messageCount: { type: Number, default: 0 },
  // המספר הסידורי הבא להודעה (seq) — מוקצה באטומיות ב-$inc
  nextSeq: { type: Number, default: 0 },
  lastMessageAt: { type: Date, default: Date.now },
  lastModel: { type: String, default: null },
  activeRun: { type: ActiveRunSchema, default: null },
  // ה-container של כלי הרשת בצד Anthropic (סינון דינמי של חיפוש/קריאת דפים): נשלח שוב בבקשות הבאות
  // כל עוד לא פג, כדי שתור שהושהה (pause_turn) ימשיך באותו container
  container: {
    id: { type: String, default: null },
    expiresAt: { type: Date, default: null },
  },
}, { timestamps: true });

AiConversationSchema.index({ lastMessageAt: -1 });
AiConversationSchema.index({ 'forkedFrom.conversationId': 1 });

const AiConversation = mongoose.models.AiConversation || mongoose.model('AiConversation', AiConversationSchema);

export default AiConversation;
