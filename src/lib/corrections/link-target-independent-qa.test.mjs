import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateIntakePayload } from './payload.js';
import { canonicalJson, computeContentDigest, contentDigestInput, sha256Hex } from './ocj1.js';
import {
  buildEmailBodies, buildHtml, buildText, computeContentHash, escapeHtml,
  getEmailRecipients, REPORTING_ERRORS_RECIPIENT, SEFARIA_ERRORS_RECIPIENT, SOURCE_EMAIL_MAPPING,
} from '../errorReportLogic.js';

const fixture = JSON.parse(readFileSync(new URL('../../../docs/text-corrections/fixtures/link_target_report_schema2.json', import.meta.url), 'utf8'));
const oldFixtures = JSON.parse(readFileSync(new URL('../../../docs/text-corrections/fixtures/digest_fixtures.json', import.meta.url), 'utf8'));
const fresh = () => {
  const payload = structuredClone(fixture.payload);
  delete payload.content_digest;
  return payload;
};

test('link target: the app wire fixture validates without normalizing its source identity or evidence', () => {
  const input = structuredClone(fixture.payload);
  const before = structuredClone(input);
  const result = validateIntakePayload(input);
  assert.equal(result.ok, true);
  assert.equal(result.kind, 'link_target');
  assert.equal(result.schemaVersion, 2);
  assert.equal(result.correction, null);
  assert.deepEqual(result.linkContext, input.link_context);
  assert.equal(result.proposedTarget, input.proposed_target);
  assert.equal(result.sourceHint.sourceFolder, 'sefaria');
  assert.equal(result.linkContext.sourceBook.source, 'o');
  assert.equal(result.linkContext.selectedAnchorIndex, null);
  assert.deepEqual(input, before);
  assert.deepEqual(contentDigestInput(input), fixture.digestInput);
  assert.equal(canonicalJson(contentDigestInput(input)), fixture.canonical);
  assert.equal(result.contentDigest, fixture.sha256);
});

test('link target: raw HTML, entities, combining marks, astral text and absent source text stay lossless', () => {
  const input = fresh();
  const exact = '  <b>שָׁלוֹם</b>\u00a0&amp; 😀\r\n  ';
  input.link_context.sourceText = exact;
  input.proposed_target = '  ברכות ב ע״א\nפסקה 2  ';
  const result = validateIntakePayload(input);
  assert.equal(result.ok, true);
  assert.equal(result.linkContext.sourceText, exact);
  assert.equal(result.proposedTarget, input.proposed_target);
  // Visible anchors may include rehydrated note bodies absent from sourceText.
  assert.ok(input.link_context.anchor.spans[1].end > exact.length);
  input.link_context.sourceText = null;
  assert.equal(validateIntakePayload(input).ok, true);
  input.link_context.anchor.offsetsAreRaw = true;
  input.link_context.anchor.coordinate_space = 'raw_text';
  assert.equal(validateIntakePayload(input).ok, true);
});

test('link target: malformed evidence cannot masquerade as a valid occurrence', () => {
  const cases = [
    ['schema 1', (p) => { p.schema_version = 1; }],
    ['no schema', (p) => { delete p.schema_version; }],
    ['missing context', (p) => { delete p.link_context; }],
    ['unknown context version', (p) => { p.link_context.version = 2; }],
    ['zero-based source lines', (p) => { p.link_context.line_index_base = 0; }],
    ['source row mismatch', (p) => { p.location.line_index += 1; }],
    ['source book mismatch', (p) => { p.location.book_id += 1; }],
    ['reversed source lines', (p) => { p.link_context.sourceLines.last = 1; }],
    ['reversed target lines', (p) => { p.link_context.targetLines.last = 1; }],
    ['unknown context field', (p) => { p.link_context.auto_apply = true; }],
    ['unknown book field', (p) => { p.link_context.sourceBook.book_key = 'forged'; }],
    ['unknown span field', (p) => { p.link_context.anchor.spans[0].target_ref = 'forged'; }],
    ['wrong offset unit', (p) => { p.link_context.anchor.unit = 'unicode_codepoints'; }],
    ['raw/visible contradiction', (p) => { p.link_context.anchor.offsetsAreRaw = true; }],
    ['target in raw coordinates', (p) => { p.link_context.targetAnchor.coordinate_space = 'raw_text'; }],
    ['legacy in visible coordinates', (p) => { p.link_context.legacySpan.coordinate_space = 'visible_text_with_notes'; }],
    ['reversed anchor', (p) => { p.link_context.anchor.end = 1; }],
    ['negative offset', (p) => { p.link_context.anchor.start = -1; }],
    ['fractional offset', (p) => { p.link_context.anchor.start = 0.5; }],
    ['unsafe offset', (p) => { p.link_context.anchor.start = Number.MAX_SAFE_INTEGER + 1; }],
    ['unknown span start', (p) => { p.link_context.anchor.spans[0].start = null; }],
    ['selected span outside list', (p) => { p.link_context.selectedAnchorIndex = 2; }],
    ['lone surrogate in source', (p) => { p.link_context.sourceText = '\ud800'; }],
    ['lone surrogate in proposal', (p) => { p.proposed_target = '\udc00'; }],
    ['missing proposal', (p) => { delete p.proposed_target; }],
    ['blank proposal', (p) => { p.proposed_target = ' \n\t'; }],
    ['text correction mixed in', (p) => { p.correction = { original_line: 'טקסט' }; }],
    ['typed evidence in free text', (p) => { p.report_kind = 'free_text'; }],
  ];
  for (const [name, mutate] of cases) {
    const input = fresh();
    mutate(input);
    const before = structuredClone(input);
    const result = validateIntakePayload(input);
    assert.equal(result.ok, false, name);
    assert.equal(result.status, 400, name);
    assert.deepEqual(input, before, name + ' must not be repaired silently');
  }
});

test('link target: size limits reject the evidence instead of silently truncating it', () => {
  for (const [mutate, error] of [
    [(p) => { p.link_context.sourceText = 'א'.repeat(100_001); }, 'link_source_text_too_long'],
    [(p) => { p.proposed_target = 'א'.repeat(2_001); }, 'proposed_target_too_long'],
  ]) {
    const input = fresh();
    mutate(input);
    const before = structuredClone(input);
    const result = validateIntakePayload(input);
    assert.equal(result.ok, false);
    assert.equal(result.status, 413);
    assert.equal(result.error, error);
    assert.deepEqual(input, before);
  }
  const limit = fresh();
  limit.link_context.sourceText = 'א'.repeat(100_000);
  limit.proposed_target = 'א'.repeat(2_000);
  assert.equal(validateIntakePayload(limit).ok, true);
  limit.link_context.anchor.spans = Array.from({ length: 257 }, () => ({ start: 1, end: 2, label: null }));
  assert.equal(validateIntakePayload(limit).ok, false);
});

test('link target: every material source, target and occurrence distinction changes both dedup identities', () => {
  const base = fresh();
  const changes = [
    ['proposed destination', (p) => { p.proposed_target += ' אחר'; }],
    ['library release', (p) => { p.library_version = '28'; }],
    ['source HTML', (p) => { p.link_context.sourceText += ' '; }],
    ['source version', (p) => { p.link_context.sourceBook.versionTitle += ' ב'; }],
    ['source namespace', (p) => { p.link_context.sourceBook.source = 'u'; }],
    ['source external library', (p) => { p.link_context.sourceBook.externalLibraryId = 'other'; }],
    ['target book', (p) => { p.link_context.targetBook.id += 1; }],
    ['target namespace', (p) => { p.link_context.targetBook.source = 'u'; }],
    ['target end line', (p) => { p.link_context.targetLines.last += 1; }],
    ['target end ref', (p) => { p.link_context.targetLines.heRefEnd += ':1'; }],
    ['second source occurrence', (p) => { p.link_context.anchor.spans[1].start += 1; }],
    ['selected occurrence', (p) => { p.link_context.selectedAnchorIndex = 1; }],
    ['coordinate space', (p) => {
      p.link_context.anchor.offsetsAreRaw = true;
      p.link_context.anchor.coordinate_space = 'raw_text';
    }],
  ];
  const digest = computeContentDigest(base);
  const emailHash = computeContentHash(base);
  for (const [name, mutate] of changes) {
    const changed = fresh();
    mutate(changed);
    assert.equal(validateIntakePayload(changed).ok, true, name);
    assert.notEqual(computeContentDigest(changed), digest, name);
    assert.notEqual(computeContentHash(changed), emailHash, name);
  }
  const repeat = fresh();
  repeat.report_id = 'new-attempt';
  repeat.sender_email = 'another@example.com';
  repeat.created_at = '2027-01-01T00:00:00Z';
  repeat.subject = 'כותרת אחרת';
  repeat.link_context = Object.fromEntries(Object.entries(repeat.link_context).reverse());
  assert.equal(computeContentDigest(repeat), digest);
  assert.equal(computeContentHash(repeat), emailHash);
});

test('link target: old canonical fixtures and existing email fingerprints remain stable', () => {
  for (const item of oldFixtures.cases) {
    assert.equal(canonicalJson(item.input), item.canonical, item.name);
    assert.equal(sha256Hex(item.canonical), item.sha256, item.name);
    if (item.kind !== 'content_digest') continue;
    const { line_index, v, ...raw } = item.input;
    assert.equal(v, 1);
    raw.location = { line_index };
    assert.equal(computeContentDigest(raw), item.sha256, item.name);
  }
  const old = {
    book_title: 'ספר', current_ref: 'פרק א', line_number: 12, selected_text: 'טקסט',
    error_details: 'הסבר', context_text: 'הקשר', source_folder: 'sefaria',
  };
  assert.equal(computeContentHash(old), '3449937bedd7a29531b0d61aa8ecff66af5b9371d590cda38abd9017e09b16f0');
  old.report_kind = 'text_correction';
  old.he_ref = 'ספר א:1';
  old.correction = {
    originalLine: 'אב ג', originalSelection: 'אב', proposedText: 'דה',
    selectionOffset: { unit: 'utf16_code_units', start: 0, end: 2 },
    contextBefore: '', contextAfter: ' ג',
  };
  assert.equal(computeContentHash(old), '089d629ba0b2d1a27f79eefd8056c37a0204ac8c33766f3431bdfc0904f96a56');
});

test('link target: every text source routes solely to Otzaria while existing source routing stays intact', () => {
  const sources = [null, '', 'unknown-source', ...Object.keys(SOURCE_EMAIL_MAPPING), 'a/SEFARIA/book.txt'];
  for (const source of sources) {
    assert.deepEqual(getEmailRecipients(source, 'link_target'), {
      primary: REPORTING_ERRORS_RECIPIENT, cc: null, isSefariaOnly: false,
    }, String(source));
  }
  for (const kind of [undefined, 'free_text', 'text_correction']) {
    assert.deepEqual(getEmailRecipients('sefaria', kind), {
      primary: SEFARIA_ERRORS_RECIPIENT, cc: SOURCE_EMAIL_MAPPING.Tashma, isSefariaOnly: true,
    });
    assert.deepEqual(getEmailRecipients('Pninim', kind), {
      primary: REPORTING_ERRORS_RECIPIENT, cc: SOURCE_EMAIL_MAPPING.Pninim, isSefariaOnly: false,
    });
  }
});

test('link target: email retains complete review evidence and escapes it in every HTML position', () => {
  const input = fresh();
  const attack = '</pre><script>throw "x"</script><img src=x onerror=alert(1)> &\'"';
  input.link_context.sourceText = 'א'.repeat(20_001) + attack;
  input.link_context.sourceBook.title = attack;
  input.link_context.sourceReference = attack;
  input.link_context.targetBook.title = attack;
  input.link_context.targetLines.heRef = attack;
  input.link_context.targetLines.heRefEnd = attack;
  input.proposed_target = attack + '\nיעד מוצע';
  input.error_details = attack;
  input.sender_email = attack;
  const bodies = buildEmailBodies(input);
  assert.equal(bodies.html, buildHtml(input));
  assert.equal(bodies.text, buildText(input));
  assert.ok(bodies.text.includes(JSON.stringify(input.link_context, null, 2)));
  assert.ok(bodies.text.includes(input.proposed_target));
  assert.ok(bodies.text.includes('sefaria'));
  assert.ok(bodies.text.includes('SeforimLibrary'));
  assert.ok(bodies.html.includes(escapeHtml(JSON.stringify(input.link_context, null, 2))));
  assert.ok(bodies.html.includes(escapeHtml(attack)));
  assert.ok(!bodies.html.includes('<script>'));
  assert.ok(!bodies.html.includes('<img src=x'));
  assert.equal((bodies.html.match(/<pre\b/g) ?? []).length, 1);
  assert.equal((bodies.html.match(/<\/pre>/g) ?? []).length, 1);
});
