import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ErrorReport from '../../models/ErrorReport.js';
import { startMongo } from './testing/mongo.js';
import { getCorrectionsConfig } from './config.js';
import { handleReportingErrorsPost } from './reporting-handler.js';
import { notifyReportByEmail } from './report-email.js';
import { computeContentDigest } from './ocj1.js';
import { REPORTING_ERRORS_RECIPIENT } from '../errorReportLogic.js';

const fixture = JSON.parse(readFileSync(new URL('../../../docs/text-corrections/fixtures/link_target_report_schema2.json', import.meta.url)));
const config = getCorrectionsConfig({
  CORRECTIONS_VERIFY_ENABLED: '1', CORRECTIONS_VERIFY_URL: 'http://127.0.0.1:9', CORRECTIONS_VERIFY_SECRET: 'test',
  DICTA_LIBRARY_GITHUB_TOKEN: 'test',
}, { publishMode: 'pr' });
const smtp = { SMTP_HOST: 'test.invalid', SMTP_PORT: '587', SMTP_USER: 'test', SMTP_PASS: 'test', SMTP_FROM: 'sender@example.org' };
const previousSmtp = Object.fromEntries(Object.keys(smtp).map((key) => [key, process.env[key]]));
let db;
let sent;
let scheduled;

before(async () => { db = await startMongo(); Object.assign(process.env, smtp); });
after(async () => {
  if (db && !db.skip) await db.stop();
  for (const [key, value] of Object.entries(previousSmtp)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});
beforeEach(async () => { if (db && !db.skip) await db.reset(); sent = []; scheduled = 0; });

function payload(id, mutate = () => {}) {
  const body = structuredClone(fixture.payload);
  body.report_id = id;
  mutate(body);
  body.content_digest = computeContentDigest(body);
  return body;
}

async function notify(body, options) {
  return notifyReportByEmail(body, { ...options, transportFactory: () => ({ sendMail: async (mail) => { sent.push(mail); } }) });
}

async function post(body, overrides = {}) {
  const response = await handleReportingErrorsPost(new Request('http://localhost/api/reportingerrors', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { config, connectDB: async () => {}, rateLimit: () => true, notify, schedule: () => { scheduled++; }, ...overrides });
  return { status: response.status, body: await response.json() };
}
function missingLink(id, mutate = () => {}) {
  return payload(id, (p) => {
    const c = p.link_context;
    p.link_problem = 'missing_link';
    delete p.proposed_target;
    p.link_context = {
      version: 1, line_index_base: 1, sourceBook: c.sourceBook, sourceLines: c.sourceLines,
      sourceReference: c.sourceReference, sourceText: c.sourceText, readerReference: null,
      selectedText: 'ברכות', selection: { start: 4, end: 9, unit: 'utf16_code_units', coordinate_space: 'visible_text_with_notes' },
    };
    mutate(p);
  });
}

test('missing link: saved for the Otzaria team only, also for a Sefaria book, and acknowledged', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const body = missingLink('missing');
  const result = await post(body);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.link_target_supported, true);
  assert.equal(result.body.link_problem_supported, true);
  const stored = await ErrorReport.findOne({ reportId: 'missing' }).lean();
  assert.equal(stored.reportKind, 'link_target');
  assert.equal(stored.linkProblem, 'missing_link');
  assert.equal(stored.proposedTarget, null);
  assert.deepEqual(stored.linkContext, body.link_context);
  assert.equal(stored.sourceFolder, 'sefaria');
  assert.equal(stored.state, 'email_only');
  assert.deepEqual(stored.dispatch, { verify: false, publish: false });
  assert.equal(scheduled, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, REPORTING_ERRORS_RECIPIENT);
  assert.equal(sent[0].cc, undefined);
  assert.match(sent[0].text, /סוג הבעיה:\nקישור חסר/);
  assert.match(sent[0].text, /הטקסט המסומן:\nברכות/);
});

test('missing link: a retry is idempotent; a changed marked text or target under the same id conflicts', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const original = missingLink('retry');
  assert.equal((await post(original)).status, 200);
  const replay = await post(original);
  assert.equal(replay.body.idempotent_replay, true);
  assert.equal(replay.body.link_problem_supported, true);
  for (const mutate of [(p) => { p.link_context.selectedText = 'ברכות ב'; }, (p) => { p.proposed_target = 'ברכות ב ע״א'; }]) {
    assert.equal((await post(missingLink('retry', mutate))).status, 409);
  }
  assert.equal(await ErrorReport.countDocuments({ reportId: 'retry' }), 1);
  assert.equal(sent.length, 1);
});

test('missing link: a malformed report is rejected and nothing is saved or sent', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const result = await post(missingLink('bad', (p) => { p.link_context.connectionType = 'LINKER'; }));
  assert.deepEqual([result.status, result.body.error], [400, 'invalid_missing_link_context']);
  assert.equal(await ErrorReport.countDocuments({}), 0);
  assert.equal(sent.length, 0);
});
