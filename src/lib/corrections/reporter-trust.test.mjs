import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trustEmail, isTrustedRecord, reporterRecord } from './reporter-trust.js';
import { buildVerifyRequest } from './verify-protocol.js';

const human = (decision, extra = {}) => ({ source: 'volunteer', decision, actorId: 'v1', ...extra });

test('כתובת: אנונימי או פגום אינו מדווח', () => {
  assert.equal(trustEmail({ senderEmail: ' A@Example.org ' }), 'a@example.org');
  for (const senderEmail of ['unknown@otzaria.invalid', 'UNKNOWN@otzaria.INVALID', '', null, 'x']) assert.equal(trustEmail({ senderEmail }), null);
});

test('הסף: 30 אישורים, ודחייה אחת לכל היותר על כל 40', () => {
  for (const [approved, rejected, want] of [[29, 0, false], [30, 0, true], [39, 1, false], [40, 1, true], [79, 2, false], [80, 2, true]]) {
    assert.equal(isTrustedRecord({ approved, rejected }), want, `${approved}/${rejected}`);
  }
});

test('נספרות רק הכרעות של אנשים אחרים', () => {
  const reports = [
    { state: 'closed_published', decisions: [human('approved')] },
    { state: 'closed_already_fixed', decisions: [human('already_fixed')] },
    { state: 'closed_published', decisions: [{ source: 'service', decision: 'approved' }] },
    { state: 'closed_published', decisions: [human('approved', { actorId: 'me' })] },
    { state: 'closed_published', decisions: [human('approved', { stale: true })] },
    { state: 'closed_already_fixed', decisions: [{ source: 'system', decision: 'already_fixed' }] },
    { state: 'closed_rejected', decisions: [human('rejected')] },
    { state: 'closed_rejected', decisions: [human('approved'), { source: 'system', decision: 'rejected' }] },
    { state: 'closed_rejected', decisions: [{ source: 'system', decision: 'rejected' }] },
    { state: 'closed_rejected' },
  ];
  assert.deepEqual(reporterRecord(reports, new Set(['me'])), { approved: 2, rejected: 2 });
});

test('הבקשה לשירות: דגל בלבד, ורק כשהוא true', () => {
  const report = { _id: 'r', reportId: 'c', workflowGeneration: 1, senderEmail: 'a@example.org' };
  const revision = { revision: 1, originalLine: 'אבג', proposedText: 'אבד' };
  const build = (reporterTrusted) => buildVerifyRequest({ report, revision, requestId: 'q', requestedScope: 'technical_only', source: null, reporterTrusted });
  assert.equal(build(true).report.reporter_trusted, true);
  for (const v of [false, undefined, 1, 'true']) assert.equal('reporter_trusted' in build(v).report, false);
  assert.equal(JSON.stringify(build(true)).includes('example.org'), false);
});
