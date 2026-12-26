import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ErrorReport from '../../models/ErrorReport.js';
import CorrectionEvent from '../../models/CorrectionEvent.js';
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
const withoutTarget = (problem) => (r) => { r.link_problem = problem; delete r.proposed_target; };

test('link problem: an old link report gives the same answer and the same saved document as before', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const body = payload('old');
  const result = await post(body);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    success: true, accepted: true, reportId: 'old', savedToDatabase: true, correction_supported: true,
    link_target_supported: true, email_sent: true, duplicate: false, message: 'הדיווח נקלט',
  });
  const stored = await ErrorReport.findOne({ reportId: 'old' }).lean();
  assert.equal('linkProblem' in stored, false);
  assert.equal(stored.proposedTarget, body.proposed_target);
  assert.equal(stored.contentDigest, body.content_digest);
  const explicit = await post(payload('explicit', (r) => { r.link_problem = 'target'; }));
  assert.equal(explicit.body.link_problem_supported, undefined);
  assert.equal('linkProblem' in await ErrorReport.findOne({ reportId: 'explicit' }).lean(), false);
});

for (const problem of ['not_a_link', 'wrong_target']) {
  test(`link problem: "${problem}" without a target is saved for registry review and acknowledged`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const body = payload(problem, withoutTarget(problem));
    const result = await post(body);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.link_target_supported, true);
    assert.equal(result.body.link_problem_supported, true);
    const stored = await ErrorReport.findOne({ reportId: problem }).lean();
    assert.equal(stored.reportKind, 'link_target');
    assert.equal(stored.linkProblem, problem);
    assert.equal(stored.proposedTarget, null);
    assert.deepEqual(stored.linkContext, body.link_context);
    assert.equal(stored.contentDigest, body.content_digest);
    assert.equal(stored.state, 'email_only');
    assert.deepEqual(stored.dispatch, { verify: false, publish: false });
    assert.equal(scheduled, 0);
    const event = await CorrectionEvent.findOne({ report: stored._id, type: 'report_received' }).lean();
    assert.equal(event.data.reason, 'link_target_review');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, REPORTING_ERRORS_RECIPIENT);
    assert.equal(sent[0].cc, undefined);
    assert.match(sent[0].text, /סוג הבעיה:/);
    assert.match(sent[0].text, /היעד המוצע:\nלא צוין/);
  });
}

test('link problem: "wrong_target" keeps an optional proposed target exactly', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const target = '  ברכות ג ע״א\nבערך  ';
  const result = await post(payload('wrong-with-target', (r) => { r.link_problem = 'wrong_target'; r.proposed_target = target; }));
  assert.equal(result.status, 200);
  assert.equal((await ErrorReport.findOne({ reportId: 'wrong-with-target' }).lean()).proposedTarget, target);
  assert.ok(sent[0].text.includes(target));
});

test('link problem: a retry is idempotent, and another problem type under the same id conflicts', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const original = payload('retry', withoutTarget('not_a_link'));
  assert.equal((await post(original)).status, 200);
  const replay = await post(original);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.idempotent_replay, true);
  assert.equal(replay.body.link_problem_supported, true);
  assert.equal(replay.body.duplicate, true);
  for (const mutate of [withoutTarget('wrong_target'), (r) => { r.link_problem = 'target'; }, (r) => { delete r.link_problem; }]) {
    const rejected = await post(payload('retry', mutate));
    assert.equal(rejected.status, 409);
    assert.equal(rejected.body.link_problem_supported, undefined);
  }
  assert.equal(await ErrorReport.countDocuments({ reportId: 'retry' }), 1);
  assert.equal((await ErrorReport.findOne({ reportId: 'retry' }).lean()).linkProblem, 'not_a_link');
  assert.equal(sent.length, 1);
});

test('link problem: an old report saved without the field is not replayed as a new problem type', async (t) => {
  if (db.skip) return t.skip(db.skip);
  assert.equal((await post(payload('legacy'))).status, 200);
  const rejected = await post(payload('legacy', (r) => { r.link_problem = 'wrong_target'; }));
  assert.equal(rejected.status, 409);
});

test('link problem: invalid values are rejected and nothing is saved or sent', async (t) => {
  if (db.skip) return t.skip(db.skip);
  for (const [id, mutate, error] of [
    ['bad-value', (r) => { r.link_problem = 'remove'; }, 'invalid_link_problem'],
    ['bad-type', (r) => { r.link_problem = 'not_a_link'; r.proposed_target = { html: '<b>' }; }, 'invalid_proposed_target'],
    ['target-empty', (r) => { r.link_problem = 'target'; r.proposed_target = ' '; }, 'proposed_target_required'],
    ['free-text', (r) => { r.report_kind = 'free_text'; delete r.link_context; delete r.proposed_target; r.link_problem = 'not_a_link'; }, 'link_target_fields_not_allowed'],
  ]) {
    const result = await post(payload(id, mutate));
    assert.equal(result.status, 400, id);
    assert.equal(result.body.error, error, id);
  }
  assert.equal(await ErrorReport.countDocuments({}), 0);
  assert.equal(sent.length, 0);
});
