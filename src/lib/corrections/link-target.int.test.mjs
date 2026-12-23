import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ErrorReport from '../../models/ErrorReport.js';
import ChangePackage from '../../models/ChangePackage.js';
import CorrectionJob from '../../models/CorrectionJob.js';
import CorrectionEvent from '../../models/CorrectionEvent.js';
import User from '../../models/User.js';
import { startMongo } from './testing/mongo.js';
import { getCorrectionsConfig } from './config.js';
import { handleReportingErrorsPost } from './reporting-handler.js';
import { notifyReportByEmail } from './report-email.js';
import { computeContentDigest } from './ocj1.js';
import { runReportAction } from './actions.js';
import { getReportDetail, listReports } from './volunteer.js';
import { dispatchOutbox, prepareVerify, processPublishJob } from './worker.js';
import { REPORTING_ERRORS_RECIPIENT, SEFARIA_ERRORS_RECIPIENT, SOURCE_EMAIL_MAPPING } from '../errorReportLogic.js';

const fixture = JSON.parse(readFileSync(new URL('../../../docs/text-corrections/fixtures/link_target_report_schema2.json', import.meta.url)));
const config = getCorrectionsConfig({
  CORRECTIONS_VERIFY_ENABLED: '1', CORRECTIONS_VERIFY_URL: 'http://127.0.0.1:9', CORRECTIONS_VERIFY_SECRET: 'test',
  DICTA_LIBRARY_GITHUB_TOKEN: 'test',
}, { publishMode: 'pr' });
const now = new Date('2026-12-02T12:00:00Z');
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

test('typed link report persists exact evidence and acknowledges only durable intake, without text dispatch', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const body = payload('typed');
  const result = await post(body);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.link_target_supported, true);
  assert.equal(result.body.savedToDatabase, true);
  const stored = await ErrorReport.findOne({ reportId: 'typed' }).lean();
  assert.deepEqual(stored.linkContext, body.link_context);
  assert.equal(stored.proposedTarget, body.proposed_target);
  assert.equal(stored.contentDigest, body.content_digest);
  assert.equal(stored.sourceFolder, 'sefaria');
  assert.equal(stored.reportKind, 'link_target');
  assert.equal(stored.state, 'email_only');
  assert.equal(stored.manual.status, 'none');
  assert.equal(stored.verification.status, 'not_requested');
  assert.equal(stored.publish.status, 'not_ready');
  assert.equal(stored.dispatch.verify, false);
  assert.equal(stored.dispatch.publish, false);
  assert.equal(stored.proposals, undefined);
  assert.equal(scheduled, 0);
  const event = await CorrectionEvent.findOne({ report: stored._id, type: 'report_received' }).lean();
  assert.equal(event.data.reason, 'link_target_review');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, REPORTING_ERRORS_RECIPIENT);
  assert.equal(sent[0].cc, undefined);
  assert.ok(sent[0].text.includes(body.proposed_target));
  assert.ok(sent[0].text.includes(JSON.stringify(body.link_context, null, 2)));
});

test('all text origins route link reports only to Otzaria, preserving the real source folder', async (t) => {
  if (db.skip) return t.skip(db.skip);
  for (const origin of ['sefariaToOtzaria', 'wikiSource', 'Dicta', 'Pninim', 'MoreBooks']) {
    const result = await post(payload(origin, (body) => { body.source_folder = origin; }));
    assert.equal(result.status, 200);
    assert.equal((await ErrorReport.findOne({ reportId: origin }).lean()).sourceFolder, origin);
  }
  assert.equal(sent.length, 5);
  for (const mail of sent) { assert.equal(mail.to, REPORTING_ERRORS_RECIPIENT); assert.equal(mail.cc, undefined); }
});

test('ordinary Sefaria free-text and text-correction reports retain previous routing and acknowledgement', async (t) => {
  if (db.skip) return t.skip(db.skip);
  for (const kind of ['free_text', 'text_correction']) {
    const body = payload(kind, (r) => {
      r.report_kind = kind;
      delete r.link_context;
      delete r.proposed_target;
      if (kind === 'text_correction') r.correction = { original_line: 'מקור', original_selection: null, proposed_text: 'תיקון' };
    });
    const result = await post(body);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.link_target_supported, undefined);
    assert.equal(result.body.correction_supported, true);
    assert.equal(sent.at(-1).to, SEFARIA_ERRORS_RECIPIENT);
    assert.deepEqual(sent.at(-1).cc, [SOURCE_EMAIL_MAPPING.Tashma]);
  }
});

test('typed retry is idempotent; changed target or occurrence conflicts without overwriting or sending', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const original = payload('retry');
  assert.equal((await post(original)).status, 200);
  const replay = await post(original);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.link_target_supported, true);
  assert.equal(replay.body.idempotent_replay, true);
  for (const mutate of [(r) => { r.proposed_target += ' אחר'; }, (r) => { r.link_context.selectedAnchorIndex = 1; }]) {
    const rejected = await post(payload('retry', mutate));
    assert.equal(rejected.status, 409);
    assert.equal(rejected.body.link_target_supported, undefined);
  }
  assert.equal(await ErrorReport.countDocuments({ reportId: 'retry' }), 1);
  assert.equal(sent.length, 1);
  const stored = await ErrorReport.findOne({ reportId: 'retry' }).lean();
  assert.equal(stored.proposedTarget, original.proposed_target);
  assert.equal(stored.linkContext.selectedAnchorIndex, null);
});

test('a recurring link problem in a later library release notifies reviewers again', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const make = (id, release) => payload(id, (r) => {
    r.library_version = release;
    r.location.library_build_id = release;
  });
  assert.equal((await post(make('original', '27'))).body.email_sent, true);
  assert.equal((await post(make('later-release', '28'))).body.email_sent, true);
  assert.equal((await post(make('same-release', '28'))).body.duplicate, true);
  assert.equal(sent.length, 2);
  assert.ok(sent[1].text.includes('גרסת ספרייה:\n28'));
});

test('concurrent retries create one typed record and send one notification', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const results = await Promise.all([post(payload('race')), post(payload('race')), post(payload('race'))]);
  for (const result of results) { assert.equal(result.status, 200); assert.equal(result.body.link_target_supported, true); }
  assert.equal(await ErrorReport.countDocuments({ reportId: 'race' }), 1);
  assert.equal(sent.length, 1);
});

test('legacy records with no digest cannot masquerade as accepted typed link reports', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const legacy = payload('old', (r) => {
    delete r.schema_version; delete r.report_kind; delete r.link_context; delete r.proposed_target;
  });
  delete legacy.content_digest;
  assert.equal((await post(legacy)).status, 200);
  await ErrorReport.updateOne({ reportId: 'old' }, { $unset: { contentDigest: 1 } });
  const result = await post(payload('old'));
  assert.equal(result.status, 409);
  assert.equal(result.body.link_target_supported, undefined);
  assert.equal((await ErrorReport.findOne({ reportId: 'old' }).lean()).reportKind, 'free_text');
  assert.equal(sent.length, 1);
});

test('missing or altered stored evidence cannot be acknowledged by replay, even with a matching saved digest', async (t) => {
  if (db.skip) return t.skip(db.skip);
  for (const [id, update] of [
    ['missing', { $unset: { linkContext: 1 } }],
    ['altered', { $set: { 'linkContext.selectedAnchorIndex': 1 } }],
    ['proposal', { $set: { proposedTarget: 'שונה' } }],
    ['invalid-bson-value', { $set: { 'linkContext.sourceText': new Date('2026-01-01') } }],
  ]) {
    assert.equal((await post(payload(id))).status, 200);
    await ErrorReport.updateOne({ reportId: id }, update);
    const result = await post(payload(id));
    assert.equal(result.status, 409);
    assert.equal(result.body.link_target_supported, undefined);
  }
});

test('legacy and other-kind retries cannot reroute a stored link report after an SMTP failure', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const body = payload('no-downgrade');
  const first = await post(body, { notify: async () => ({ emailSent: false, duplicate: false }) });
  assert.equal(first.body.link_target_supported, true);
  for (const kind of ['legacy', 'free_text', 'text_correction']) {
    const other = payload('no-downgrade', (r) => {
      delete r.link_context; delete r.proposed_target;
      if (kind === 'legacy') { delete r.schema_version; delete r.report_kind; }
      else r.report_kind = kind;
      if (kind === 'text_correction') r.correction = { original_line: 'מקור', proposed_text: 'שינוי' };
    });
    if (kind === 'legacy') delete other.content_digest;
    const result = await post(other);
    assert.equal(result.status, 409, kind);
    assert.equal(result.body.link_target_supported, undefined, kind);
    assert.equal(sent.length, 0, kind);
  }
  const stored = await ErrorReport.findOne({ reportId: body.report_id }).lean();
  assert.equal(stored.emailSent, false);
  assert.deepEqual(stored.linkContext, body.link_context);
  const replay = await post(body);
  assert.equal(replay.body.link_target_supported, true);
  assert.equal(replay.body.email_sent, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, REPORTING_ERRORS_RECIPIENT);
  assert.equal(sent[0].cc, undefined);
});

test('SMTP failure retains typed evidence and can retry notification; failed persistence never acknowledges it', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const failedMail = await post(payload('smtp'), {
    notify: (body, options) => notifyReportByEmail(body, { ...options, transportFactory: () => ({ sendMail: async () => { throw new Error('test SMTP failure'); } }) }),
  });
  assert.equal(failedMail.status, 200);
  assert.equal(failedMail.body.link_target_supported, true);
  assert.equal(failedMail.body.email_sent, false);
  const replay = await post(payload('smtp'));
  assert.equal(replay.body.email_sent, true);
  assert.equal(replay.body.idempotent_replay, true);
  const failedDb = await post(payload('database'), { connectDB: async () => { throw new Error('test DB failure'); } });
  assert.equal(failedDb.status, 500);
  assert.equal(failedDb.body.link_target_supported, undefined);
  assert.equal(await ErrorReport.countDocuments({ reportId: 'database' }), 0);
  assert.equal(sent.length, 1);
});

test('full source evidence survives legacy display caps; proposed target is escaped in HTML and preserved exactly', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const body = payload('exact', (r) => {
    r.link_context.sourceText = 'א'.repeat(21_001);
    r.context_text = r.link_context.sourceText;
    r.proposed_target = '  <script>target & "quote"</script>  ';
  });
  assert.equal((await post(body)).status, 200);
  const stored = await ErrorReport.findOne({ reportId: 'exact' }).lean();
  assert.equal(stored.contextText.length, 20_000);
  assert.equal(stored.linkContext.sourceText, body.link_context.sourceText);
  assert.equal(stored.proposedTarget, body.proposed_target);
  assert.ok(sent[0].text.includes(body.proposed_target));
  assert.ok(!sent[0].html.includes('<script>'));
  assert.ok(sent[0].html.includes('&lt;script&gt;target &amp; &quot;quote&quot;&lt;/script&gt;'));
});

test('oversized evidence is rejected, never silently truncated or acknowledged', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const result = await post(payload('large', (r) => { r.link_context.sourceText = 'a'.repeat(100_001); }));
  assert.equal(result.status, 413);
  assert.equal(result.body.link_target_supported, undefined);
  assert.equal(await ErrorReport.countDocuments(), 0);
  assert.equal(sent.length, 0);
});

test('text actions cannot publish or verify a link report even if its state was manually reopened', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await post(payload('actions'));
  const report = await ErrorReport.findOne({ reportId: 'actions' }).lean();
  const user = await User.create({ name: 'Test reviewer', email: 'reviewer@example.org', password: 'x', role: 'admin' });
  let externalCalls = 0;
  const deps = { githubFetch: async () => { externalCalls++; throw new Error('must not contact GitHub'); }, schedule: () => { scheduled++; } };
  const id = String(report._id);
  const detail = await getReportDetail({ user, id, config, deps });
  assert.deepEqual(detail.body.report.linkContext, fixture.payload.link_context);
  assert.equal(detail.body.report.proposedTarget, fixture.payload.proposed_target);
  assert.equal((await listReports({ user, query: { view: 'all' } })).body.total, 0);
  await ErrorReport.updateOne({ _id: id }, { $set: {
    state: 'open', 'manual.status': 'claimed', 'manual.assignee': user._id,
    'manual.leaseExpiresAt': new Date(now.getTime() + 60_000),
  } });
  for (const action of ['approve', 'edit_approve', 'resubmit', 'search_source_books', 'check_source_path', 'preview_source', 'claim', 'release', 'reassign', 'reject_approved']) {
    const result = await runReportAction({ user, id, config, deps, now, body: {
      action, generation: 1, revision: 0, baseLine: 'מקור', newLine: 'ערוך', reason: 'test reason',
      path: 'ToratEmetToOtzaria/ספרים/אוצריא/ספר.txt', lineIndex: 0, query: 'ספר', targetUserId: String(user._id),
    } });
    assert.equal(result.status, 409, `${action}: ${JSON.stringify(result.body)}`);
  }
  await ErrorReport.updateOne({ _id: id }, { $set: { state: 'closed_manual' } });
  const reopen = await runReportAction({ user, id, config, deps, now, body: { action: 'reopen', generation: 1 } });
  assert.equal(reopen.status, 409);
  assert.equal(await ChangePackage.countDocuments(), 0);
  assert.equal(await CorrectionJob.countDocuments(), 0);
  assert.equal(externalCalls, 0);
  assert.equal(scheduled, 0);
});

test('worker refuses link reports even when outbox flags or a job have been populated incorrectly', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await post(payload('worker'));
  const report = await ErrorReport.findOne({ reportId: 'worker' }).lean();
  await ErrorReport.updateOne({ _id: report._id }, { $set: { state: 'open', 'dispatch.verify': true, 'dispatch.publish': true } });
  assert.equal(await dispatchOutbox({ config, now }), 0);
  assert.equal(await CorrectionJob.countDocuments(), 0);
  const deps = { githubFetch: async () => { throw new Error('must not contact GitHub'); } };
  for (const type of ['verify', 'publish']) {
    const job = await CorrectionJob.create({
      type, report: report._id, status: 'leased', generation: 1, fence: 0, leaseOwner: 'test',
      leaseExpiresAt: new Date(now.getTime() + 60_000), nextAttemptAt: now,
      maxAttempts: 1, deadlineAt: new Date(now.getTime() + 60_000),
    });
    if (type === 'verify') assert.equal((await prepareVerify(job.toObject(), { config, deps, now })).ready, false);
    else assert.equal(await processPublishJob(job.toObject(), { config, deps, now }), 'superseded');
    assert.equal((await CorrectionJob.findById(job._id).lean()).status, 'cancelled');
  }
  assert.equal(await ChangePackage.countDocuments(), 0);
});
