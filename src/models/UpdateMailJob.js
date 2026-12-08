import mongoose from 'mongoose';

// אוסף נפרד: אינדקס book הייחודי בתור הספרים הקיים נשאר ללא שינוי.
const schema = new mongoose.Schema({
  eventKey: { type: String, required: true, unique: true },
  kind: { type: String, enum: ['publication', 'confirmation', 'welcome'], required: true },
  topic: { type: String, enum: ['software', 'library', 'plugins'], required: true },
  title: String,
  version: String,
  content: String,
  sourceUrl: String,
  sourceKey: String,
  publishedAt: Date,
  subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'UpdateSubscription' },
  nonce: String,
  status: { type: String, enum: ['queued', 'done', 'failed'], default: 'queued' },
  pending: [String],
  total: { type: Number, default: 0 },
  sentCount: { type: Number, default: 0 },
  failedCount: { type: Number, default: 0 },
  skippedCount: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  leaseUntil: { type: Date, default: null },
  deferrals: { type: Number, default: 0 },
  lastError: String,
  completedAt: Date,
}, { timestamps: true });

schema.index({ status: 1, nextAttemptAt: 1 });
export default mongoose.models.UpdateMailJob || mongoose.model('UpdateMailJob', schema);
