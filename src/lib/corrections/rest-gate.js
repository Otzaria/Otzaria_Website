/**
 * שער שבת/יו"ט של ה-API של שירות הבדיקה (משיכה) — אופליין ונכשל-סגור. משתמש באותם חלונות מנוחה של
 * pageProof/lease.js (מהשקיעה בערב שבת/חג עד צאת הכוכבים במוצאי שבת/חג בירושלים — הזמנים שלפיהם Hebcal
 * חוסם את האתר, מחושבים מקומית ב-kosher-zmanim), שגם מועד המיצוי נספר מחוצה להם. אינו תלוי ברשת או ב-Hebcal
 * ואינו נעקף ב-User-Agent (בניגוד לשער ה-proxy, שנשאר בנוסף).
 */
import { restWindows } from '../pageProof/lease.js';
import { retryUntil, unknownRetry } from '../shabbat-retry.js';

const HOUR_MS = 3_600_000;
// Retry-After/retryAt: עד סוף החלון — שניות שלמות, לפחות דקה ובלי תקרה (shabbat-retry.js). לוח שנה שזורק — שעה.

/**
 * @param {{windows?:Function}} [opts] לבדיקות בלבד
 * @returns {{closed:false} | {closed:true, retryAfter:number, retryAt:Date}}
 */
export function restGate(now = new Date(), { windows = restWindows } = {}) {
  const t = now.getTime();
  try {
    const w = windows(t - 24 * HOUR_MS, t + 24 * HOUR_MS).find(([s, e]) => t >= s && t < e);
    return w ? { closed: true, ...retryUntil(w[1], t) } : { closed: false };
  } catch {
    // לוח השנה של Intl השתנה (lease.js זורק): סגור, כמו בשבת.
    return { closed: true, ...unknownRetry(t) };
  }
}

/**
 * חלון מנוחה שמתחיל בתוך withinMs הקרובים (lease שיחצה אותו לא יוכל להסתיים), או null. retryAfter/retryAt — עד סופו.
 * @returns {{start:Date, end:Date, retryAfter:number, retryAt:Date} | null}
 */
export function restWindowAhead(now, withinMs, { windows = restWindows } = {}) {
  const t = now.getTime();
  try {
    const w = windows(t, t + withinMs).find(([s]) => s > t && s <= t + withinMs);
    return w ? { start: new Date(w[0]), end: new Date(w[1]), ...retryUntil(w[1], t) } : null;
  } catch {
    return { start: now, end: new Date(t + HOUR_MS), ...unknownRetry(t) };
  }
}
