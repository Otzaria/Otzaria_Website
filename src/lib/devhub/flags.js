/**
 * מתגי אזור המפתחים (/library/developers). טהור — מקבל את env כדי שיהיה ניתן לבדיקה.
 *
 * DEVELOPER_HUB_ENABLED — המתג הראשי. כבוי כברירת מחדל (גם כשלא מוגדר); רק 1/true מפעיל.
 * כבוי = כל /library/developers/** מחזיר 404, והקישור בתפריט החשבון לא מוצג.
 * הקישור בתפריט נקבע בזמן הבנייה (next.config.ts → DEVELOPER_HUB_NAV), כי תפריט החשבון הוא רכיב לקוח;
 * שינוי המתג בלי בנייה מחדש משנה רק את הדפים (404), לא את הקישור.
 */
const on = (v) => v === '1' || String(v).toLowerCase() === 'true'

export function isDevhubEnabled(env = process.env) {
  return on(env.DEVELOPER_HUB_ENABLED)
}
