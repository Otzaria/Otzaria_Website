/**
 * שעון בדיקה מבוקר לבדיקות שמירה וניקוי: ההחלטות (168 שעות מסגירה, ניסיון חוזר, נעילות) נקבעות לפי השעון שמוזרק
 * לקוד (`now` / `clock`), לא לפי התאריך של המחשב. כך תוצאת הבדיקה זהה בכל יום ובכל מכונה, והמדיניות האמיתית
 * (PAYLOAD_RETENTION_MS ב-retention.js) אינה משתנה: הבדיקות מייבאות אותה ולא מעתיקות את הערך.
 */
export const TEST_CLOCK_START = '2026-11-05T12:00:00.000Z';

/** @param {string|number|Date} [start] */
export function createTestClock(start = TEST_CLOCK_START) {
  let current = new Date(start).getTime();
  return {
    /** עותק חדש בכל קריאה: קוד שמשנה את התאריך שקיבל לא משפיע על השעון */
    now: () => new Date(current),
    set(value) { current = new Date(value).getTime(); },
    advance(ms) { current += ms; },
  };
}
