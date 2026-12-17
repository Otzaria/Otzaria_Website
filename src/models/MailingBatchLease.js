import mongoose from 'mongoose';

// תורי הספרים והעדכונים משתמשים באותו חשבון SMTP ובאותה מכסת מנות.
const schema = new mongoose.Schema({
  _id: { type: String, default: 'mailing_list' },
  leaseUntil: { type: Date, default: null },
  leaseToken: String,
  nextAttemptAt: { type: Date, default: () => new Date(0) },
});

export default mongoose.models.MailingBatchLease || mongoose.model('MailingBatchLease', schema);
