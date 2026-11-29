/**
 * שער שבת/יו"ט של ה-API של שירות הבדיקה (rest-gate.js): אופליין, לפי חלונות המנוחה של pageProof/lease.js
 * (מהשקיעה בערב שבת/חג עד צאת הכוכבים במוצאי שבת/חג, בירושלים), ונכשל-סגור.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restGate, restWindowAhead } from './rest-gate.js';

// נובמבר 2026: שעון חורף, UTC+2. השבת: מהשקיעה בשישי 27.11 (16:35:31.394 בירושלים) עד צאת הכוכבים במוצאי
// שבת 28.11 (17:14:21.426) — אלה גם הזמנים של Hebcal, שלפיהם האתר עצמו נחסם.
const S = '2026-11-27T14:35:31.394Z';
const E = '2026-11-28T15:14:21.426Z';
const at = (iso, deltaMs = 0) => new Date(Date.parse(iso) + deltaMs);

test('בתוך חלון המנוחה — סגור, Retry-After עד סופו (שניות שלמות, לפחות דקה, בלי תקרה) ו-retryAt בסופו; מחוץ לו — פתוח', () => {
  assert.deepEqual(restGate(new Date('2026-11-28T10:00:00Z')), { closed: true, retryAfter: 18862, retryAt: at(E) });
  assert.deepEqual(restGate(at(E, -30 * 60_000)), { closed: true, retryAfter: 1800, retryAt: at(E) });
  // בדקה האחרונה — דקה, ו-retryAt בעוד דקה (כמו הכותרת)
  assert.deepEqual(restGate(at(E, -10_000)), { closed: true, retryAfter: 60, retryAt: at(E, 50_000) });
  assert.deepEqual(restGate(at(S)), { closed: true, retryAfter: 88731, retryAt: at(E) }, 'השקיעה — בפנים; כל השבת, יותר מיממה');
  assert.deepEqual(restGate(at(E)), { closed: false }, 'צאת הכוכבים — בחוץ');
  assert.deepEqual(restGate(at(S, -1)), { closed: false });
  assert.deepEqual(restGate(new Date('2026-09-15T10:00:00Z')), { closed: false }, 'יום שלישי');
  // יום הכיפורים תשפ"ז (שני 21.9.2026, שעון קיץ UTC+3): עד צאת הכוכבים במוצאי החג
  assert.deepEqual(restGate(new Date('2026-09-21T09:00:00Z')).retryAt, new Date('2026-09-21T16:13:31.082Z'));
  // השבת שאחרי — שישי 4.12.2026 17:00 בירושלים: עד מוצאי שבת 5.12 (17:14:20.619)
  assert.deepEqual(restGate(new Date('2026-12-04T15:00:00Z')), { closed: true, retryAfter: 87261, retryAt: new Date('2026-12-05T15:14:20.619Z') });
});

test('השעות הקבועות שהוחלפו (שישי 12:00 עד מוצאי שבת 22:00) — מחוץ לזמני השבת, השער פתוח', () => {
  assert.deepEqual(restGate(new Date('2026-11-27T10:00:00Z')), { closed: false }, 'שישי 12:00');
  assert.deepEqual(restGate(new Date('2026-11-27T14:00:00Z')), { closed: false }, 'שישי 16:00, לפני השקיעה');
  assert.deepEqual(restGate(new Date('2026-11-28T15:30:00Z')), { closed: false }, 'מוצאי שבת 17:30');
  assert.deepEqual(restGate(new Date('2026-11-28T19:59:00Z')), { closed: false }, 'מוצאי שבת 21:59');
});

test('חלון שמתחיל בתוך משך ה-lease הקרוב — מזוהה; חלון רחוק או נוכחי — לא', () => {
  // Retry-After עד סוף החלון שעוד לא התחיל — כל השבת, בלי תקרה
  const ahead = restWindowAhead(new Date('2026-11-27T14:28:00Z'), 600_000);
  assert.deepEqual([ahead.start.toISOString(), ahead.end.toISOString(), ahead.retryAfter, ahead.retryAt.toISOString()], [S, E, 89182, E]);
  assert.equal(restWindowAhead(new Date('2026-11-27T14:25:00Z'), 600_000), null);
  assert.equal(restWindowAhead(new Date('2026-11-27T10:00:00Z'), 600_000), null, 'שישי 12:00 — השקיעה עוד רחוקה');
  assert.equal(restWindowAhead(new Date('2026-09-15T10:00:00Z'), 600_000), null);
  assert.equal(restWindowAhead(new Date('2026-11-28T10:00:00Z'), 600_000), null, 'כבר בתוך החלון — זה תפקיד restGate');
});

test('נכשל-סגור: לוח שנה שזורק → סגור שעה (סוף החלון אינו ידוע)', () => {
  const broken = () => { throw new Error('calendar changed'); };
  const now = new Date('2026-09-15T10:00:00Z');
  const hour = new Date('2026-09-15T11:00:00Z');
  assert.deepEqual(restGate(now, { windows: broken }), { closed: true, retryAfter: 3600, retryAt: hour });
  assert.deepEqual(restWindowAhead(now, 600_000, { windows: broken }), { start: now, end: hour, retryAfter: 3600, retryAt: hour });
});
