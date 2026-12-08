import mongoose from 'mongoose';

// הסכמה מפורשת לכל נושא; אין העתקה מ-MailingList או ממשתמשי האתר.
const schema = new mongoose.Schema({
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
  topic: { type: String, enum: ['software', 'library', 'plugins'], required: true },
  state: { type: String, enum: ['pending', 'active', 'unsubscribed'], default: 'pending' },
  nonce: { type: String, required: true },
  requestKey: String,
  requestedAt: { type: Date, required: true },
  confirmationExpiresAt: { type: Date, required: true },
  confirmedAt: { type: Date, default: null },
  unsubscribedAt: { type: Date, default: null },
}, { timestamps: true });

schema.index({ email: 1, topic: 1 }, { unique: true });
schema.index({ topic: 1, state: 1, confirmedAt: 1 });
export default mongoose.models.UpdateSubscription || mongoose.model('UpdateSubscription', schema);
