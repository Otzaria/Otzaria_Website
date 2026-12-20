/**
 * השמטת סימן ?/! שהמדווח הוסיף להצעה (isAddedMarkDrop) והניתוב שלה (routeVerifyDecision). הרצה: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAddedMarkDrop, routeVerifyDecision } from './verify-protocol.js';
import { deriveLabels } from './labels.js';
import { MARK_DROPPED_LABEL } from './states.js';

const drop = (originalLine, proposedLine, serviceLine) => isAddedMarkDrop({ originalLine, proposedLine, serviceLine });

test('סימן שהמדווח הוסיף והשירות השמיט → מתקבל', () => {
  assert.equal(drop('אמר ימיהו לא', 'אמר ומיהו? לא', 'אמר ומיהו לא'), true);
  assert.equal(drop('אמר ימיהו', 'אמר ומיהו!', 'אמר ומיהו'), true);
  assert.equal(drop('אמר ימיהו', 'אמר ומיהו?!', 'אמר ומיהו'), true, 'שני סימנים צמודים');
  assert.equal(drop('אמר ימיהו', 'אמר ומיהו?!', 'אמר ומיהו?'), true, 'רק חלק מהסימנים שנוספו');
});

test('כמה סימנים שנוספו במקומות שונים → מתקבל; גם כשבשורה יש סימן מקורי שנשאר', () => {
  assert.equal(drop('אבג דהו זחט', 'אבד? דהו זחי!', 'אבד דהו זחי'), true);
  assert.equal(drop('אבג? דהו זחט', 'אבד? דהו זחי?', 'אבד? דהו זחי'), true, 'הסימן המקורי נשאר, הנוסף הושמט');
  assert.equal(drop('מה? אמר ימיהו', 'מה? אמר ומיהו?', 'מה? אמר ומיהו'), true);
});

test('סימן שהיה בשורה המקורית אינו ניתן להשמטה', () => {
  assert.equal(drop('מה ימיהו?', 'מה ומיהו?', 'מה ומיהו'), false);
  assert.equal(drop('אבג? דהו זחט', 'אבד? דהו זחי?', 'אבד דהו זחי?'), false, 'המקורי הושמט והנוסף נשאר');
  assert.equal(drop('מה! ימיהו', 'מה! ומיהו!', 'מה ומיהו!'), false);
});

test('כל שינוי נוסף מעבר להשמטת הסימן → נדחה', () => {
  assert.equal(drop('אמר ימיהו', 'אמר ומיהו?', 'אמר ומיהו '), false, 'רווח במקום הסימן');
  assert.equal(drop('אמר ימיהו', 'אמר ומיהו?', 'אמר  ומיהו'), false, 'רווח נוסף');
  assert.equal(drop('אמר ימיהו', 'אמר ומיהו?', 'אמרו ומיהו'), false, 'תיקון נוסף');
  assert.equal(drop('אמר ימיהו', 'אמר ומיהו?', 'אמר ימיהו'), false, 'חזרה למקורית — אין תיקון');
  assert.equal(drop('אמר ימיהו', 'אמר ומיהו?', 'אמר ומיהו?'), false, 'זהה להצעה — אינו השמטה');
  assert.equal(drop('אמר ימיהו', 'אמר ומיהו.', 'אמר ומיהו'), false, 'נקודה אינה בכלל');
  assert.equal(drop('אמר ימיהו', 'אמר ומיהו？', 'אמר ומיהו'), false, 'סימן שאלה ברוחב מלא אינו בכלל');
  assert.equal(drop('a', 'b?', 'c'), false);
  assert.equal(drop(null, 'x?', 'x'), false);
  assert.equal(drop('x', 'x?', 'x'), false);
});

test('תגיות HTML ותווים לא עבריים נשמרים בבתים', () => {
  assert.equal(drop('<b>ימיהו</b> לא', '<b>ומיהו?</b> לא', '<b>ומיהו</b> לא'), true);
  assert.equal(drop('<b>ימיהו</b> לא', '<b>ומיהו?</b> לא', '<b>ומיהו</ b> לא'), false);
});

// ---------------------------------------------------------------- routeVerifyDecision

const PATH = 'ספרים/א.txt';
const BLOB = 'a'.repeat(40);
const ORIG = 'אמר ימיהו לא';
const PROPOSED = 'אמר ומיהו? לא';
const SERVICE = 'אמר ומיהו לא';

const value = (over = {}, change = {}) => ({
  decision: 'approved', approvalScope: 'technical_and_content', reasonKnown: true, trialRule: 'approve_lexical_ocr_mark_dropped',
  change: { path: PATH, lineIndex: 2, baseBlobSha: BLOB, repo: 'Otzaria/otzaria-library', originalLine: ORIG, newLine: SERVICE, ...change },
  ...over,
});
const ctx = (over = {}) => ({
  requestedScope: 'technical_and_content', siteAuthority: 'technical_and_content', autoPublish: true, autoRejectAllowed: false,
  sentNewLine: PROPOSED, sentOriginalLine: ORIG, sentPath: PATH, sentLineIndex: 2, sentBlobSha: BLOB, sentRepo: 'Otzaria/otzaria-library',
  manualActive: false, finalState: false, localAlreadyFixedVerified: false, ...over,
});
const MODIFIED = { route: 'manual', handoffReason: 'service_modified_proposal', serviceRevision: true };

test('ניתוב: השמטת סימן שנוסף עם trial_rule → פרסום עם markDropped', () => {
  assert.deepEqual(routeVerifyDecision(value(), ctx()), { route: 'publish', markDropped: true });
});

test('ניתוב: בלי trial_rule → service_modified_proposal כמו היום', () => {
  assert.deepEqual(routeVerifyDecision(value({ trialRule: null }), ctx()), MODIFIED);
  assert.deepEqual(routeVerifyDecision(value({ trialRule: '' }), ctx()), MODIFIED);
  assert.deepEqual(routeVerifyDecision(value({ trialRule: undefined }), ctx()), MODIFIED);
});

test('ניתוב: סימן מקורי שהושמט, או שינוי נוסף → service_modified_proposal', () => {
  const orig = 'אמר ימיהו? לא';
  assert.deepEqual(routeVerifyDecision(value({}, { originalLine: orig }), ctx({ sentOriginalLine: orig })), MODIFIED);
  assert.deepEqual(routeVerifyDecision(value({}, { newLine: 'אמר ומיהו  לא' }), ctx()), MODIFIED);
  assert.deepEqual(routeVerifyDecision(value({}, { newLine: 'אמרו ומיהו לא' }), ctx()), MODIFIED);
});

test('ניתוב: השורה המקורית של השירות שונה ממה שנשלח, או בלי שורה מקורית בהקשר → service_modified_proposal', () => {
  assert.deepEqual(routeVerifyDecision(value({}, { originalLine: 'אמר ימיהו  לא' }), ctx()), MODIFIED);
  assert.deepEqual(routeVerifyDecision(value(), ctx({ sentOriginalLine: undefined })), MODIFIED);
});

test('ניתוב: השמטה תקינה אבל האישור לא היה מתפרסם → הצעת השירות למתנדב (כמו היום), לא ניתוב אחר', () => {
  assert.deepEqual(routeVerifyDecision(value({ approvalScope: 'technical_only' }), ctx()), MODIFIED);
  assert.deepEqual(routeVerifyDecision(value(), ctx({ autoPublish: false })), MODIFIED);
  assert.deepEqual(routeVerifyDecision(value(), ctx({ requestedScope: 'technical_only' })), MODIFIED);
  assert.deepEqual(routeVerifyDecision(value(), ctx({ inexactMatch: true })), MODIFIED);
  assert.deepEqual(routeVerifyDecision(value(), ctx({ manualActive: true })), { route: 'manual', handoffReason: 'manual_active' });
});

test('ניתוב: מיקום אחר → service_modified_proposal גם כשההבדל הוא רק סימן', () => {
  assert.deepEqual(routeVerifyDecision(value(), ctx({ sentLineIndex: 3 })), MODIFIED);
  assert.deepEqual(routeVerifyDecision(value(), ctx({ sentBlobSha: 'b'.repeat(40) })), MODIFIED);
});

test('ניתוב: שורה זהה להצעה עם trial_rule → פרסום רגיל, בלי markDropped', () => {
  assert.deepEqual(routeVerifyDecision(value({}, { newLine: PROPOSED }), ctx()), { route: 'publish' });
});

test('תווית לממשק המתנדבים', () => {
  assert.ok(deriveLabels({ verification: { markDropped: true } }).some((l) => l.id === 'mark_dropped' && l.text === MARK_DROPPED_LABEL));
  assert.equal(deriveLabels({ verification: { markDropped: false } }).some((l) => l.id === 'mark_dropped'), false);
});
