import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  revision: String,
  initializedAt: Date,
  leaseUntil: { type: Date, default: null },
  leaseToken: String,
}, { timestamps: true });

export default mongoose.models.UpdateSource || mongoose.model('UpdateSource', schema);
