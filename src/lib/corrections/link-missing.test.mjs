import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateIntakePayload } from './payload.js';
import { canonicalJson, contentDigestInput, sha256Hex } from './ocj1.js';
import { buildText, buildHtml } from '../errorReportLogic.js';

const fixture = JSON.parse(readFileSync(new URL('../../../docs/text-corrections/fixtures/link_target_report_schema2.json', import.meta.url), 'utf8'));
const problemFixtures = JSON.parse(readFileSync(new URL('../../../docs/text-corrections/fixtures/link_problem_reports_schema2.json', import.meta.url), 'utf8'));

/** A missing link: no link exists, so the context has the source and the marked text only. */
function missingLink(mutate = () => {}) {
  const payload = structuredClone(fixture.payload);
  delete payload.content_digest;
  const c = payload.link_context;
  payload.link_problem = 'missing_link';
  delete payload.proposed_target;
  payload.link_context = {
    version: 1, line_index_base: 1, sourceBook: c.sourceBook, sourceLines: c.sourceLines,
    sourceReference: c.sourceReference, sourceText: c.sourceText, readerReference: null,
    selectedText: 'ברכות',
    selection: { start: 4, end: 9, unit: 'utf16_code_units', coordinate_space: 'visible_text_with_notes' },
  };
  mutate(payload);
  return payload;
}

test('missing link: a report without any existing link is accepted with or without a proposed target', () => {
  for (const proposed of [undefined, null, '', 'ברכות ב ע״א']) {
    const input = missingLink((p) => { if (proposed !== undefined) p.proposed_target = proposed; });
    const result = validateIntakePayload(input);
    assert.equal(result.ok, true, `${proposed}: ${result.error}`);
    assert.equal(result.kind, 'link_target');
    assert.equal(result.linkProblem, 'missing_link');
    assert.equal(result.proposedTarget, proposed ?? null);
    assert.deepEqual(result.linkContext, input.link_context);
    const digestInput = contentDigestInput(input);
    assert.equal(digestInput.link_problem, 'missing_link');
    assert.deepEqual(digestInput.link_context, input.link_context);
    assert.equal(result.contentDigest, sha256Hex(canonicalJson(digestInput)));
  }
});

test('missing link: the selection position is optional and may be unknown', () => {
  assert.equal(validateIntakePayload(missingLink((p) => { delete p.link_context.selection; })).ok, true);
  assert.equal(validateIntakePayload(missingLink((p) => { p.link_context.selection = null; })).ok, true);
  assert.equal(validateIntakePayload(missingLink((p) => { p.link_context.selection.start = null; p.link_context.selection.end = null; })).ok, true);
});

test('missing link: source book, source lines and the marked text are required; target fields are not allowed', () => {
  const cases = [
    ['no marked text', (p) => { delete p.link_context.selectedText; }, 'invalid_missing_link_context'],
    ['blank marked text', (p) => { p.link_context.selectedText = ' \n '; }, 'invalid_missing_link_context'],
    ['huge marked text', (p) => { p.link_context.selectedText = 'א'.repeat(20_001); }, 'invalid_missing_link_context'],
    ['no source book', (p) => { delete p.link_context.sourceBook; }, 'invalid_missing_link_context'],
    ['no source lines', (p) => { delete p.link_context.sourceLines; }, 'invalid_missing_link_context'],
    ['forged book', (p) => { p.link_context.sourceBook.book_key = 'x'; }, 'invalid_link_book'],
    ['reversed lines', (p) => { p.link_context.sourceLines.last = 1; }, 'invalid_link_lines'],
    ['context version', (p) => { p.link_context.version = 2; }, 'invalid_missing_link_context'],
    ['zero-based lines', (p) => { p.link_context.line_index_base = 0; }, 'invalid_missing_link_context'],
    ['a target book', (p) => { p.link_context.targetBook = fixture.payload.link_context.targetBook; }, 'invalid_missing_link_context'],
    ['a connection type', (p) => { p.link_context.connectionType = 'LINKER'; }, 'invalid_missing_link_context'],
    ['an existing anchor', (p) => { p.link_context.anchor = fixture.payload.link_context.anchor; }, 'invalid_missing_link_context'],
    ['raw coordinates', (p) => { p.link_context.selection.coordinate_space = 'raw_text'; }, 'invalid_link_anchor'],
    ['reversed selection', (p) => { p.link_context.selection.end = 1; }, 'invalid_link_anchor'],
    ['unknown selection field', (p) => { p.link_context.selection.label = 'x'; }, 'invalid_link_anchor'],
    ['row mismatch', (p) => { p.location.line_index += 1; }, 'link_location_mismatch'],
    ['book mismatch', (p) => { p.location.book_id += 1; }, 'link_location_mismatch'],
    ['source text too long', (p) => { p.link_context.sourceText = 'א'.repeat(100_001); }, 'link_source_text_too_long'],
    ['target not a string', (p) => { p.proposed_target = ['x']; }, 'invalid_proposed_target'],
  ];
  for (const [name, mutate, error] of cases) {
    const result = validateIntakePayload(missingLink(mutate));
    assert.equal(result.ok, false, name);
    assert.equal(result.error, error, name);
  }
});

test('missing link: an existing-link context cannot be sent as a missing link, nor the reverse', () => {
  const withExisting = structuredClone(fixture.payload);
  delete withExisting.content_digest;
  withExisting.link_problem = 'missing_link';
  assert.equal(validateIntakePayload(withExisting).error, 'invalid_missing_link_context');
  const reverse = missingLink((p) => { p.link_problem = 'wrong_target'; });
  assert.equal(validateIntakePayload(reverse).error, 'invalid_link_context');
});

test('missing link: the e-mail names the problem and shows the marked text, without target rows', () => {
  const payload = missingLink((p) => { p.report_id = 'm1'; p.proposed_target = '<i>ברכות ב</i>'; });
  const text = buildText(payload);
  const html = buildHtml(payload);
  assert.match(text, /סוג הבעיה:\nקישור חסר/);
  assert.match(text, /הטקסט המסומן:\nברכות/);
  assert.match(text, /היעד המוצע:\n<i>ברכות ב<\/i>/);
  assert.doesNotMatch(text, /יעד הקישור הנוכחי/);
  assert.match(html, /&lt;i&gt;ברכות ב&lt;\/i&gt;/);
  assert.doesNotMatch(html, /<i>ברכות ב<\/i>/);
  assert.match(buildText(missingLink((p) => { p.report_id = 'm2'; })), /היעד המוצע:\nלא צוין/);
});

test('missing link: the shared fixture has a missing-link case', () => {
  assert.ok(problemFixtures.cases.some((c) => c.payload.link_problem === 'missing_link'));
});
