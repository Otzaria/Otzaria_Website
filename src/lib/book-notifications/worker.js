// תור ההודעות על ספרים חדשים (issue #306).
//
// לפני כן "הצג ושלח הודעה" שלח את כל המיילים (מאות) בתוך בקשת ה-HTTP: nginx ניתק אחרי 60
// שניות (504, "השרת לא עונה"), המנהל לחץ שוב — וכל לחיצה שלחה את כל הרשימה מחדש, עד שספק
// המייל חסם את החשבון ("short-term recipient limit"), כולל מיילים אחרים של האתר.
//
// עכשיו:
//  1. הבקשה רק מכניסה לתור (enqueueBookNotification) — רשומה אחת לכל ספר, אינדקס ייחודי,
//     כך שלחיצה חוזרת / ניסיון חוזר לא שולחים שוב.
//  2. השליחה במנות קטנות עם מרווח (processDueBatch), וכשהספק מגביל — עוצרים ומחכים.
//  3. ההמשך: טיימר בתהליך (scheduleBookNotifications) + cron כרשת ביטחון אחרי הפעלה מחדש
//     (/api/cron/book-notifications). לא שולחים בשבת וביום טוב.
import dbConnect from '@/lib/db';
import BookNotification from '@/models/BookNotification';
import MailingList from '@/models/MailingList';
import User from '@/models/User';
import { buildBookNotificationMail } from '@/lib/emailService';
import { createMailingQueue } from '@/lib/mailing/queue';
import { uniqueEmails } from './policy';

const LIST_NAME = 'new_books_subscribers';
const LOG = '[book-notifications]';

/** הכתובות שרשומות כרגע לרשימה ושייכות למשתמש מאומת. אם only נתון — רק מתוכן. */
async function subscribedEmails(only) {
  const list = await MailingList.findOne({ listName: LIST_NAME }).select('emails').lean();
  let emails = uniqueEmails(list?.emails);
  if (only) {
    const wanted = new Set(only);
    emails = emails.filter((e) => wanted.has(e));
  }
  if (emails.length === 0) return [];
  const users = await User.find({ email: { $in: emails }, isVerified: true }).select('email').lean();
  const verified = new Set(users.map((u) => u.email));
  return emails.filter((e) => verified.has(e));
}

/**
 * מכניס לתור הודעה על הספר — פעם אחת לכל ספר.
 * @returns {Promise<{ status: 'queued' | 'already_queued' | 'already_sent' | 'no_subscribers', total: number }>}
 */
export async function enqueueBookNotification(book, { requestedBy } = {}) {
  await dbConnect();
  const existing = await BookNotification.findOne({ book: book._id }).select('status total').lean();
  if (existing) return { status: existing.status === 'queued' ? 'already_queued' : 'already_sent', total: existing.total };

  const recipients = await subscribedEmails();
  if (recipients.length === 0) return { status: 'no_subscribers', total: 0 };

  try {
    await BookNotification.create({
      book: book._id,
      bookName: book.name,
      bookSlug: book.slug,
      requestedBy,
      pending: recipients,
      total: recipients.length,
    });
  } catch (err) {
    // שתי בקשות במקביל — השנייה נתקלת באינדקס הייחודי
    if (err?.code === 11000) return { status: 'already_queued', total: recipients.length };
    throw err;
  }
  console.log(`${LOG} queued book=${book._id} recipients=${recipients.length}`);
  return { status: 'queued', total: recipients.length };
}

const queue = createMailingQueue({
  Model: BookNotification,
  subscribedEmails: (_job, emails) => subscribedEmails(emails),
  buildMail: (job, email) => buildBookNotificationMail({ email, bookName: job.bookName, bookSlug: job.bookSlug }),
  log: LOG,
});

export const processDueBatch = queue.processDueBatch;
export const runBookNotifications = queue.run;
