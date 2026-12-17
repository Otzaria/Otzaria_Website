/**
 * כלל בניסיון (trial_rule) ותפקיד הראיה (evidence[].role): סניטציה, תוויות ובחירת מצב הפרסום. הרצה: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeEvidence, sanitizeEvidenceRole, sanitizeTrialRule, validateVerifyResponse } from './verify-protocol.js';
import { evidenceRoleLabel, TRIAL_RULE_LABEL } from './states.js';
import { deriveLabels } from './labels.js';
import { publishModeFor, packagePublishMode } from './worker.js';

test('role: ערכים מוכרים עוברים; copy_of עם קבוצה חתוכה ל-40; כל השאר נשמט', () => {
  for (const r of ['same_work_witness', 'quotation', 'weak_lexical']) assert.equal(sanitizeEvidenceRole(r), r);
  assert.equal(sanitizeEvidenceRole('copy_of:g1'), 'copy_of:g1');
  assert.equal(sanitizeEvidenceRole(`copy_of:${'x'.repeat(100)}`), `copy_of:${'x'.repeat(40)}`);
  assert.equal(sanitizeEvidenceRole('copy_of:a\u0000‮b'), 'copy_of:a b');
  for (const bad of ['copy_of:', 'copy_of:   ', 'copy_of', 'witness', 'SAME_WORK_WITNESS', '', null, 3, {}, undefined]) {
    assert.equal(sanitizeEvidenceRole(bad), null, String(bad));
  }
});

test('role בראיות: נשמר כשמוכר; בלי role (או לא מוכר) הפריט זהה לקודם, בלי המפתח', () => {
  const [a, b, c] = sanitizeEvidence([
    { kind: 'parallel_text', snippet: 'x', supports: 'fix', role: 'quotation' },
    { kind: 'parallel_text', snippet: 'y', supports: 'fix' },
    { kind: 'scan_ocr', snippet: 'z', role: 'מוזר' },
  ]);
  assert.equal(a.role, 'quotation');
  assert.equal('role' in b, false);
  assert.equal('role' in c, false);
  assert.deepEqual(Object.keys(b).sort(), ['assetId', 'edition', 'kind', 'page', 'ref', 'score', 'snippet', 'source', 'supports']);
});

test('trial_rule: רק באישור, רק מזהה תקין', () => {
  assert.equal(sanitizeTrialRule('approve_quote_lexical', 'approved'), 'approve_quote_lexical');
  assert.equal(sanitizeTrialRule(' approve_textlayer_scan_lexical ', 'approved'), 'approve_textlayer_scan_lexical');
  assert.equal(sanitizeTrialRule('approve_quote_lexical', 'needs_review'), null);
  assert.equal(sanitizeTrialRule('approve_quote_lexical', 'rejected'), null);
  for (const bad of ['', '   ', 'Approve', 'a-b', 'a b', 'x'.repeat(65), 5, null, undefined, {}]) assert.equal(sanitizeTrialRule(bad, 'approved'), null, String(bad));
});

test('תשובה בלי trial_rule/role → trialRule=null והראיות כמו קודם', () => {
  const request = { request_id: 'r1', report_id: 'rep', proposal_revision: 1 };
  const body = {
    api_version: '1', request_id: 'r1', report_id: 'rep', proposal_revision: 1, workflow_generation: 0, decision_id: 'd1',
    processing_status: 'completed', decision: 'needs_review', reason_code: 'content_doubtful', message: '', change: null,
    evidence: [{ kind: 'lexical', snippet: 's', supports: 'neither' }],
  };
  const v = validateVerifyResponse(body, { request, currentGeneration: 0, siteAuthority: 'technical_and_content' });
  assert.equal(v.ok, true);
  assert.equal(v.value.trialRule, null);
  assert.equal('role' in v.value.evidence[0], false);
  const withTrial = validateVerifyResponse({ ...body, trial_rule: 'approve_quote_lexical' }, { request, currentGeneration: 0, siteAuthority: 'technical_and_content' });
  assert.equal(withTrial.value.trialRule, null, 'needs_review עם trial_rule — מתעלמים');
});

test('תוויות: תפקיד הראיה ו"כלל בניסיון — PR"', () => {
  assert.equal(evidenceRoleLabel('same_work_witness'), 'עד מאותו חיבור');
  assert.equal(evidenceRoleLabel('quotation'), 'ציטוט בחיבור אחר');
  assert.equal(evidenceRoleLabel('copy_of:g1'), 'עותק של אותו נוסח (נספר כמקור אחד)');
  assert.equal(evidenceRoleLabel('weak_lexical'), 'ראיה מילונית חלשה');
  for (const none of [undefined, null, '', 'copy_of', 'toString', 'other']) assert.equal(evidenceRoleLabel(none), null, String(none));
  assert.ok(deriveLabels({ verification: { trialRule: 'approve_quote_lexical' } }).some((l) => l.id === 'trial_rule' && l.text === TRIAL_RULE_LABEL));
  assert.equal(deriveLabels({ verification: {} }).some((l) => l.id === 'trial_rule'), false);
});

test('מצב פרסום לחבילה: pr גובר על direct; בלי סימון — המצב הכללי; ערך זר — null (לעולם לא direct)', () => {
  const direct = { publish: { mode: 'direct' } };
  const pr = { publish: { mode: 'pr' } };
  assert.equal(publishModeFor({ publishMode: 'pr' }, direct), 'pr');
  assert.equal(publishModeFor({ publishMode: 'pr' }, pr), 'pr');
  assert.equal(publishModeFor({ publishMode: null }, direct), 'direct');
  assert.equal(publishModeFor({}, direct), 'direct');
  assert.equal(publishModeFor({}, pr), 'pr');
  assert.equal(publishModeFor({ publishMode: 'direct' }, direct), null);
  assert.equal(publishModeFor({ publishMode: 'x' }, direct), null);
});

test('חבילה שהשירות אישר: PR בלבד לכלל בניסיון, לשורה שלא אותרה כלשונה (rebased/tags) ולמקור שאותר מראש; אחרת לפי המצב הכללי', () => {
  assert.equal(packagePublishMode({ trialRule: 'approve_lm_ocr' }, { matchBasis: null }), 'pr');
  assert.equal(packagePublishMode({ trialRule: null }, { matchBasis: 'rebased' }), 'pr');
  assert.equal(packagePublishMode({ trialRule: null }, { matchBasis: 'tags' }), 'pr');
  assert.equal(packagePublishMode({ trialRule: null }, { matchBasis: null, prelocated: true }), 'pr');
  assert.equal(packagePublishMode({}, {}), null);
  assert.equal(packagePublishMode({}, null), null);
});
