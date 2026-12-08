// זמן-התפיסה של עמוד בהגהת-עמודים — בלי שבת וחג. לוגיקה טהורה (בלי מסד ובלי DOM),
// משותפת לתפיסה, לחידוש בפתיחה בעורך ולהחזרת עמוד למתנדב שביקש זיהוי-מחדש
// (claims.js, recutRules.claimBack), וגם לשער השבת של שירות הבדיקה ולמועד המיצוי שלו
// (corrections/rest-gate.js, verifyDeadline), ולמועד החזרה (Retry-After/retryAt) בכל תשובת 503 של שבת —
// גם בשער ה-proxy (shabbat-retry.js).
//
// הכלל (בעל הפרויקט, 2026-10-05 — מתנדבים בפורום: "48 השעות לא מתחשבות בשבת"):
//   • עמוד שנתפס שמור למתנדב CLAIM_HOURS שעות (gridState) — אבל רק שעות שאינן בתוך
//     "חלון מנוחה" נספרות. התפיסה נגמרת ברגע שבו עברו CLAIM_HOURS שעות מחוץ לחלונות
//     מאז התפיסה (או מאז הפתיחה האחרונה בעורך). תפיסה שמתחילה בתוך חלון — הספירה
//     מתחילה בסופו.
//   • חלונות המנוחה — זמני השבת והחג בפועל בירושלים (מ-2026-11-28; עד אז 12:00–22:00 קבועים,
//     שנקבעו בקיץ): מהשקיעה בערב שבת/חג עד צאת הכוכבים במוצאי שבת/חג. זה הכלל של
//     isAssurBemlacha ב-Hebcal, שלפיו האתר עצמו נחסם (proxy.js ← shabbat-cache.js, geonameid 281184):
//       – השקיעה בגובה פני הים (בלי תיקון גובה), וצאת הכוכבים כשהשמש 8.5° מתחת לאופק;
//         הקואורדינטות של ירושלים כמו ב-Hebcal. אין מרווחים סביב הזמנים — גם ל-Hebcal אין,
//         ו-shabbat-cache.js רק שומר את תשובתו עד דקה (ולכן שער ה-proxy, שחוסם בנוסף, עשוי
//         להתעדכן כדקה-שתיים אחרי הגבול).
//       – בכל יום לועזי, כמו ב-Hebcal: יום שהוא שבת או יום-טוב אסור מתחילתו עד צאת הכוכבים, ויום
//         שמחרתו שבת או יום-טוב (ערב שבת, ערב חג, ויום א' של ראש השנה) — מהשקיעה עד סופו. קטעים
//         שנוגעים זה בזה מתאחדים: חג ביום שישי או ביום ראשון, ושני ימי ראש השנה, הם חלון אחד רצוף.
//       – ימי-החג בארץ-ישראל: ראש השנה (א' וב' בתשרי), יום הכיפורים, סוכות (ט"ו בתשרי), שמיני
//         עצרת (כ"ב בתשרי), פסח (ט"ו וכ"א בניסן) ושבועות (ו' בסיוון). חול-המועד, ימי-צום, פורים
//         וחנוכה — ימי חול לעניין זה.
//   • החישוב מקומי ובלי רשת: kosher-zmanim (הגרסה ל-JavaScript של KosherJava; LGPL-3.0, בצד השרת
//     בלבד — אף רכיב לקוח אינו מייבא את הקובץ). מול Hebcal (נבדק 2026-11-28): צאת הכוכבים זהה עד
//     המילישנייה, והשקיעה בטווח של כשנייה וחצי.
//   • נכשל-סגור: בדיקה-עצמית (checkCalendar) של ימים וזמנים ידועים זורקת אם הספרייה השתנתה, ושער
//     השבת של שירות הבדיקה (rest-gate.js) נסגר במקרה כזה.

import { DateTime, GeoLocation, JewishCalendar, ZmanimCalendar } from 'kosher-zmanim';
import { CLAIM_HOURS } from './gridState.js';

export const TZ = 'Asia/Jerusalem';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// ירושלים כמו ב-Hebcal (geonameid 281184 — shabbat-cache.js): קו רוחב ואורך, בלי גובה
export const LOCATION = Object.freeze({ latitude: 31.76904, longitude: 35.21633 });
// צאת הכוכבים: השמש 8.5° מתחת לאופק (כמו ב-Hebcal)
export const TZEIT_DEGREES = 8.5;

// לתצוגה: מה שנאמר למתנדב ליד "48 שעות"
export const REST_NOTE = 'שבת וחג אינם נספרים';

let wallFmt = null;
const wallFormat = () =>
  (wallFmt ||= new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }));

const toMs = (v) => (v instanceof Date ? v.getTime() : typeof v === 'number' ? v : new Date(v).getTime());

// השעון בירושלים ברגע ms ← {y, m, d, h, mi, s}
function wallParts(ms) {
  const out = {};
  for (const p of wallFormat().formatToParts(ms)) if (p.type !== 'literal') out[p.type] = Number(p.value);
  return { y: out.year, m: out.month, d: out.day, h: out.hour === 24 ? 0 : out.hour, mi: out.minute, s: out.second };
}

// ההפרש בין השעון בירושלים ל-UTC ברגע ms (במילישניות)
function offsetAt(ms) {
  const w = wallParts(ms);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000;
}

// שעון-קיר בירושלים (יום לועזי + שעה) ← הרגע ב-UTC. החלונות משתמשים בו לחצות (תחילת היום
// וסופו), ושעון-הקיץ בישראל מתחלף ב-02:00 — אף פעם לא בחצות — ולכן שני סבבים מספיקים
export function jerusalemTime(y, m, d, h = 0, mi = 0) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const first = offsetAt(guess);
  const t = guess - first;
  const second = offsetAt(t);
  return second === first ? t : guess - second;
}

const place = new GeoLocation('Jerusalem', LOCATION.latitude, LOCATION.longitude, 0, TZ);
const dayCache = new Map();

// יום לועזי בירושלים ← {assur, erev, yomTov, midnight, sunset, tzeit} (במטמון; החישוב כ-0.1 מילישנייה ליום):
//   assur — שבת או יום-טוב; erev — מחרתו שבת או יום-טוב; yomTov — יום-טוב בארץ-ישראל (לא שבת);
//   midnight/sunset/tzeit — תחילת היום, השקיעה וצאת הכוכבים (רגעים, במילישניות)
function dayInfo(y, m, d) {
  const key = (y * 100 + m) * 100 + d;
  const hit = dayCache.get(key);
  if (hit) return hit;
  const date = DateTime.utc(y, m, d);
  const cal = new JewishCalendar(date);
  cal.setInIsrael(true);
  const zmanim = new ZmanimCalendar(place);
  zmanim.setDate(date);
  const sunset = zmanim.getSeaLevelSunset()?.toMillis();
  const tzeit = zmanim.getSunsetOffsetByDegrees(90 + TZEIT_DEGREES)?.toMillis();
  if (!Number.isFinite(sunset) || !Number.isFinite(tzeit) || tzeit <= sunset) {
    throw new Error(`lease.js: אין זמני שקיעה וצאת-הכוכבים ל-${y}-${m}-${d}`);
  }
  const info = Object.freeze({
    assur: cal.isAssurBemelacha(),
    erev: cal.isTomorrowShabbosOrYomTov(),
    yomTov: cal.isYomTovAssurBemelacha(),
    midnight: jerusalemTime(y, m, d),
    sunset,
    tzeit,
  });
  if (dayCache.size >= 4096) dayCache.clear();
  dayCache.set(key, info);
  return info;
}

// בדיקה-עצמית (פעם אחת): ימי-החג בארץ-ישראל (גם בשנה מעוברת) ויום חול ויום-טוב שני של גלויות — חול
export const CALENDAR_CHECK = Object.freeze([
  [2026, 9, 12, true], // א' תשרי תשפ"ז
  [2026, 9, 21, true], // י' תשרי
  [2026, 4, 2, true], // ט"ו ניסן תשפ"ו
  [2027, 4, 28, true], // כ"א ניסן תשפ"ז (שנה מעוברת)
  [2027, 6, 11, true], // ו' סיוון תשפ"ז
  [2026, 9, 14, false], // ג' תשרי — חול
  [2026, 9, 27, false], // ט"ז תשרי — יום-טוב שני של גלויות; בארץ חול-המועד
]);
// ...וזמני Hebcal שפורסמו לירושלים: [שנה, חודש, יום, 'sunset' | 'tzeit', הרגע] — חורף וקיץ. סטייה של יותר
// מדקה — שגיאה רועשת (זמנים שגויים היו פותחים את השער בשבת, או מקצרים תפיסות בלי שאיש ירגיש)
export const ZMANIM_CHECK = Object.freeze([
  [2026, 11, 27, 'sunset', '2026-11-27T14:35:32Z'], // ערב שבת, 16:35:32 בירושלים
  [2026, 11, 28, 'tzeit', '2026-11-28T15:14:21Z'], // מוצאי שבת, 17:14:21
  [2027, 6, 18, 'sunset', '2027-06-18T16:46:55Z'], // ערב שבת בקיץ, 19:46:55
  [2027, 6, 19, 'tzeit', '2027-06-19T17:29:30Z'], // מוצאי שבת בקיץ, 20:29:30
]);
const ZMANIM_TOLERANCE = 60 * 1000;
let calendarOk = false;
export function checkCalendar() {
  if (calendarOk) return true;
  for (const [y, m, d, want] of CALENDAR_CHECK) {
    if (dayInfo(y, m, d).yomTov !== want) {
      throw new Error(`lease.js: לוח-השנה של kosher-zmanim השתנה (${y}-${m}-${d}) — ימי-החג אינם מזוהים`);
    }
  }
  // שבת לפי היום בשבוע: שישי 27.11.2026 — ערב שבת; שבת 28.11 — אסורה; ראשון 29.11 — חול
  const [fri, sat, sun] = [27, 28, 29].map((d) => dayInfo(2026, 11, d));
  if (!fri.erev || fri.assur || !sat.assur || sun.assur || sun.erev) {
    throw new Error('lease.js: לוח-השנה של kosher-zmanim השתנה — השבת אינה מזוהה');
  }
  for (const [y, m, d, kind, iso] of ZMANIM_CHECK) {
    const got = dayInfo(y, m, d)[kind];
    if (!(Math.abs(got - Date.parse(iso)) <= ZMANIM_TOLERANCE)) {
      throw new Error(`lease.js: זמני kosher-zmanim השתנו (${kind} ${y}-${m}-${d}: ${new Date(got).toISOString()} במקום ${iso})`);
    }
  }
  calendarOk = true;
  return true;
}

// היום הלועזי הוא יום-טוב בארץ-ישראל?
export function isYomTov(y, m, d) {
  checkCalendar();
  return dayInfo(y, m, d).yomTov;
}

// חלונות-המנוחה שנוגעים בטווח [from, to] (רגעים, Date או מספר) ← [[start, end]] במילישניות,
// ממוינים ומאוחדים: מהשקיעה בערב שבת/חג עד צאת הכוכבים במוצאי שבת/חג (הכלל בראש הקובץ)
export function restWindows(from, to) {
  const a = toMs(from);
  const b = toMs(to);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return [];
  checkCalendar();
  const start = wallParts(a);
  // החלון הארוך ביותר — ראש השנה בחמישי ובשישי, ואחריו שבת — נמשך כשלושה ימים. לכן הסריקה מתחילה
  // ארבעה ימים לפני תחילת הטווח ונגמרת ארבעה ימים אחרי סופו: כל חלון שנוגע בטווח נבנה במלואו
  const first = Date.UTC(start.y, start.m - 1, start.d) - 4 * DAY;
  const days = Math.ceil((b - a) / DAY) + 10;
  const raw = [];
  for (let k = 0; k <= days; k++) {
    const c = new Date(first + k * DAY);
    const day = dayInfo(c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate());
    if (day.assur) raw.push([day.midnight, day.tzeit]);
    if (day.erev) {
      const n = new Date(first + (k + 1) * DAY);
      raw.push([day.sunset, dayInfo(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate()).midnight]);
    }
  }
  raw.sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const w of raw) {
    const last = out[out.length - 1];
    if (last && w[0] <= last[1]) last[1] = Math.max(last[1], w[1]);
    else out.push([w[0], w[1]]);
  }
  return out.filter((w) => w[1] > a && w[0] < b);
}

// הרגע בתוך חלון-מנוחה? (תחילת החלון — בפנים, סופו — בחוץ)
export function isRestTime(at) {
  const t = toMs(at);
  return restWindows(t - DAY, t + DAY).some(([s, e]) => t >= s && t < e);
}

// מתי נגמרת תפיסה שמתחילה ב-start: אחרי `hours` שעות שאינן בחלונות-המנוחה ← Date
export function leaseEnd(start = new Date(), hours = CLAIM_HOURS) {
  let t = toMs(start);
  let need = Math.max(0, Number(hours) || 0) * HOUR;
  if (!Number.isFinite(t)) throw new TypeError('leaseEnd: מועד-התחלה לא תקין');
  // בכל סבב — שבועיים קדימה; 48 שעות נגמרות תמיד בסבב הראשון, אבל הלולאה אינה נשענת
  // על זה (משך ארוך יותר — עוד סבבים)
  for (let round = 0; round < 60; round++) {
    const horizon = t + 14 * DAY;
    for (const [s, e] of restWindows(t, horizon)) {
      if (e <= t) continue;
      if (s > t) {
        const free = s - t;
        if (free >= need) return new Date(t + need);
        need -= free;
      }
      // חלון שנמשך אל מעבר לאופק — הסבב הבא מתחיל בסופו
      t = Math.max(t, e);
    }
    if (t < horizon) {
      const free = horizon - t;
      if (free >= need) return new Date(t + need);
      need -= free;
      t = horizon;
    }
  }
  return new Date(t + need);
}

// כמה מתוך הטווח [from, to] נפל בתוך חלונות-מנוחה (במילישניות) — לבדיקות ולהסבר
export function restOverlap(from, to) {
  const a = toMs(from);
  const b = toMs(to);
  return restWindows(a, b).reduce((sum, [s, e]) => sum + Math.max(0, Math.min(e, b) - Math.max(s, a)), 0);
}
