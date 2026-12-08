// זמן-התפיסה בלי שבת וחג (lease.js): חלונות מהשקיעה בערב שבת/חג עד צאת הכוכבים במוצאי שבת/חג
// בירושלים (kosher-zmanim, אופליין), מול זמנים ידועים של Hebcal; ימי-החג בארץ-ישראל, חג סמוך לשבת,
// מעבר-שעון, ותפיסה שמתחילה בתוך חלון. הבדיקות אינן תלויות באזור-הזמן של המחשב שמריץ אותן —
// כל רגע נבנה ב-jerusalemTime או ממחרוזת עם אזור-זמן מפורש.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  leaseEnd, restWindows, isRestTime, isYomTov, restOverlap, jerusalemTime, REST_NOTE, checkCalendar, CALENDAR_CHECK,
  ZMANIM_CHECK, LOCATION, TZEIT_DEGREES,
} from './lease.js';
import { CLAIM_HOURS } from './gridState.js';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const J = jerusalemTime;
const ms = (d) => (d instanceof Date ? d.getTime() : d);
const iso = (t) => new Date(t).toISOString();
// התפיסה נגמרת ב-`end` (רגע בשעון ירושלים)
const ends = (start, end, hours = CLAIM_HOURS) => assert.equal(ms(leaseEnd(start, hours)), end);
// החלון היחיד שנוגע בטווח
const only = (a, b) => {
  const w = restWindows(a, b);
  assert.equal(w.length, 1, `${iso(a)}–${iso(b)}: ${JSON.stringify(w.map((x) => x.map(iso)))}`);
  return w[0];
};

// זמני Hebcal שפורסמו לירושלים (zmanim API, geonameid=281184&sec=1 — נשלפו ב-2026-11-28):
// [ערב, השקיעה בו, היום האחרון, צאת הכוכבים בו (tzeit85deg)]. Hebcal מעגל לשנייה שלמה; הספרייה
// המקומית רחוקה ממנו עד כשנייה וחצי בשקיעה (ובצאת הכוכבים — זהה), ולכן הסבולת 3 שניות
const HEBCAL = [
  ['2026-03-27', '2026-03-27T18:55:13+03:00', '2026-03-28', '2026-03-28T19:32:14+03:00'], // השבת הראשונה בשעון-קיץ
  ['2026-09-11', '2026-09-11T18:50:31+03:00', '2026-09-13', '2026-09-13T19:24:15+03:00'], // ר"ה תשפ"ז: שבת-ראשון
  ['2026-09-18', '2026-09-18T18:41:20+03:00', '2026-09-19', '2026-09-19T19:16:11+03:00'], // שבת שובה
  ['2026-09-20', '2026-09-20T18:38:42+03:00', '2026-09-21', '2026-09-21T19:13:31+03:00'], // יום הכיפורים, שני
  ['2026-10-23', '2026-10-23T17:58:21+03:00', '2026-10-24', '2026-10-24T18:34:04+03:00'], // ערב סוף שעון-הקיץ
  ['2026-11-27', '2026-11-27T16:35:32+02:00', '2026-11-28', '2026-11-28T17:14:21+02:00'],
  ['2026-12-04', '2026-12-04T16:34:57+02:00', '2026-12-05', '2026-12-05T17:14:20+02:00'],
  ['2027-04-21', '2027-04-21T19:11:59+03:00', '2027-04-22', '2027-04-22T19:50:33+03:00'], // פסח תשפ"ז, חמישי
  ['2027-04-23', '2027-04-23T19:13:22+03:00', '2027-04-24', '2027-04-24T19:52:07+03:00'], // שבת חול-המועד
  ['2027-04-27', '2027-04-27T19:16:09+03:00', '2027-04-28', '2027-04-28T19:55:17+03:00'], // שביעי של פסח, רביעי
  ['2027-06-10', '2027-06-10T19:44:04+03:00', '2027-06-12', '2027-06-12T20:27:03+03:00'], // שבועות בשישי, ושבת
  ['2027-06-18', '2027-06-18T19:46:55+03:00', '2027-06-19', '2027-06-19T20:29:30+03:00'], // שבת בקיץ
  ['2028-09-20', '2028-09-20T18:38:01+03:00', '2028-09-23', '2028-09-23T19:10:10+03:00'], // ר"ה תשפ"ט: חמישי-שישי, ושבת
];
const TOLERANCE = 3000;
const near = (got, want, label) => assert.ok(Math.abs(got - Date.parse(want)) <= TOLERANCE, `${label}: ${iso(got)} מול ${want}`);
const hebcalWindow = (row) => only(Date.parse(row[1]) - 6 * HOUR, Date.parse(row[3]) + 6 * HOUR);

// השבת של 27–28.11.2026: מהשקיעה בשישי (16:35:31.394 בירושלים) עד צאת הכוכבים במוצאי שבת (17:14:21.426)
const SHABBAT = ['2026-11-27T14:35:31.394Z', '2026-11-28T15:14:21.426Z'];
const [S, E] = SHABBAT.map(Date.parse);

test('יום חול: בדיוק 48 שעות', () => {
  assert.equal(CLAIM_HOURS, 48);
  // שני 5.10.2026 10:00 ← רביעי 10:00
  ends(J(2026, 10, 5, 10), J(2026, 10, 7, 10));
  assert.equal(ms(leaseEnd(J(2026, 10, 5, 10))) - J(2026, 10, 5, 10), 48 * HOUR);
  // Date, מספר ומחרוזת — אותו דבר
  const s = J(2026, 10, 5, 10);
  assert.equal(ms(leaseEnd(new Date(s))), ms(leaseEnd(s)));
  assert.equal(ms(leaseEnd(new Date(s).toISOString())), ms(leaseEnd(s)));
  assert.ok(leaseEnd(s) instanceof Date);
});

test('החלון: מהשקיעה בערב שבת/חג עד צאת הכוכבים (8.5°) במוצאי שבת/חג — כמו זמני Hebcal, אופליין', () => {
  assert.deepEqual(LOCATION, { latitude: 31.76904, longitude: 35.21633 });
  assert.equal(TZEIT_DEGREES, 8.5);
  for (const row of HEBCAL) {
    const [s, e] = hebcalWindow(row);
    near(s, row[1], `כניסה ${row[0]}`);
    near(e, row[3], `יציאה ${row[2]}`);
  }
  // הערכים המדויקים של השבת הזו (גרסה נעוצה של הספרייה). ה-API החי של Hebcal (im=1) מתחלף ביציאה בדיוק
  // במילישנייה הזו, ובכניסה — כשנייה אחריה (16:35:32.470)
  assert.deepEqual(only(J(2026, 11, 26, 12), J(2026, 11, 29, 12)).map(iso), SHABBAT);
  assert.deepEqual(only(J(2026, 12, 3, 12), J(2026, 12, 6, 12)).map(iso), ['2026-12-04T14:34:56.160Z', '2026-12-05T15:14:20.619Z']);
});

test('על פני שבת: רק מהשקיעה עד צאת הכוכבים אינם נספרים', () => {
  const shabbat = E - S;
  // חמישי 26.11 10:00: השבת כולה בתוך 48 השעות — מתארכת באורכה (כ-24:39 שעות) ← ראשון 29.11 10:38:50
  ends(J(2026, 11, 26, 10), J(2026, 11, 26, 10) + 48 * HOUR + shabbat);
  assert.equal(iso(leaseEnd(J(2026, 11, 26, 10))), '2026-11-29T08:38:50.032Z');
  // שישי 12:00 — עד השקיעה עוד נספר (בכלל הקודם זו הייתה כבר שבת)
  ends(J(2026, 11, 27, 12), J(2026, 11, 27, 12) + 48 * HOUR + shabbat);
  // בדיוק בשקיעה — הספירה מתחילה בצאת הכוכבים; וכך גם מתוך השבת
  ends(S, E + 48 * HOUR);
  ends(J(2026, 11, 28, 10), E + 48 * HOUR);
  // בדיוק בצאת הכוכבים, ובמוצאי שבת 19:00 (בכלל הקודם עוד שבת) — 48 שעות רגילות
  ends(E, E + 48 * HOUR);
  ends(J(2026, 11, 28, 19), J(2026, 11, 28, 19) + 48 * HOUR);
  // תפיסה שמסתיימת בדיוק בשקיעה — לא מתארכת (48 שעות מלאות כבר ניתנו)
  ends(S - 48 * HOUR, S);
});

test('isRestTime: גבולות החלון — השקיעה בפנים, צאת הכוכבים בחוץ; ימי חול', () => {
  assert.equal(isRestTime(S - 1), false);
  assert.equal(isRestTime(S), true);
  assert.equal(isRestTime(E - 1), true);
  assert.equal(isRestTime(E), false);
  // 12:00–22:00 הקבועים שהוחלפו: שישי בצהריים ומוצאי שבת בערב — כבר אינם מנוחה
  assert.equal(isRestTime(J(2026, 11, 27, 12)), false);
  assert.equal(isRestTime(J(2026, 11, 28, 21, 59)), false);
  assert.equal(isRestTime(J(2026, 11, 28, 12)), true);
  assert.equal(isRestTime(J(2026, 11, 25, 12)), false); // רביעי רגיל
  // חול-המועד סוכות (י"ח בתשרי תשפ"ז, רביעי 30.9.2026) — יום חול
  assert.equal(isRestTime(J(2026, 9, 30, 15)), false);
  assert.equal(isYomTov(2026, 9, 30), false);
});

test('ימי-החג בארץ-ישראל, ורק הם', () => {
  // תשפ"ז: ר"ה שבת-ראשון 12–13.9.2026, יוה"כ שני 21.9, סוכות שבת 26.9, שמיני עצרת שבת 3.10
  for (const [m, d] of [[9, 12], [9, 13], [9, 21], [9, 26], [10, 3]]) assert.equal(isYomTov(2026, m, d), true, `2026-${m}-${d}`);
  // פסח תשפ"ז: חמישי 22.4.2027 ורביעי 28.4.2027; שבועות: שישי 11.6.2027
  for (const [m, d] of [[4, 22], [4, 28], [6, 11]]) assert.equal(isYomTov(2027, m, d), true, `2027-${m}-${d}`);
  // לא חג: ערב ר"ה, יום-טוב שני של גלויות (ט"ז וכ"ג בתשרי, ט"ז וכ"ב בניסן, ז' בסיוון), חול-המועד פסח, פורים, ט' באב
  for (const [y, m, d] of [[2026, 9, 11], [2026, 9, 27], [2026, 10, 4], [2027, 4, 23], [2027, 4, 29], [2027, 6, 12], [2027, 4, 25], [2027, 3, 23], [2027, 8, 12]]) {
    assert.equal(isYomTov(y, m, d), false, `${y}-${m}-${d}`);
  }
});

test('חג סמוך לשבת, ושני ימי ראש השנה — חלון אחד רצוף', () => {
  // ר"ה תשפ"ז בשבת וביום ראשון: מהשקיעה בשישי 11.9 עד צאת הכוכבים בראשון 13.9
  const [rs, re] = hebcalWindow(HEBCAL[1]);
  assert.deepEqual(restWindows(J(2026, 9, 10, 0), J(2026, 9, 15, 0)), [[rs, re]]);
  assert.ok(re - rs > 48 * HOUR && re - rs < 49 * HOUR);
  // חמישי 10.9 12:00: החלון כולו בתוך 48 השעות
  ends(J(2026, 9, 10, 12), J(2026, 9, 10, 12) + 48 * HOUR + (re - rs));
  // שבועות תשפ"ז ביום שישי: מהשקיעה בחמישי 10.6 עד צאת השבת 12.6
  const [ss, se] = hebcalWindow(HEBCAL[10]);
  assert.deepEqual(restWindows(J(2027, 6, 9, 0), J(2027, 6, 14, 0)), [[ss, se]]);
  // רביעי 9.6 12:00: עד השקיעה בחמישי (19:44) — 31:44 שעות; שאר 16:16 אחרי צאת השבת (20:27) ← ראשון 13.6 בבוקר
  ends(J(2027, 6, 9, 12), J(2027, 6, 9, 12) + 48 * HOUR + (se - ss));
  // ר"ה תשפ"ט בחמישי ובשישי, ומיד שבת: חלון אחד של כשלושה ימים — מהשקיעה ברביעי 20.9.2028 עד מוצאי שבת 23.9
  const [ts, te] = hebcalWindow(HEBCAL[12]);
  assert.ok(te - ts > 72 * HOUR && te - ts < 73 * HOUR);
  // נבנה במלואו גם כשהטווח המבוקש נוגע רק בסופו, או רק בתחילתו
  assert.deepEqual(restWindows(J(2028, 9, 23, 12), J(2028, 9, 23, 13)), [[ts, te]]);
  assert.deepEqual(restWindows(ts - HOUR, ts + 1), [[ts, te]]);
  assert.equal(isRestTime(J(2028, 9, 22, 3)), true);
});

test('יום הכיפורים אחרי שבת: שני חלונות, והפער ביניהם (מוצאי שבת עד השקיעה בערב יוה"כ) נספר', () => {
  const w = restWindows(J(2026, 9, 18, 0), J(2026, 9, 23, 0));
  assert.equal(w.length, 2);
  near(w[0][0], HEBCAL[2][1], 'שבת שובה — כניסה');
  near(w[0][1], HEBCAL[2][3], 'שבת שובה — יציאה');
  near(w[1][0], HEBCAL[3][1], 'יוה"כ — כניסה');
  near(w[1][1], HEBCAL[3][3], 'יוה"כ — יציאה');
  // שישי 10:00: שתי המנוחות בתוך התקופה — 48 שעות ועוד אורך שתיהן
  const start = J(2026, 9, 18, 10);
  ends(start, start + 48 * HOUR + (w[0][1] - w[0][0]) + (w[1][1] - w[1][0]));
});

test('פסח: ערב-החג באמצע השבוע, שבת חול-המועד ושביעי של פסח', () => {
  // ט"ו בניסן תשפ"ז — חמישי 22.4.2027; שביעי של פסח — רביעי 28.4.2027
  const w = restWindows(J(2027, 4, 20, 0), J(2027, 4, 29, 0));
  assert.equal(w.length, 3);
  [7, 8, 9].forEach((row, i) => {
    near(w[i][0], HEBCAL[row][1], `כניסה ${HEBCAL[row][0]}`);
    near(w[i][1], HEBCAL[row][3], `יציאה ${HEBCAL[row][2]}`);
  });
  // שלישי 20.4 12:00: כ-31:12 שעות עד השקיעה ברביעי, ושאר 16:48 אחרי צאת החג בחמישי ← שישי 23.4 בצהריים,
  // לפני כניסת השבת
  const start = J(2027, 4, 20, 12);
  const end = ms(leaseEnd(start));
  assert.equal(end, start + 48 * HOUR + (w[0][1] - w[0][0]));
  assert.equal(end - start - restOverlap(start, end), 48 * HOUR);
  assert.ok(end > w[0][1] && end < w[1][0], 'נגמרת בשישי, לפני כניסת שבת חול-המועד');
  // חמישי 22.4 בצהריים (בתוך החג): הספירה מצאת החג — 23:23 שעות עד כניסת השבת, ושאר 24:37 אחרי צאתה
  const mid = J(2027, 4, 22, 12);
  assert.equal(ms(leaseEnd(mid)), w[0][1] + 48 * HOUR + (w[1][1] - w[1][0]));
});

test('מעבר שעון: הזמנים ברגעים אמיתיים, והספירה בשעות אמיתיות', () => {
  // סוף שעון-הקיץ 2026: ראשון 25.10 02:00. השבת שלפניו ב-UTC+3 (השקיעה 17:58:21 בירושלים)
  const [os, oe] = hebcalWindow(HEBCAL[4]);
  assert.equal(new Date(os).getUTCHours(), 14); // 17:58 בירושלים = 14:58Z
  // חמישי 22.10 18:00 (UTC+3) ← 48 שעות אמיתיות ועוד אורך השבת; שעון-הקיר זז שעה אחורה בדרך
  const s1 = J(2026, 10, 22, 18);
  ends(s1, s1 + 48 * HOUR + (oe - os));
  // תחילת שעון-הקיץ 2026: שישי 27.3 02:00. השקיעה באותו יום כבר ב-UTC+3
  const [ss, se] = hebcalWindow(HEBCAL[0]);
  assert.equal(new Date(ss).getUTCHours(), 15); // 18:55 בירושלים = 15:55Z
  const s2 = J(2026, 3, 26, 12);
  ends(s2, s2 + 48 * HOUR + (se - ss));
  assert.equal(J(2026, 3, 27, 12), Date.UTC(2026, 2, 27, 9));
});

test('בכל תפיסה: בדיוק 48 שעות מחוץ לחלונות — סריקה של שנה שלמה', () => {
  // כל 7 שעות במשך שנה (כ-1,250 נקודות-התחלה, כולל כל החגים ושני מעברי-השעון)
  const t0 = J(2026, 9, 1, 0);
  for (let t = t0; t < t0 + 365 * DAY; t += 7 * HOUR) {
    const e = ms(leaseEnd(t));
    assert.equal(e - t - restOverlap(t, e), 48 * HOUR, iso(t));
    assert.equal(isRestTime(e - 1), false, `השעה האחרונה נספרה: ${iso(t)}`);
  }
});

test('שנה שלמה (תשפ"ז): כל שבת בצהריים בתוך חלון, כל שלישי בצהריים מחוצה לו, וכל חלון בין 24 ל-50 שעות', () => {
  const from = J(2026, 9, 1, 0);
  const to = J(2027, 9, 1, 0);
  const all = restWindows(from, to);
  for (const [s, e] of all) assert.ok(e - s > 24 * HOUR && e - s < 50 * HOUR, `${iso(s)}–${iso(e)}`);
  let saturdays = 0;
  for (let d = Date.UTC(2026, 8, 1); d < Date.UTC(2027, 8, 1); d += DAY) {
    const c = new Date(d);
    const noon = J(c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate(), 12);
    if (c.getUTCDay() === 6) {
      saturdays++;
      assert.ok(all.some(([s, e]) => noon >= s && noon < e), `שבת ${iso(noon)}`);
    }
    if (c.getUTCDay() === 2) assert.equal(isRestTime(noon), false, `שלישי ${iso(noon)}`);
  }
  // חלון לכל שבת, ועוד שלושה חגים שאינם נוגעים בשבת: יוה"כ (שני), ראשון ושביעי של פסח (חמישי, רביעי)
  assert.equal(all.length, saturdays + 3);
});

test('משכים אחרים, וקלט לא תקין', () => {
  ends(J(2026, 10, 8, 10), J(2026, 10, 8, 11), 1);
  // 0 שעות בתוך שבת — היציאה ממנה (צאת הכוכבים במוצאי שבת 10.10.2026)
  const [, out] = only(J(2026, 10, 9, 12), J(2026, 10, 10, 12));
  ends(J(2026, 10, 10, 13), out, 0);
  assert.equal(new Date(out).toLocaleTimeString('en-GB', { timeZone: 'Asia/Jerusalem' }), '18:49:17');
  assert.throws(() => leaseEnd('לא תאריך'), TypeError);
  assert.match(REST_NOTE, /שבת וחג/);
  assert.deepEqual(restWindows(J(2026, 10, 12, 0), J(2026, 10, 11, 0)), []);
  assert.deepEqual(restWindows(NaN, J(2026, 10, 11, 0)), []);
});

test('בדיקה-עצמית: ימי-חג ידועים (גם בשנה מעוברת), חול, וזמני Hebcal ידועים בחורף ובקיץ', () => {
  assert.equal(checkCalendar(), true);
  for (const [y, m, d, want] of CALENDAR_CHECK) assert.equal(isYomTov(y, m, d), want, `${y}-${m}-${d}`);
  for (const [y, m, d, kind, at] of ZMANIM_CHECK) {
    // השקיעה — תחילת החלון שנפתח באותו יום; צאת הכוכבים — סוף החלון שנגמר בו
    const w = restWindows(J(y, m, d, 0), J(y, m, d, 23, 59));
    const t = kind === 'sunset' ? w.at(-1)[0] : w[0][1];
    near(t, at, `${kind} ${y}-${m}-${d}`);
  }
});
