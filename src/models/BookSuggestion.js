import mongoose from 'mongoose';
// נתיב יחסי (לא '@/') — כדי שהמודל ייטען גם בבדיקות node:test
import { CLARITY_OPTIONS, SCRIPT_OPTIONS, STATUSES } from '../lib/bookSuggestions/rules.js';

// הצעה של משתמש להוסיף ספר לספרייה (הטופס ב-/library/books). הכללים: src/lib/bookSuggestions/rules.js.
const replySchema = new mongoose.Schema(
  {
    text: { type: String, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, default: '' },
    at: { type: Date, required: true },
  },
  { _id: false }
);

const BookSuggestionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    userName: { type: String, default: '' },

    bookName: { type: String, required: true },
    authorEra: { type: String, required: true },
    link: { type: String, required: true },
    // תוצאת הבדיקה בזמן השליחה (linkCheck.js); קישור שבוודאות לא קיים לא נשמר כלל
    linkStatus: { type: String, enum: ['ok', 'unverified'], required: true },
    confirmedNew: { type: Boolean, required: true },
    pagesCommitment: { type: Number, required: true },
    clarity: { type: String, enum: CLARITY_OPTIONS.map((o) => o.value), required: true },
    scriptType: { type: String, enum: SCRIPT_OPTIONS.map((o) => o.value), required: true },
    textStreams: { type: Number, required: true },
    // המציע ביקש לקבל את תשובת המנהלים גם במייל
    notifyByEmail: { type: Boolean, default: false },

    status: { type: String, enum: STATUSES, default: 'pending' },
    decidedByName: { type: String, default: '' },
    decidedAt: { type: Date, default: null },
    replies: { type: [replySchema], default: [] },
    // "תשובה חדשה" באזור האישי: מנהל עדכן אחרי הפעם האחרונה שהמציע ראה
    adminUpdatedAt: { type: Date, default: null },
    userSeenAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// רשימת הניהול ומונה הסרגל
BookSuggestionSchema.index({ status: 1, createdAt: -1, _id: -1 });
// "ההצעות שלי", מגבלת הקצב ואיתור הצעה כפולה
BookSuggestionSchema.index({ user: 1, createdAt: -1 });

export default mongoose.models.BookSuggestion || mongoose.model('BookSuggestion', BookSuggestionSchema);
