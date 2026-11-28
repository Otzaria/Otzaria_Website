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

test('בתוך חלון המנוחה — סגור, Retry-After עד סופו (לכל היותר שעה, לפחות דקה); מחוץ לו — פתוח', () => {
  assert.deepEqual(restGate(new Date('2026-11-28T10:00:00Z')), { closed: true, retryAfter: 3600 });
  assert.deepEqual(restGate(at(E, -30 * 60_000)), { closed: true, retryAfter: 1800 });
  assert.deepEqual(restGate(at(E, -10_000)), { closed: true, retryAfter: 60 });
  assert.deepEqual(restGate(at(S)), { closed: true, retryAfter: 3600 }, 'השקיעה — בפנים');
  assert.deepEqual(restGate(at(E)), { closed: false }, 'צאת הכוכבים — בחוץ');
  assert.deepEqual(restGate(at(S, -1)), { closed: false });
  assert.deepEqual(restGate(new Date('2026-09-15T10:00:00Z')), { closed: false }, 'יום שלישי');
  // יום הכיפורים תשפ"ז (שני 21.9.2026, שעון קיץ UTC+3)
  assert.equal(restGate(new Date('2026-09-21T09:00:00Z')).closed, true);
});

test('השעות הקבועות שהוחלפו (שישי 12:00 עד מוצאי שבת 22:00) — מחוץ לזמני השבת, השער פתוח', () => {
  assert.deepEqual(restGate(new Date('2026-11-27T10:00:00Z')), { closed: false }, 'שישי 12:00');
  assert.deepEqual(restGate(new Date('2026-11-27T14:00:00Z')), { closed: false }, 'שישי 16:00, לפני השקיעה');
  assert.deepEqual(restGate(new Date('2026-11-28T15:30:00Z')), { closed: false }, 'מוצאי שבת 17:30');
  assert.deepEqual(restGate(new Date('2026-11-28T19:59:00Z')), { closed: false }, 'מוצאי שבת 21:59');
});

test('חלון שמתחיל בתוך משך ה-lease הקרוב — מזוהה; חלון רחוק או נוכחי — לא', () => {
  const ahead = restWindowAhead(new Date('2026-11-27T14:28:00Z'), 600_000);
  assert.deepEqual([ahead.start.toISOString(), ahead.end.toISOString(), ahead.retryAfter], [S, E, 3600]);
  assert.equal(restWindowAhead(new Date('2026-11-27T14:25:00Z'), 600_000), null);
  assert.equal(restWindowAhead(new Date('2026-11-27T10:00:00Z'), 600_000), null, 'שישי 12:00 — השקיעה עוד רחוקה');
  assert.equal(restWindowAhead(new Date('2026-09-15T10:00:00Z'), 600_000), null);
  assert.equal(restWindowAhead(new Date('2026-11-28T10:00:00Z'), 600_000), null, 'כבר בתוך החלון — זה תפקיד restGate');
});

test('נכשל-סגור: לוח שנה שזורק → סגור שעה', () => {
  const broken = () => { throw new Error('calendar changed'); };
  assert.deepEqual(restGate(new Date('2026-09-15T10:00:00Z'), { windows: broken }), { closed: true, retryAfter: 3600 });
  assert.equal(restWindowAhead(new Date('2026-09-15T10:00:00Z'), 600_000, { windows: broken }).retryAfter, 3600);
});
