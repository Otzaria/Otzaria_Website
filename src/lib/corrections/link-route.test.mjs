import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateIntakePayload } from './payload.js';
import { SEFARIA_LINK_TYPES, linkBelongsToSefaria } from './link-target.js';
import { reachesOtzariaInbox } from './report-email.js';
import {
  REPORTING_ERRORS_RECIPIENT,
  SEFARIA_ERRORS_RECIPIENT,
  buildEmailBodies,
  getEmailRecipients,
} from '../errorReportLogic.js';

const fixtures = JSON.parse(readFileSync(new URL('../../../docs/text-corrections/fixtures/link_problem_reports_schema2.json', import.meta.url), 'utf8'));
const byName = (name) => structuredClone(fixtures.cases.find((c) => c.name === name).payload);
const sefariaLink = () => byName('wrong_target_sefaria_link');

function variant(change) {
  const payload = sefariaLink();
  change(payload, payload.link_context);
  return payload;
}

const recipientsOf = (payload) => getEmailRecipients(payload.source_folder, payload.report_kind, payload);

test('link route: the shared Sefaria case validates and goes to Sefaria with a copy to Otzaria', () => {
  const payload = sefariaLink();
  assert.equal(validateIntakePayload(structuredClone(payload)).ok, true);
  assert.equal(linkBelongsToSefaria(payload), true);
  assert.deepEqual(recipientsOf(payload), {
    primary: SEFARIA_ERRORS_RECIPIENT,
    cc: REPORTING_ERRORS_RECIPIENT,
    isSefariaOnly: false,
    isSefariaLink: true,
  });
  assert.equal(reachesOtzariaInbox(payload.source_folder, payload.report_kind), true);
});

// type x provider of both books x namespaces x problem kind x old client
const OTZARIA_CASES = [
  ['LINKER (our linker)', (p, c) => { c.connectionType = 'LINKER'; }],
  ['COMMENTARY (derived links and reviewed corrections are ours too)', (p, c) => { c.connectionType = 'COMMENTARY'; }],
  ['REFERENCE (in-text refs resolved by us, retyped rows)', (p, c) => { c.connectionType = 'REFERENCE'; }],
  ['RELATED (Tur and Shulchan Arukh, parallel sections)', (p, c) => { c.connectionType = 'RELATED'; }],
  ['OTHER (rows downgraded by us)', (p, c) => { c.connectionType = 'OTHER'; }],
  ['TARGUM (schema inference)', (p, c) => { c.connectionType = 'TARGUM'; }],
  ['MIDRASH (reclassified provenance rows)', (p, c) => { c.connectionType = 'MIDRASH'; }],
  ['FOOTNOTES (our companion notes)', (p, c) => { c.connectionType = 'FOOTNOTES'; }],
  ['SOURCE (mirror: real type unknown)', (p, c) => { c.connectionType = 'SOURCE'; }],
  ['lower case type', (p, c) => { c.connectionType = 'mesorat_hashas'; }],
  ['target book not from Sefaria', (p, c) => { c.targetBook.sourceFolder = 'Tashma'; }],
  ['source book not from Sefaria', (p) => { p.source_folder = 'Dicta'; }],
  ['target book of the user', (p, c) => { c.targetBook.source = 'u'; }],
  ['source book of an attached library named sefaria', (p, c) => { c.sourceBook.source = 'd:sefaria'; }],
  ['old client: no targetBook.sourceFolder', (p, c) => { delete c.targetBook.sourceFolder; }],
  ['target provider unknown (null)', (p, c) => { c.targetBook.sourceFolder = null; }],
];

for (const [name, change] of OTZARIA_CASES) {
  test(`link route: ${name} -> Otzaria only`, () => {
    const payload = variant(change);
    assert.equal(linkBelongsToSefaria(payload), false);
    assert.deepEqual(recipientsOf(payload), { primary: REPORTING_ERRORS_RECIPIENT, cc: null, isSefariaOnly: false });
    const { text } = buildEmailBodies(payload, []);
    assert.match(text, /נתוני הקישור המלאים/);
  });
}

test('link route: a missing link and the older shared cases stay with Otzaria', () => {
  for (const c of fixtures.cases.filter((x) => x.name !== 'wrong_target_sefaria_link')) {
    assert.equal(linkBelongsToSefaria(c.payload), false, c.name);
    assert.equal(recipientsOf(c.payload).primary, REPORTING_ERRORS_RECIPIENT, c.name);
  }
  const missing = byName('missing_link');
  missing.link_context.targetBook = { source: 'o', sourceFolder: 'sefaria' };
  missing.link_context.connectionType = 'MESORAT_HASHAS';
  assert.equal(linkBelongsToSefaria(missing), false);
});

for (const type of SEFARIA_LINK_TYPES) {
  test(`link route: ${type} between two Sefaria books -> Sefaria`, () => {
    for (const problem of ['target', 'not_a_link', 'wrong_target']) {
      const payload = variant((p, c) => {
        c.connectionType = type;
        p.link_problem = problem;
        if (problem === 'target') p.proposed_target = 'ברכות ב ע״א';
      });
      assert.equal(linkBelongsToSefaria(payload), true, problem);
      assert.equal(recipientsOf(payload).primary, SEFARIA_ERRORS_RECIPIENT, problem);
      assert.equal(recipientsOf(payload).cc, REPORTING_ERRORS_RECIPIENT, problem);
    }
  });
}

test('link route: the validator accepts reports with and without the new field and rejects a bad one', () => {
  assert.equal(validateIntakePayload(variant((p, c) => { delete c.targetBook.sourceFolder; })).error, 'digest_mismatch');
  for (const name of ['not_a_link', 'wrong_target_without_target']) {
    assert.equal(validateIntakePayload(byName(name)).ok, true, name);
  }
  const tooLong = variant((p, c) => { c.targetBook.sourceFolder = 'x'.repeat(201); });
  assert.equal(validateIntakePayload(tooLong).error, 'invalid_link_book');
  const notString = variant((p, c) => { c.targetBook.sourceFolder = 7; });
  assert.equal(validateIntakePayload(notString).error, 'invalid_link_book');
  const onSource = variant((p, c) => { c.sourceBook.sourceFolder = 'sefaria'; });
  assert.equal(validateIntakePayload(onSource).error, 'invalid_link_book');
});

test('link route: the mail to Sefaria is readable for them and has no internal data', () => {
  const payload = variant((p, c) => {
    c.sourceReference = 'ספר המקור, סימן א';
    c.targetLines.heRef = 'ברכות ב׳ א:ג';
    c.targetLines.heRefEnd = 'ברכות ב׳ א:ה';
    p.error_details = 'הקישור <b>מפנה</b> לפסקה הבאה.';
  });
  const { html, text } = buildEmailBodies(payload, [REPORTING_ERRORS_RECIPIENT]);
  assert.match(text, /סוג הבעיה: הקישור לא נכון/);
  assert.match(text, /מקור הקישור: ספר המקור, סימן א/);
  assert.match(text, /קישור למקור: https:\/\/www\.sefaria\.org\//);
  assert.match(text, /יעד הקישור: ברכות ב׳ א:ג — ברכות ב׳ א:ה/);
  assert.ok(text.includes(`קישור ליעד: https://www.sefaria.org/${encodeURIComponent('ברכות ב׳ א:ג')}`));
  assert.match(text, /סוג הקישור: mesorat hashas/);
  assert.match(text, /הסבר המדווח:\nהקישור <b>מפנה<\/b> לפסקה הבאה\./);
  assert.match(text, new RegExp(`עותק נשלח גם ל: ${REPORTING_ERRORS_RECIPIENT}`));
  assert.ok(!text.includes('היעד המוצע'), 'no proposal, no empty section');
  for (const body of [html, text]) {
    assert.ok(!body.includes('נתוני הקישור המלאים'), 'no JSON evidence');
    assert.ok(!body.includes('"targetAnchor"'));
    assert.ok(!body.includes('אוצריא/'), 'no file paths');
    assert.ok(!/שורות (המקור|היעד)/.test(body), 'no line numbers');
  }
  assert.match(html, /הקישור &lt;b&gt;מפנה&lt;\/b&gt;/);
  assert.match(html, /<a href="https:\/\/www\.sefaria\.org\//);
});

test('link route: a proposal is shown to Sefaria when there is one', () => {
  const payload = variant((p) => { p.link_problem = 'target'; p.proposed_target = 'ברכות ג ע״א'; });
  assert.match(buildEmailBodies(payload, []).text, /היעד המוצע:\nברכות ג ע״א/);
});
