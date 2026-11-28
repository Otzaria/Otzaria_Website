/**
 * shabbat-retry.js — מתי לחזור אחרי 503 של שבת/יו"ט: Retry-After בשניות שלמות עד סוף חלון המנוחה (לפחות דקה, בלי
 * תקרה) ו-retryAt (סוף החלון). החלונות של pageProof/lease.js (kosher-zmanim), כמו הזמנים של Hebcal שלפיהם ה-proxy חוסם.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retryUntil, shabbatRetry, unknownRetry, HEBCAL_SLACK_MS, MIN_RETRY_SECONDS, UNKNOWN_RETRY_SECONDS } from './shabbat-retry.js';

// נובמבר 2026, שעון חורף (UTC+2). השבת: מהשקיעה בשישי 27.11 (16:35:31.394 בירושלים) עד צאת הכוכבים במוצאי שבת
// 28.11 (17:14:21.426); השבת שאחריה — עד מוצאי שבת 5.12 בשעה 17:14:20.619.
const S = '2026-11-27T14:35:31.394Z';
const E = '2026-11-28T15:14:21.426Z';
const E2 = '2026-12-05T15:14:20.619Z';
const ms = (iso, deltaMs = 0) => Date.parse(iso) + deltaMs;
const at = (iso, deltaMs = 0) => new Date(ms(iso, deltaMs));
const iso = (r) => ({ retryAfter: r.retryAfter, retryAt: r.retryAt.toISOString() });

test('retryUntil: שניות שלמות עד הסוף (מעוגל למעלה), retryAt — הסוף עצמו; בלי תקרה', () => {
  assert.deepEqual(iso(retryUntil(ms(E), ms('2026-11-28T10:00:00Z'))), { retryAfter: 18862, retryAt: E });
  assert.deepEqual(iso(retryUntil(ms(E), ms(S))), { retryAfter: 88731, retryAt: E }, 'כל השבת — יותר מיממה');
  assert.deepEqual(iso(retryUntil(ms(E), ms(E, -61_000))), { retryAfter: 61, retryAt: E });
  assert.deepEqual(iso(retryUntil(ms(E), ms(E, -60_000))), { retryAfter: 60, retryAt: E });
  // הסוף עוד רגע — שניות שלמות כלפי מעלה: לקוח שמחכה Retry-After מגיע בסוף או אחריו, אף פעם לא לפניו
  const r = retryUntil(ms(E), ms(E, -3_600_000 - 1));
  assert.equal(r.retryAfter, 3601);
  assert.ok(ms(E, -3_600_000 - 1) + r.retryAfter * 1000 >= ms(E));
});

test('retryUntil: בדקה האחרונה ואחרי הסוף — דקה, ו-retryAt בעוד דקה (לא בעבר, כדי שלקוח לא יחזור בלולאה)', () => {
  assert.deepEqual(iso(retryUntil(ms(E), ms(E, -10_000))), { retryAfter: MIN_RETRY_SECONDS, retryAt: new Date(ms(E, 50_000)).toISOString() });
  assert.deepEqual(iso(retryUntil(ms(E), ms(E))), { retryAfter: 60, retryAt: new Date(ms(E, 60_000)).toISOString() });
  assert.deepEqual(iso(retryUntil(ms(E), ms(E, 90_000))), { retryAfter: 60, retryAt: new Date(ms(E, 150_000)).toISOString() });
});

test('shabbatRetry: בתוך השבת — עד צאת הכוכבים של אותה שבת', () => {
  assert.deepEqual(iso(shabbatRetry(new Date('2026-11-28T10:00:00Z'))), { retryAfter: 18862, retryAt: E });
  assert.deepEqual(iso(shabbatRetry(at(S))), { retryAfter: 88731, retryAt: E }, 'השקיעה — בפנים');
  // שישי 4.12.2026 17:00 בירושלים: עד מוצאי שבת 5.12 (17:14:20.619) — 24 שעות ו-14 דקות
  assert.deepEqual(iso(shabbatRetry(new Date('2026-12-04T15:00:00Z'))), { retryAfter: 87261, retryAt: E2 });
});

test('shabbatRetry: יו"ט שסמוך לשבת — חלון אחד, עד צאת הכוכבים של היום האחרון (ראש השנה תשפ"ז בשבת וראשון)', () => {
  const r = shabbatRetry(new Date('2026-09-12T10:00:00Z'));
  assert.equal(r.retryAt.toISOString(), '2026-09-13T16:24:15.643Z');
  assert.equal(r.retryAfter, Math.ceil((ms('2026-09-13T16:24:15.643Z') - ms('2026-09-12T10:00:00Z')) / 1000));
  assert.ok(r.retryAfter > 24 * 3600);
});

test('shabbatRetry: החלטת Hebcal שמקדימה או מאחרת בדקות — החלון הסמוך; רחוק מכל חלון — שעה', () => {
  // ה-proxy שומר את תשובת Hebcal עד דקה ועשוי לחסום עוד דקה-שתיים אחרי צאת הכוכבים
  assert.deepEqual(iso(shabbatRetry(at(E, 90_000))), { retryAfter: 60, retryAt: new Date(ms(E, 150_000)).toISOString() });
  // בשקיעה Hebcal עשוי להקדים בשנייה-שתיים
  assert.deepEqual(iso(shabbatRetry(at(S, -1_500))), { retryAfter: Math.ceil((ms(E) - ms(S, -1_500)) / 1000), retryAt: E });
  // מעבר למרווח — סוף החלון אינו ידוע
  const far = at(E, HEBCAL_SLACK_MS + 1);
  assert.deepEqual(shabbatRetry(far), unknownRetry(far.getTime()));
  const tuesday = new Date('2026-09-15T10:00:00Z');
  assert.deepEqual(iso(shabbatRetry(tuesday)), { retryAfter: UNKNOWN_RETRY_SECONDS, retryAt: '2026-09-15T11:00:00.000Z' });
});

test('shabbatRetry אינו זורק: לוח שנה שזורק → שעה', () => {
  const broken = () => { throw new Error('calendar changed'); };
  assert.deepEqual(iso(shabbatRetry(new Date('2026-11-28T10:00:00Z'), { windows: broken })), { retryAfter: 3600, retryAt: '2026-11-28T11:00:00.000Z' });
});
