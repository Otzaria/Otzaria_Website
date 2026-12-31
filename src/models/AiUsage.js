import mongoose from 'mongoose';

/**
 * רשומת צריכה לכל קריאה ל-Claude API (כל סבב בלולאת הכלים — רשומה). מקור האמת למכסות ולסטטיסטיקה.
 * costUsd — עלות משוערת לפי מחירון המודלים (lib/ai/models.js), לא חיוב בפועל.
 * purpose — chat (תשובה בשיחה) או title (יצירת כותרת אוטומטית).
 */
const AiUsageSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  userName: String,
  conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiConversation', default: null },
  messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiMessage', default: null },
  model: { type: String, required: true },
  purpose: { type: String, enum: ['chat', 'title'], default: 'chat' },
  inputTokens: { type: Number, default: 0 },
  outputTokens: { type: Number, default: 0 },
  cacheReadTokens: { type: Number, default: 0 },
  cacheWriteTokens: { type: Number, default: 0 },
  webSearches: { type: Number, default: 0 },
  costUsd: { type: Number, default: 0 },
}, { timestamps: { createdAt: true, updatedAt: false } });

AiUsageSchema.index({ userId: 1, createdAt: -1 });
AiUsageSchema.index({ createdAt: -1 });

const AiUsage = mongoose.models.AiUsage || mongoose.model('AiUsage', AiUsageSchema);

export default AiUsage;
