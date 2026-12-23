/**
 * בדיקות אינטגרציה לאיתור מחדש במגבלות גדולות (scripts/relocate-corrections-backlog.mjs, relocate-backlog.js): שורה ארוכה
 * שנערכה גם במקום אחר נעצרת במגבלות האתר; בהרצה — "כבר תוקן" נסגר בלי מייל, ומה שאותר נשלח לשירות עם המקור השמור.
 * התפיסה משתמשת בו רק כל עוד הקובץ לא השתנה; אישור שלו — PR בלבד. וגם: מתנדב, מרוץ, ביטול, שבת, שירות מושהה, קובץ גדול.
 * MongoDB אמיתי ו-GitHub מדומה.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ErrorReport from '../../models/ErrorReport.js';
import ChangePackage from '../../models/ChangePackage.js';
import CorrectionEvent from '../../models/CorrectionEvent.js';
import CorrectionJob from '../../models/CorrectionJob.js';
import User from '../../models/User.js';
import { handleReportingErrorsPost } from './reporting-handler.js';
import { getCorrectionsConfig } from './config.js';
import { claimVerifyJob, submitVerifyResult } from './agent.js';
import { claimReport } from './volunteer.js';
import { EXIT } from './resubmit-backlog.js';
import { RELOCATE_LIMITS, parseRelocateArgs, relocateBacklog, revertRelocateRun, runRelocateCli } from './relocate-backlog.js';
import { buildMockDecision } from './testing/mock-verify.js';
import { FakeGitHub } from './testing/fake-github.js';
import { startMongo } from './testing/mongo.js';

let db;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });

const PATH = 'ToratEmetToOtzaria/ספרים/אוצריא/תנך/תורה/בראשית.txt';
const AGENT = 'verify-1';
const CONFIG = getCorrectionsConfig({
  CORRECTIONS_VERIFY_ENABLED: '1', CORRECTIONS_VERIFY_TRANSPORT: 'pull', CORRECTIONS_AGENT_SECRET: 'N4vQ8r2LxT6mW1zK9pB3sD7fH5jY0cG-aE_uR2iO8tZ', CORRECTIONS_AGENT_ID: AGENT,
  CORRECTIONS_VERIFY_AUTHORITY: 'technical_and_content', CORRECTIONS_VERIFY_REQUESTED_SCOPE: 'technical_and_content',
}, { autoPublish: true });
const OFF = getCorrectionsConfig({});
const T0 = new Date('2026-09-15T10:00:00Z');
const at = (sec) => new Date(T0.getTime() + sec * 1000);

// שורה ארוכה ממילים שונות (תאי היישור = ריבוע האורך), שנערכה בתחילתה ובסופה: מעל מגבלות האתר, מתחת למגבלות ההרצה
const ALEF = 'אבגדהוזחטיכלמנסעפצקרשת';
const word = (n) => { let s = ''; for (let k = n + 22; k > 0; k = Math.floor(k / 22)) s = ALEF[k % 22] + s; return s; };
const longLine = (seed) => Array.from({ length: 2300 }, (_, i) => word(seed * 3000 + i));
const join = (w, edits = {}) => w.map((x, i) => edits[i] ?? x).join(' ');
const A = longLine(1);
const B = longLine(2);
const OTHER = { 2: 'ראשונה', 2297: 'אחרונה' }; // תיקונים אחרים באותה שורה, שכבר בספרייה
const FIX = { 1100: 'המתוקן' };
const FILE = ['<h1>ספר</h1>', join(A, { ...OTHER, ...FIX }), 'פסקה באמצע הספר הזה', join(B, OTHER), 'סוף'].join('\n');

let gh;
let vol;
let closedId;
let openId;
beforeEach(async () => {
  gh = new FakeGitHub({ files: { [PATH]: FILE } });
  if (db.skip) return;
  await db.reset();
  vol = await User.create({ name: 'מתנדב', email: 'v@example.org', password: 'x', isCorrectionsVolunteer: true });
  closedId = await ingest('rel-fixed', 1, join(A), join(A, FIX));
  openId = await ingest('rel-open', 3, join(B), join(B, FIX));
  await ErrorReport.updateMany({}, { $set: { 'manual.handoffReason': 'source_changed' } });
});

async function ingest(id, lineIndex, original, proposed) {
  const body = {
    schema_version: 2, report_id: id, report_kind: 'text_correction', book_title: 'בראשית', current_ref: 'א', line_number: lineIndex + 1,
    selected_text: 'א', error_details: 'שם', context_text: '', file_path: 'אוצריא/תנך/תורה/בראשית.txt', source_folder: 'ToratEmetToOtzaria',
    library_version: '27', location: { line_index: lineIndex, library_build_id: '27' }, sender_email: 'reporter@example.org',
    source_hint: { source_folder: 'ToratEmetToOtzaria', library_relative_path: 'אוצריא/תנך/תורה/בראשית.txt' },
    correction: { original_line: original, original_selection: null, selection_offset: null, proposed_text: proposed, context_before: '', context_after: '' },
  };
  const res = await handleReportingErrorsPost(new Request('http://x/api/reportingerrors', { method: 'POST', body: JSON.stringify(body) }), {
    connectDB: async () => {}, config: OFF, rateLimit: () => true, notify: async () => ({ emailSent: false, duplicate: false }),
  });
  assert.equal(res.status, 200, JSON.stringify(await res.json()));
  return String((await ErrorReport.findOne({ reportId: id }).lean())._id);
}

const load = (id) => ErrorReport.findById(id).lean();
const all = async () => JSON.stringify(await ErrorReport.find({}).sort({ _id: 1 }).lean());
const mails = [];
const deps = () => ({ githubFetch: gh.fetch, random: () => 0, sendThanksMail: async (m) => { mails.push(m); return { sent: true }; } });
const go = (over = {}) => relocateBacklog({ config: CONFIG, apply: true, now: T0, runId: 'relocate-20260915T100000Z', ...over, deps: { githubFetch: gh.fetch, retryDelayMs: 1, ...over.deps } });
const agentClaim = (now) => claimVerifyJob({ config: CONFIG, agentId: AGENT, deps: deps(), now });
async function decide(job, opts, now) {
  const text = JSON.stringify(buildMockDecision(job.request, opts));
  return submitVerifyResult({ config: CONFIG, agentId: AGENT, jobId: job.jobId, token: job.leaseToken, raw: Buffer.from(text), body: JSON.parse(text), deps: deps(), now });
}

test('שורה ארוכה שנערכה: גם במגבלות האתר היא מאותרת לפי הטקסט שלה, כמו במגבלות ההרצה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const rows = [];
  const small = await go({ apply: false, onRow: (r) => rows.push(r), deps: { limits: {} } });
  assert.deepEqual(small.actions, { close: 1, send: 1, left: 0 });
  const big = await go({ apply: false });
  assert.deepEqual(big.actions, { close: 1, send: 1, left: 0 });
  assert.equal(rows.every((r) => !('original' in r)), true);
});

test('dry-run אינו כותב; --apply סוגר "כבר תוקן" בלי מייל ושולח לשירות את מה שאותר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const before0 = await all();
  await go({ apply: false });
  assert.equal(await all(), before0);

  const rows = [];
  const res = await go({ texts: true, onRow: (r) => rows.push(r) });
  assert.deepEqual(res.written, { closed: 1, sent: 1 });
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.id === closedId).current, join(A, { ...OTHER, ...FIX }));
  const c = await load(closedId);
  assert.deepEqual([c.state, c.closeReason, c.status, c.publish.status, c.manual.status], ['closed_already_fixed', 'source_already_applied', 'resolved', 'skipped_already_fixed', 'none']);
  assert.equal(c.decisions.at(-1).reasonCode, 'already_applied');
  assert.equal(c.reporterThanks?.sentAt ?? null, null);
  const o = await load(openId);
  assert.deepEqual([o.state, o.verification.status, o.dispatch.verify, o.manual.status], ['open', 'queued', true, 'none']);
  assert.equal(o.resolvedSource.prelocated, true);
  assert.equal(o.resolvedSource.generation, o.workflowGeneration);
  assert.equal(mails.length, 0);
  const log = JSON.stringify(await CorrectionEvent.find({ 'data.script': 'relocate-corrections-backlog' }).lean());
  assert.equal(log.includes('reporter@example.org'), false);
  // הרצה חוזרת — אין מה לעשות
  assert.equal((await go()).candidates, 0);
});

test('השירות מקבל את המקור ששמור, והאישור שלו הוא PR בלבד', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await go();
  const { job } = await agentClaim(at(10));
  assert.ok(job, 'נמסרה משימה');
  assert.equal(job.request.source.current_line, join(B, OTHER));
  const fixedLine = join(B, { ...OTHER, ...FIX });
  assert.equal((await decide(job, { scope: 'technical_and_content', newLine: fixedLine }, at(20))).ok, true);
  const r = await load(openId);
  assert.equal(r.publish.status, 'ready');
  const pkg = await ChangePackage.findOne({ changeId: r.publish.changeId }).lean();
  assert.equal(pkg.publishMode, 'pr');
  assert.equal(pkg.newLine, fixedLine, 'התיקונים האחרים נשמרו');
});

test('הקובץ השתנה אחרי ההרצה: המקור השמור נזרק והאיתור הרגיל מחליט', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await go();
  gh.pushExternal('main', { [PATH]: ['<h1>ספר</h1>', 'פסקה באמצע הספר הזה', 'סוף'].join('\n') });
  const { job } = await agentClaim(at(10));
  assert.equal(job ?? null, null);
  const r = await load(openId);
  assert.deepEqual([r.manual.status, r.manual.handoffReason], ['queued', 'source_changed']);
  assert.equal(r.resolvedSource.prelocated, undefined);

  // ואם עכשיו השורה נמצאת כלשונה — היא נשלחת לפי הקובץ החדש
  gh.pushExternal('main', { [PATH]: `${FILE}\nשורה שנוספה` });
  await go();
  gh.pushExternal('main', { [PATH]: ['<h1>ספר</h1>', 'שורה', join(B), 'סוף'].join('\n') });
  const again = (await agentClaim(at(100))).job;
  assert.equal(again.request.source.current_line, join(B));
  assert.equal(again.request.source.line_index, 2);
});

test('מתנדב: דיווח שנלקח אינו נבחר, ודיווח שנלקח בין הקריאה לכתיבה נשאר כמו שהוא', async (t) => {
  if (db.skip) return t.skip(db.skip);
  assert.equal((await claimReport({ user: vol, id: openId, config: CONFIG, now: T0 })).status, 200);
  const res = await go({ deps: { hooks: { beforeWrite: async (r) => { if (String(r._id) === closedId) await claimReport({ user: vol, id: closedId, config: CONFIG, now: T0 }); } } } });
  assert.equal(res.candidates, 1);
  assert.equal(res.raced, 1);
  assert.deepEqual(res.written, { closed: 0, sent: 0 });
  for (const id of [closedId, openId]) {
    const r = await load(id);
    assert.deepEqual([r.state, r.manual.status], ['open', 'claimed']);
  }
});

test('ביטול הרצה: שני המעברים חוזרים לתור הידני; דיווח שהשתנה מאז אינו נוגעים בו', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const before0 = { [closedId]: await load(closedId), [openId]: await load(openId) };
  const runId = 'relocate-20260915T100000Z';
  await go();
  assert.ok((await agentClaim(at(10))).job);
  assert.deepEqual((await revertRelocateRun({ runId })).revertible, { close: 1, send: 1 });
  assert.equal((await load(closedId)).state, 'closed_already_fixed', 'בלי apply — בלי כתיבה');
  const res = await revertRelocateRun({ runId, apply: true });
  assert.deepEqual(res.reverted, { close: 1, send: 1 });
  for (const id of [closedId, openId]) {
    const r = await load(id);
    const b = before0[id];
    for (const k of ['state', 'status']) assert.equal(r[k], b[k]);
    assert.deepEqual([r.manual.status, r.manual.handoffReason, r.verification.status, r.publish.status, r.dispatch.verify, r.closedAt ?? null, r.decisions?.length ?? 0],
      [b.manual.status, b.manual.handoffReason, b.verification.status, b.publish.status, false, null, b.decisions?.length ?? 0]);
    assert.equal(r.workflowGeneration, b.workflowGeneration + 2);
  }
  assert.equal(await CorrectionJob.countDocuments({ type: 'verify', status: { $in: ['pending', 'leased'] } }), 0);
  assert.equal((await revertRelocateRun({ runId, apply: true })).skippedChanged, 2);
});

test('שירות מושהה — סגירות בלבד; קובץ גדול מדי וסיבה אחרת — בלי שינוי; שבת באמצע עוצרת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const before0 = await all();
  assert.deepEqual((await go({ deps: { maxFileBytes: 100 } })).skipped, { file_too_large: 2 });
  assert.equal((await go({ reasons: ['source_not_found'] })).candidates, 0);
  assert.equal((await go({ isRestClosed: () => true })).stoppedForRest, true);
  assert.equal(await all(), before0);
  const res = await go({ canSend: false });
  assert.deepEqual([res.written.closed, res.written.sent, res.sendNotAllowed], [1, 0, 1]);
  assert.equal((await load(openId)).manual.status, 'queued');
});

test('שורת הפקודה: ארגומנטים, שבת, יומן ומזהה הרצה', async (t) => {
  assert.equal(parseRelocateArgs(['--apply', '--reason', 'source_changed']).apply, true);
  for (const bad of [['--x'], ['--reason', 'needs_review'], ['--revert'], ['--run', 'relocate-20260915T100000Z'], ['--revert', '--run', 'closed-prs-1'], ['--texts'], ['--log'], ['--exclude', 'zz'], ['--apply=1']]) {
    assert.ok(parseRelocateArgs(bad).error, bad.join(' '));
  }
  const quiet = { out: () => {}, err: () => {} };
  assert.equal(await runRelocateCli(['--apply'], { ...quiet, isRestClosed: () => true }), EXIT.REFUSED);
  assert.ok(RELOCATE_LIMITS.maxCells <= 30_000_000);
  if (db.skip) return t.skip(db.skip);
  const dir = mkdtempSync(path.join(tmpdir(), 'relocate-'));
  try {
    const lines = [];
    const log = path.join(dir, 'a.jsonl');
    const cli = { out: (s) => lines.push(s), err: () => {}, loadConfig: async () => CONFIG, isRestClosed: () => false, githubFetch: gh.fetch, now: () => T0 };
    assert.equal(await runRelocateCli(['--apply', '--log', log], cli), EXIT.OK);
    assert.match(lines[0], /relocate-20260915T100000Z/);
    const rows = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(rows.map((r) => [r.run, r.written]), Array(2).fill(['relocate-20260915T100000Z', 'yes']));
    assert.equal(await runRelocateCli(['--revert', '--run', 'relocate-20260915T100000Z', '--apply'], cli), EXIT.OK);
    assert.equal((await load(closedId)).state, 'open');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
