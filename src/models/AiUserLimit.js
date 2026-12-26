import mongoose from 'mongoose';

/**
 * מכסות AI אישיות. משתמש בלי רשומה — מכסות ברירת המחדל מההגדרות (AiSettings).
 * sessionLimitUsd / weeklyLimitUsd: null = ברירת המחדל. המכסה נמדדת בעלות משוערת, ומוצגת למשתמש באחוזים.
 *
 * sessionStart / weekStart — תחילת החלון הנוכחי (5 שעות / 7 ימים): החלון נפתח בבקשה הראשונה אחרי שהקודם
 * נגמר, ומתאפס בסופו — כמו "Current session" / "Current week" של Claude (lib/ai/quota.js).
 */
const AiUserLimitSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  sessionLimitUsd: { type: Number, default: null, min: 0 },
  weeklyLimitUsd: { type: Number, default: null, min: 0 },
  blocked: { type: Boolean, default: false },
  note: { type: String, default: '' },
  sessionStart: { type: Date, default: null },
  weekStart: { type: Date, default: null },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

const AiUserLimit = mongoose.models.AiUserLimit || mongoose.model('AiUserLimit', AiUserLimitSchema);

export default AiUserLimit;
