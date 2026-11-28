/**
 * shabbat-retry — מתי לחזור אחרי 503 של שבת/יו"ט: Retry-After (שניות שלמות) ו-retryAt (רגע, ISO UTC בגוף התשובה)
 * עד סוף חלון המנוחה הנוכחי.
 *
 * החלונות — src/lib/pageProof/lease.js: מהשקיעה בערב שבת/חג עד צאת הכוכבים (8.5°) במוצאי שבת/חג, בירושלים,
 * מחושבים מקומית ב-kosher-zmanim. אלה הזמנים של isAssurBemlacha ב-Hebcal, שלפיהם ה-proxy חוסם את האתר.
 *
 * לפחות דקה ובלי תקרה: לקוח שמכבד את התשובה חוזר בדיוק בצאת השבת, ולא פונה כל שעה במשך כל השבת. הלקוחות עצמם
 * רשאים לחתוך (שירות ה-OCR חותך לשעה, המתווך של תוספי השירות ליממה).
 * הבדיקות: src/lib/shabbat-retry.test.mjs
 */
import { restWindows } from './pageProof/lease.js';

export const MIN_RETRY_SECONDS = 60;
// סוף החלון אינו ידוע (לוח השנה של lease.js זורק, או ש-Hebcal חוסם רחוק מכל חלון): שעה, כמו לפני שהיה ידוע.
export const UNKNOWN_RETRY_SECONDS = 3600;
// ה-proxy מחליט לפי Hebcal ושומר את תשובתו עד דקה (וגם Hebcal שומר אותה אצלו), ולכן עשוי לחסום עוד דקה-שתיים
// אחרי צאת הכוכבים; בשקיעה Hebcal עשוי להקדים בשנייה-שתיים. חלון שקרוב עד כדי כך לרגע החסימה — הוא החלון הנוכחי.
export const HEBCAL_SLACK_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/**
 * עד endMs: Retry-After — השניות עד אליו, מעוגלות למעלה ולא פחות מדקה. retryAt — endMs עצמו; בדקה האחרונה (או
 * אחרי הסוף, כשה-proxy עוד חוסם) — עכשיו ועוד דקה, כמו הכותרת, כדי שלקוח לא יחזור מיד בלולאה.
 * @returns {{retryAfter:number, retryAt:Date}}
 */
export function retryUntil(endMs, nowMs) {
  const retryAfter = Math.max(MIN_RETRY_SECONDS, Math.ceil((endMs - nowMs) / 1000));
  return { retryAfter, retryAt: new Date(Math.max(endMs, nowMs + MIN_RETRY_SECONDS * 1000)) };
}

/** כשסוף החלון אינו ידוע. */
export const unknownRetry = (nowMs) => ({ retryAfter: UNKNOWN_RETRY_SECONDS, retryAt: new Date(nowMs + UNKNOWN_RETRY_SECONDS * 1000) });

/**
 * לחסימה שההחלטה עליה באה מ-Hebcal (ה-proxy, וראוט ההעלאה של תוספי השירות שמוחרג ממנו): עד סוף חלון המנוחה שהרגע
 * בתוכו — או החלון הסמוך, כש-Hebcal מקדים אותו או מאחר אחריו בדקות ספורות (HEBCAL_SLACK_MS). אינו זורק.
 * @param {{windows?:Function}} [opts] לבדיקות בלבד
 * @returns {{retryAfter:number, retryAt:Date}}
 */
export function shabbatRetry(now = new Date(), { windows = restWindows } = {}) {
  const t = now.getTime();
  try {
    const w = windows(t - DAY_MS, t + DAY_MS).find(([s, e]) => t >= s - HEBCAL_SLACK_MS && t < e + HEBCAL_SLACK_MS);
    return w ? retryUntil(w[1], t) : unknownRetry(t);
  } catch {
    return unknownRetry(t);
  }
}
