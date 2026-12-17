/**
 * scheduledOutage — השבתה מתוזמנת חד-פעמית של האתר (והפורום — ראו docs/scheduled-outage.md).
 *
 * חלון אחד, לפי שעון ירושלים. כל הלוגיקה והכיתוב כאן; src/proxy.js רק שואל "האם עכשיו בחלון".
 * להסרה אחרי האירוע: מוחקים את הקובץ הזה, את scheduledOutagePage.js, את הבדיקות, את public/outage/ ואת
 * החיבורים ב-src/proxy.js וב-src/lib/servicePlugins/http.js (חיפוש: scheduledOutage).
 * הבדיקות: src/lib/scheduledOutage.test.mjs
 */

export const OUTAGE_WINDOW = Object.freeze({
  timeZone: 'Asia/Jerusalem',
  date: '2026-12-17',
  from: '21:00',
  to: '22:30',
});

const MIN_RETRY_SECONDS = 60;

/** הרגע בשעון ירושלים: { date: 'YYYY-MM-DD', minutes: דקות מחצות, seconds: שניות בתוך הדקה }. */
function jerusalemClock(now) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: OUTAGE_WINDOW.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    seconds: Number(get('second')),
  };
}

const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/**
 * האם עכשיו בתוך חלון ההשבתה (מהתחלה כולל, עד הסוף לא כולל).
 * @returns {null | {retryAfter:number, retryAt:Date}} null — מחוץ לחלון; אחרת Retry-After (שניות שלמות, לפחות דקה) ו-retryAt.
 */
export function scheduledOutage(now = new Date()) {
  const clock = jerusalemClock(now);
  if (clock.date !== OUTAGE_WINDOW.date) return null;
  const start = toMinutes(OUTAGE_WINDOW.from);
  const end = toMinutes(OUTAGE_WINDOW.to);
  if (clock.minutes < start || clock.minutes >= end) return null;
  const remaining = (end - clock.minutes) * 60 - clock.seconds;
  const retryAfter = Math.max(MIN_RETRY_SECONDS, remaining);
  return { retryAfter, retryAt: new Date(now.getTime() + retryAfter * 1000) };
}

export const OUTAGE_API_MESSAGE =
  'האתר מושבת זמנית מ-21:00 עד 22:30 בהזדהות עם חבורת "אום אני חומה"';

/** תשובת JSON ל-API בזמן ההשבתה. */
export function outageJsonResponse(outage) {
  return Response.json(
    { error: 'scheduled_outage', message: OUTAGE_API_MESSAGE, retryAt: outage.retryAt.toISOString() },
    {
      status: 503,
      headers: { 'cache-control': 'no-store, must-revalidate', 'retry-after': String(outage.retryAfter) },
    },
  );
}
