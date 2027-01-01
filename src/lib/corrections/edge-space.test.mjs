/**
 * תיקון הרווח שבקצה הבחירה של המדווח (isEdgeSpaceRepair) והניתוב שלו (routeVerifyDecision). הרצה: npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { isEdgeSpaceRepair, routeVerifyDecision } from './verify-protocol.js';

const ORIG = 'אמר פטוט דאין זה';
const PROPOSED = 'אמר פשוטדאין זה';
const SERVICE = 'אמר פשוט דאין זה';
const repair = (originalLine, proposedLine, serviceLine) => isEdgeSpaceRepair({ originalLine, proposedLine, serviceLine });

test('רווח שנשמט חוזר, רווח כפול מוסר', () => {
  assert.equal(repair(ORIG, PROPOSED, SERVICE), true);
  assert.equal(repair(ORIG, 'אמר פשוט  דאין זה', SERVICE), true);
  assert.equal(repair(ORIG, 'אמרפשוטדאין זה', SERVICE), true);
});

test('כל הבדל אחר נדחה', () => {
  assert.equal(repair(ORIG, PROPOSED, PROPOSED), false);
  assert.equal(repair(ORIG, PROPOSED, ORIG), false);
  assert.equal(repair(ORIG, PROPOSED, 'אמר פשות דאין זה'), false);
  assert.equal(repair(ORIG, PROPOSED, 'אמר פשוט דאין זה.'), false);
  assert.equal(repair(ORIG, 'אמרפשוטדאיןזה', SERVICE), false, 'שלושה רווחים');
  assert.equal(repair('אמר פשוט דאין זה', 'אמר פשוטדאין זה', 'אמר פשוט דא ין זה'), false, 'אין תיקון של אותיות');
  assert.equal(repair(ORIG, PROPOSED, 'אמר פשוט\u00a0דאין זה'), false);
  assert.equal(repair(null, PROPOSED, SERVICE), false);
});

const value = (over = {}, change = {}) => ({
  decision: 'approved', approvalScope: 'technical_and_content', reasonKnown: true, trialRule: 'approve_lexical_ocr_edge_space',
  change: { path: 'א.txt', lineIndex: 2, baseBlobSha: 'a', repo: 'r', originalLine: ORIG, newLine: SERVICE, ...change }, ...over,
});
const ctx = (over = {}) => ({
  requestedScope: 'technical_and_content', siteAuthority: 'technical_and_content', autoPublish: true, autoRejectAllowed: false,
  sentNewLine: PROPOSED, sentOriginalLine: ORIG, sentPath: 'א.txt', sentLineIndex: 2, sentBlobSha: 'a', sentRepo: 'r',
  manualActive: false, finalState: false, localAlreadyFixedVerified: false, ...over,
});
const MODIFIED = { route: 'manual', handoffReason: 'service_modified_proposal', serviceRevision: true };

test('ניתוב: תיקון רווח עם הסיומת → פרסום', () => {
  assert.deepEqual(routeVerifyDecision(value(), ctx()), { route: 'publish', spaceRepaired: true });
});

test('ניתוב: בלי הסיומת, מקור אחר, שינוי נוסף או אישור שאינו מתפרסם → הצעת השירות למתנדב', () => {
  for (const [v, c] of [
    [value({ trialRule: 'approve_lexical_ocr' }), ctx()], [value({ trialRule: null }), ctx()],
    [value({}, { originalLine: `${ORIG} ` }), ctx()], [value({}, { newLine: `${SERVICE}א` }), ctx()],
    [value({ approvalScope: 'technical_only' }), ctx()], [value(), ctx({ autoPublish: false })], [value(), ctx({ inexactMatch: true })],
  ]) assert.deepEqual(routeVerifyDecision(v, c), MODIFIED);
});

test('כלל הרווחים: התיקון כולו ברווחים, והרווח שבקצה חזר → פרסום; בכלל אחר → למתנדב', () => {
  const o = 'אין אומר ין המסייע';
  const sent = 'אין אומריןהמסייע';
  const back = 'אין אומרין המסייע';
  const c = ctx({ sentNewLine: sent, sentOriginalLine: o });
  const v = (trialRule, newLine = back) => value({ trialRule }, { originalLine: o, newLine });
  assert.deepEqual(routeVerifyDecision(v('approve_spacing_edge_space'), c), { route: 'publish', spaceRepaired: true });
  assert.deepEqual(routeVerifyDecision(v('approve_lexical_ocr_edge_space'), c), MODIFIED);
  assert.deepEqual(routeVerifyDecision(v('approve_spacing_edge_space', 'אין אומרים המסייע'), c), MODIFIED);
  assert.deepEqual(routeVerifyDecision(value({ trialRule: 'approve_spacing_edge_space' }), ctx()), MODIFIED, 'כלל הרווחים אינו משנה אותיות');
});
