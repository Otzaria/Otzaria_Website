import mongoose from 'mongoose';

/**
 * הגדרות מערכת ה-AI — מסמך יחיד (key: 'main'). נקרא ונכתב רק דרך lib/ai/settings.js.
 *
 * apiKeyEncrypted — מפתח Anthropic API מוצפן (AES-256-GCM, lib/ai/secrets.js) במפתח מ-env (AI_SECRETS_KEY).
 * המפתח לא יוצא מהשרת: ה-API של הניהול מחזיר רק apiKeyHint (4 התווים האחרונים).
 * adminApiKeyEncrypted — אופציונלי: מפתח Admin API (sk-ant-admin...) לקריאת נתוני עלות מ-Anthropic.
 */
const ModelEntrySchema = new mongoose.Schema({
  id: { type: String, required: true },
  label: { type: String, required: true },
  enabled: { type: Boolean, default: true },
  effort: { type: String, enum: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' },
  // מחירון לכל מיליון טוקנים (דולר) — למודל שאינו במחירון המובנה
  inputPrice: { type: Number, default: null },
  outputPrice: { type: Number, default: null },
}, { _id: false });

const AiSettingsSchema = new mongoose.Schema({
  key: { type: String, default: 'main', unique: true },
  apiKeyEncrypted: { type: String, default: null },
  apiKeyHint: { type: String, default: null },
  apiKeyUpdatedAt: { type: Date, default: null },
  apiKeyUpdatedByName: { type: String, default: null },
  adminApiKeyEncrypted: { type: String, default: null },
  adminApiKeyHint: { type: String, default: null },
  lastConnectionCheck: {
    ok: { type: Boolean, default: null },
    at: { type: Date, default: null },
    message: { type: String, default: null },
  },
  defaultModel: { type: String, default: 'claude-opus-5-5' },
  models: { type: [ModelEntrySchema], default: undefined },
  webTools: { type: Boolean, default: true },
  githubTools: { type: Boolean, default: true },
  defaultSessionLimitUsd: { type: Number, default: 2, min: 0 },
  defaultWeeklyLimitUsd: { type: Number, default: 10, min: 0 },
  // תקרת הוצאה חודשית כוללת (כל המשתמשים יחד); 0 = ללא תקרה
  monthlyBudgetUsd: { type: Number, default: 100, min: 0 },
  // מאגרים פרטיים של הארגון שה-AI רשאי לקרוא ולכתוב בהם (ציבוריים — תמיד)
  privateRepoAllowlist: { type: [String], default: [] },
  // הוראות נוספות להנחיית המערכת (מנהל)
  extraInstructions: { type: String, default: '', maxlength: 8000 },
}, { timestamps: true });

const AiSettings = mongoose.models.AiSettings || mongoose.model('AiSettings', AiSettingsSchema);

export default AiSettings;
