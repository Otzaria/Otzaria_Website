import { createHash } from 'node:crypto';
import { escapeHtml } from '@/lib/email-templates';
import { UPDATE_TOPICS, signupAddress, updateReplyDomain } from './topics';
import { subscriptionToken } from './tokens';

export function buildUpdateNotificationMail({ job, subscription, env = process.env }) {
  const domain = updateReplyDomain(env);
  if (!domain || !env.NEXTAUTH_URL || !env.NEXTAUTH_SECRET) throw new Error('Update mail is not configured');
  const siteUrl = new URL(env.NEXTAUTH_URL).origin;
  const topic = UPDATE_TOPICS[subscription.topic];
  const unsubscribeToken = subscriptionToken(subscription, 'unsubscribe', env.NEXTAUTH_SECRET);
  const removeAddress = `u+${unsubscribeToken}@${domain}`;
  const removeUrl = `${siteUrl}/api/update-notifications/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`;
  let replyTo = removeAddress;
  let subject;
  let body;
  if (job.kind === 'confirmation') {
    replyTo = `c+${subscriptionToken(subscription, 'confirm', env.NEXTAUTH_SECRET)}@${domain}`;
    subject = `אישור הרשמה — ${topic.label} באוצריא`;
    const expires = new Intl.DateTimeFormat('he-IL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem' }).format(new Date(subscription.confirmationExpiresAt));
    body = `התקבלה בקשה לקבל ${topic.label} במייל.\n${topic.description}\n\nלאישור ההרשמה לנושא הזה בלבד, השב להודעה זו עד ${expires} (שעון ישראל). אין צורך לפתוח אתר.\nעד לאישור לא יישלחו עדכונים. אם לא ביקשת להירשם, אפשר להתעלם מההודעה.\n\nכתובת האישור: ${replyTo}`;
  } else if (job.kind === 'welcome') {
    subject = `הרשמתך אושרה — ${topic.label} באוצריא`;
    body = `הרשמתך לקבלת ${topic.label} אושרה.\n${topic.description}\n\nתקבל הודעות על פרסומים חדשים שיזוהו לאחר ההרשמה. ההעדפות שלך בנושאים האחרים לא השתנו.`;
  } else {
    subject = `${job.title} — ${job.version}`;
    const dateLabel = job.topic === 'plugins' ? 'תאריך זיהוי העדכון' : 'תאריך פרסום';
    body = `${job.title}\nגרסה: ${job.version}\n${dateLabel}: ${new Date(job.publishedAt).toISOString().slice(0, 10)}\n\n${job.content}\n\nמקור הפרסום: ${job.sourceUrl}`;
  }
  const footer = `\n\nהסרה מ${topic.label}: שלח הודעה לכתובת ${removeAddress}\nאו השתמש בקישור: ${removeUrl}\n${job.kind === 'confirmation' ? '' : 'גם תשובה להודעה זו מסירה את הרשמתך לנושא הזה בלבד.\n'}להרשמה לנושא נוסף, שלח מייל לכתובת המתאימה ואשר את ההרשמה בתשובה:\n${Object.entries(UPDATE_TOPICS).map(([key, value]) => `${value.label}: ${signupAddress(key, domain)}`).join('\n')}`;
  const text = body + footer;
  const digest = createHash('sha256').update(`${job.eventKey}:${subscription._id}:${subscription.nonce}`).digest('hex');
  return {
    from: { name: 'עדכוני אוצריא', address: env.SMTP_FROM },
    to: subscription.email, replyTo,
    subject: subject.replace(/[\r\n]/g, ' ').slice(0, 200),
    messageId: `<update-${digest}@${domain}>`,
    headers: {
      'Auto-Submitted': 'auto-generated',
      'List-ID': `${topic.label} <${subscription.topic}.updates.${domain}>`,
      'List-Unsubscribe': `<mailto:${removeAddress}>, <${removeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    text,
    // ללא תמונות מרוחקות או HTML מהמפרסם. כל המידע נמצא גם ב-text/plain.
    html: `<div dir="rtl" lang="he" style="font-family:Arial,sans-serif;max-width:680px;margin:auto;line-height:1.7;color:#222;overflow-wrap:anywhere"><h1 style="font-size:24px">${escapeHtml(subject)}</h1><div style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(body)}</div><hr><div style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px">${escapeHtml(footer)}</div></div>`,
  };
}
