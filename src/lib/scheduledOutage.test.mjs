/**
 * scheduledOutage — חלון ההשבתה החד-פעמי לפי שעון ירושלים (חורף, UTC+2): 21:00–22:30 ב-17.12.2026.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduledOutage, outageJsonResponse, OUTAGE_WINDOW } from './scheduledOutage.js';
import { outageHtml, OM_ANI_CHOMA_URL } from './scheduledOutagePage.js';

const at = (iso) => new Date(iso);

test('מחוץ לחלון: דקה לפני ההתחלה, ויום לפני / אחרי', () => {
  assert.equal(scheduledOutage(at('2026-12-17T18:59:59Z')), null, '20:59:59 בירושלים');
  assert.equal(scheduledOutage(at('2026-12-16T19:30:00Z')), null, 'יום קודם באותה שעה');
  assert.equal(scheduledOutage(at('2026-12-18T19:30:00Z')), null, 'יום אחרי באותה שעה');
});

test('ההתחלה כוללת: 21:00:00 — 90 דקות עד הסוף', () => {
  const r = scheduledOutage(at('2026-12-17T19:00:00Z'));
  assert.equal(r.retryAfter, 5400);
  assert.equal(r.retryAt.toISOString(), '2026-12-17T20:30:00.000Z');
});

test('באמצע: Retry-After עד 22:30, ו-retryAt הוא הסוף', () => {
  const r = scheduledOutage(at('2026-12-17T19:45:30Z')); // 21:45:30
  assert.equal(r.retryAfter, 2670);
  assert.equal(r.retryAt.toISOString(), '2026-12-17T20:30:00.000Z');
});

test('הסוף לא כולל: 22:29:59 עדיין חסום (לפחות דקה), 22:30:00 פתוח', () => {
  const last = scheduledOutage(at('2026-12-17T20:29:59Z'));
  assert.equal(last.retryAfter, 60);
  assert.equal(scheduledOutage(at('2026-12-17T20:30:00Z')), null);
});

test('בשעון ירושלים ולא UTC: 21:00 UTC הוא 23:00 בירושלים — מחוץ לחלון', () => {
  assert.equal(scheduledOutage(at('2026-12-17T21:00:00Z')), null);
});

test('תשובת JSON: 503, Retry-After ו-retryAt, בלי מטמון', async () => {
  const res = outageJsonResponse(scheduledOutage(at('2026-12-17T19:00:00Z')));
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('retry-after'), '5400');
  assert.equal(res.headers.get('cache-control'), 'no-store, must-revalidate');
  const body = await res.json();
  assert.equal(body.error, 'scheduled_outage');
  assert.equal(body.retryAt, '2026-12-17T20:30:00.000Z');
});

test('דף ה-HTML: הנוסח, הקישור לחבורת "אום אני חומה", ורענון אוטומטי אחרי הסוף', () => {
  const html = outageHtml({ retryAfter: 5400 });
  assert.match(html, /<meta http-equiv="refresh" content="5405"/);
  assert.ok(html.includes(`<a href="${OM_ANI_CHOMA_URL}" target="_blank" rel="noopener noreferrer">חבורת אום אני חומה</a>`));
  for (const phrase of [
    'המכנסת בזמן זה לאסיפתה השנתית, להצלה מפגעי הטכנולוגיה, אתר ופורום אוצריא מושבתים מ־21:00 ועד 22:30.',
    'בהוקרה לאברכי הכוללים, בחורי הישיבות, ולומדי התורה המתנזרים מהאינטרנט,',
    'מערכת אוצריא',
  ]) assert.ok(html.includes(phrase), phrase);
});

test('הקישור מתפרק לכתובת המיכלול הנכונה (כולל העוגן עם המירכאות)', () => {
  const u = new URL(OM_ANI_CHOMA_URL);
  assert.equal(u.hostname, 'www.hamichlol.org.il');
  assert.equal(decodeURIComponent(u.pathname), '/הרב_צבי_מאיר_זילברברג');
  assert.equal(decodeURIComponent(u.hash), '#המאבק_בפגעי_הטכנולוגיה_וחבורת_"אום_אני_חומה"');
});

test('החלון מוגדר ל-17.12.2026 בין 21:00 ל-22:30', () => {
  assert.deepEqual({ ...OUTAGE_WINDOW }, { timeZone: 'Asia/Jerusalem', date: '2026-12-17', from: '21:00', to: '22:30' });
});
