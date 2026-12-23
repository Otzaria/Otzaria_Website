/**
 * הכללים הנוספים של סקריפט האיתור (secondChance ב-relocate-backlog.js), כשהאיתור הרגיל נכשל:
 * - moved_applied: השורה המוצעת כלשונה זזה (שורות נוספו לפניה) והמקורית אינה בקובץ → נסגר "כבר תוקן", רק לפי isExactlyApplied.
 * - reshaped: הפסקה אוחדה עם שכנתה או פוצלה → נשלח לשירות עם השורה הנוכחית; אישור — PR בלבד.
 * ועוד: source_changed_after_approval בברירת המחדל, ו---include-pr-closed. MongoDB אמיתי ו-GitHub מדומה.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import ErrorReport from '../../models/ErrorReport.js';
import ChangePackage from '../../models/ChangePackage.js';
import CorrectionEvent from '../../models/CorrectionEvent.js';
import { handleReportingErrorsPost } from './reporting-handler.js';
import { getCorrectionsConfig } from './config.js';
import { claimVerifyJob, submitVerifyResult } from './agent.js';
import { parseRelocateArgs, relocateBacklog, revertRelocateRun } from './relocate-backlog.js';
import { matchReshapedLines } from './resolver.js';
import { buildMockDecision } from './testing/mock-verify.js';
import { FakeGitHub } from './testing/fake-github.js';
import { startMongo } from './testing/mongo.js';

let db;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });
beforeEach(async () => { if (!db.skip) await db.reset(); });

const PATH = 'ToratEmetToOtzaria/ספרים/אוצריא/תנך/תורה/בראשית.txt';
const AGENT = 'verify-1';
const CONFIG = getCorrectionsConfig({
  CORRECTIONS_VERIFY_ENABLED: '1', CORRECTIONS_VERIFY_TRANSPORT: 'pull', CORRECTIONS_AGENT_SECRET: 'N4vQ8r2LxT6mW1zK9pB3sD7fH5jY0cG-aE_uR2iO8tZ', CORRECTIONS_AGENT_ID: AGENT,
  CORRECTIONS_VERIFY_AUTHORITY: 'technical_and_content', CORRECTIONS_VERIFY_REQUESTED_SCOPE: 'technical_and_content',
}, { autoPublish: true, publishMode: 'direct' });
const OFF = getCorrectionsConfig({});
const T0 = new Date('2026-09-15T10:00:00Z');
const RUN = 'relocate-20260915T100000Z';

const P1 = 'אמר רבי יהודה אמר שמואל כל המתפלל צריך שיכוין את לבו לשמים ואם לא כיון יחזור ויתפלל שנית';
const P2 = 'ותנו רבנן המתפלל צריך שיתן עיניו למטה ולבו למעלה כדי שיתקיימו שני המקראות האלו כאחד';
const ERR = ['שיתן', 'שיתין'];
const P2E = P2.replace(ERR[0], ERR[1]); // הפסקה עם הטעות
const OTHER = ['שורה אחרת בספר', 'ועוד שורה בלי קשר לעניין', 'פסקה נוספת שנוספה בייבוא'];

let gh;
const go = (over = {}) => relocateBacklog({ config: CONFIG, apply: true, now: T0, runId: RUN, ...over, deps: { githubFetch: gh.fetch, retryDelayMs: 1, ...over.deps } });
const load = (id) => ErrorReport.findById(id).lean();
const deps = () => ({ githubFetch: gh.fetch, random: () => 0, sendThanksMail: async () => ({ sent: true }) });

async function ingest(id, lineIndex, line, [sel, proposed], reason = 'source_changed') {
  const start = line.indexOf(sel);
  const body = {
    schema_version: 2, report_id: id, report_kind: 'text_correction', book_title: 'בראשית', current_ref: 'א', line_number: lineIndex + 1,
    selected_text: sel, error_details: 'שם', context_text: '', file_path: 'אוצריא/תנך/תורה/בראשית.txt', source_folder: 'ToratEmetToOtzaria',
    library_version: '27', location: { line_index: lineIndex, library_build_id: '27' }, sender_email: 'reporter@example.org',
    source_hint: { source_folder: 'ToratEmetToOtzaria', library_relative_path: 'אוצריא/תנך/תורה/בראשית.txt' },
    correction: {
      original_line: line, original_selection: sel, selection_offset: { unit: 'utf16_code_units', start, end: start + sel.length },
      proposed_text: proposed, context_before: line.slice(0, start), context_after: line.slice(start + sel.length),
    },
  };
  const res = await handleReportingErrorsPost(new Request('http://x/api/reportingerrors', { method: 'POST', body: JSON.stringify(body) }), {
    connectDB: async () => {}, config: OFF, rateLimit: () => true, notify: async () => ({ emailSent: false, duplicate: false }),
  });
  assert.equal(res.status, 200);
  const r = await ErrorReport.findOne({ reportId: id }).lean();
  await ErrorReport.updateOne({ _id: r._id }, { $set: { 'manual.handoffReason': reason } });
  return String(r._id);
}
const setFile = (lines) => { gh = new FakeGitHub({ files: { [PATH]: lines.join('\n') } }); };
const fixErr = [ERR[1], ERR[0]];

test('moved_applied: השורה המתוקנת זזה (שורות נוספו לפניה) והמקורית אינה בקובץ → נסגר "כבר תוקן"', async (t) => {
  if (db.skip) return t.skip(db.skip);
  setFile(['<h1>ספר</h1>', ...OTHER, P1, P2, 'סוף']);
  const id = await ingest('moved', 2, P2E, fixErr);
  const rows = [];
  const res = await go({ onRow: (r) => rows.push(r) });
  assert.deepEqual(res.written, { closed: 1, sent: 0 });
  assert.deepEqual(res.byRule, { moved_applied: 1 });
  assert.equal(rows[0].rule, 'moved_applied');
  assert.equal(rows[0].lineIndex, 5);
  const r = await load(id);
  assert.deepEqual([r.state, r.closeReason], ['closed_already_fixed', 'source_already_applied']);
  const ev = await CorrectionEvent.findOne({ report: id, type: 'closed_already_fixed' }).lean();
  assert.equal(ev.data.rule, 'moved_applied');
  // ביטול
  assert.deepEqual((await revertRelocateRun({ runId: RUN, apply: true })).reverted, { close: 1, send: 0 });
  assert.equal((await load(id)).state, 'open');
});

test('moved_applied אינו סוגר בספק: השורה המוצעת פעמיים, או שגם המקורית בקובץ', async (t) => {
  if (db.skip) return t.skip(db.skip);
  setFile(['<h1>ספר</h1>', ...OTHER, P2, P1, P2, 'סוף']);
  const id = await ingest('twice', 2, P2E, fixErr);
  let res = await go({ apply: false });
  assert.deepEqual(res.actions, { close: 0, send: 0, left: 1 });
  setFile(['<h1>ספר</h1>', ...OTHER, P2, P1, P2E, 'סוף']);
  res = await go({ apply: false });
  assert.equal(res.actions.close, 0, 'המקורית בקובץ — לעולם לא "כבר תוקן"');
  assert.equal((await load(id)).state, 'open');
});

test('reshaped_joined: הפסקה אוחדה עם שכנתה → נשלחת לשירות עם השורה המאוחדת; אישור — PR בלבד, והתיקון במקומו', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const joined = `${P1} ${P2E}`;
  setFile(['<h1>ספר</h1>', 'הקדמה', joined, 'סוף']);
  const id = await ingest('joined', 3, P2E, fixErr);
  const res = await go();
  assert.deepEqual(res.written, { closed: 0, sent: 1 });
  assert.deepEqual(res.byRule, { reshaped_joined: 1 });
  let r = await load(id);
  assert.deepEqual([r.verification.status, r.resolvedSource.prelocated, r.resolvedSource.matchBasis, r.resolvedSource.relocateRule, r.resolvedSource.lineIndex],
    ['queued', true, 'rebased', 'reshaped_joined', 2]);
  assert.equal(r.resolvedSource.rebasedNewLine, `${P1} ${P2}`);
  const { job } = await claimVerifyJob({ config: CONFIG, agentId: AGENT, deps: deps(), now: new Date(T0.getTime() + 10_000) });
  assert.equal(job.request.source.current_line, joined);
  const text = JSON.stringify(buildMockDecision(job.request, { scope: 'technical_and_content', newLine: `${P1} ${P2}` }));
  const ok = await submitVerifyResult({ config: CONFIG, agentId: AGENT, jobId: job.jobId, token: job.leaseToken, raw: Buffer.from(text), body: JSON.parse(text), deps: deps(), now: new Date(T0.getTime() + 20_000) });
  assert.equal(ok.ok, true);
  r = await load(id);
  assert.equal(r.publish.status, 'ready');
  assert.equal((await ChangePackage.findOne({ changeId: r.publish.changeId }).lean()).publishMode, 'pr', 'PR בלבד גם במצב direct');
});

test('reshaped_split: הפסקה פוצלה לשתי שורות → נשלחת עם החלק שבו הטעות', async (t) => {
  if (db.skip) return t.skip(db.skip);
  setFile(['<h1>ספר</h1>', 'הקדמה', P1, P2E, 'סוף']);
  const id = await ingest('split', 2, `${P1} ${P2E}`, fixErr);
  const res = await go({ apply: false });
  assert.deepEqual([res.actions.send, res.byRule.reshaped_split], [1, 1]);
  await go();
  const r = await load(id);
  assert.deepEqual([r.resolvedSource.lineIndex, r.resolvedSource.currentLine, r.resolvedSource.rebasedNewLine], [3, P2E, P2]);
});

test('reshaped אינו שולח בספק: הטעות בהקשרה בשתי שורות, שורה זרה שמכילה את ההקשר בלבד, או התיקון כבר בקובץ', async (t) => {
  if (db.skip) return t.skip(db.skip);
  // שתי שורות מאוחדות שכל אחת מכילה את הפסקה
  setFile(['<h1>ספר</h1>', `${P1} ${P2E}`, `${P2E} ${P1}`, 'סוף']);
  const id = await ingest('amb', 1, P2E, fixErr);
  assert.deepEqual((await go({ apply: false })).actions, { close: 0, send: 0, left: 1 });
  // שורה אחרת לגמרי, שרק ההקשר הקרוב של הטעות זהה בה
  const stranger = `פסוק אחר לגמרי ${P2E.split(' ').slice(2, 6).join(' ')} ועוד מילים זרות רבות כאן בשורה הזאת ובכלל לא אותו עניין`;
  setFile(['<h1>ספר</h1>', stranger, 'סוף']);
  assert.deepEqual((await go({ apply: false })).actions, { close: 0, send: 0, left: 1 });
  // התיקון בהקשרו כבר באחת השורות
  setFile(['<h1>ספר</h1>', `${P1} ${P2}`, `${P2E} סוף דבר`, 'סוף']);
  assert.deepEqual((await go({ apply: false })).actions, { close: 0, send: 0, left: 1 });
  assert.equal((await load(id)).state, 'open');
  // הפונקציה עצמה: שורה דומה מספיק לכלל הרגיל אינה עניינה
  assert.equal(matchReshapedLines([`${P2E} נוסף`], P2E, P2), null);
});

test('source_changed_after_approval נבחר בברירת המחדל; source_changed_after_pr_close רק עם --include-pr-closed, ולא בהמתנה מכוונת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  setFile(['<h1>ספר</h1>', 'הקדמה', P2E, 'סוף']);
  const a = await ingest('after-approval', 2, P2E, fixErr, 'source_changed_after_approval');
  const b = await ingest('after-pr', 2, P2E, fixErr, 'source_changed_after_pr_close');
  const c = await ingest('held', 2, P2E, fixErr, 'source_changed_after_pr_close');
  await ErrorReport.updateMany({ _id: { $in: [b, c] } }, { $set: { 'publish.status': 'failed', 'publish.prNumber': 7 } });
  await ErrorReport.updateOne({ _id: c }, { $set: { 'publish.hold': { reason: 'x' } } });
  assert.equal((await go({ apply: false })).candidates, 1);
  const res = await go({ includePrClosed: true });
  assert.equal(res.candidates, 2);
  assert.deepEqual(res.written, { closed: 0, sent: 2 });
  const rb = await load(b);
  assert.deepEqual([rb.verification.status, rb.publish.status, rb.manual.status], ['queued', 'not_ready', 'none']);
  assert.equal((await load(c)).manual.status, 'queued', 'בהמתנה — לא נגעו');
  await revertRelocateRun({ runId: RUN, apply: true });
  const back = await load(b);
  assert.deepEqual([back.publish.status, back.manual.handoffReason, back.verification.status], ['failed', 'source_changed_after_pr_close', 'skipped_service_disabled']);
  assert.equal((await load(a)).manual.handoffReason, 'source_changed_after_approval');
});

test('--include-pr-closed: אישור של השירות נשלח מחדש (והביטול מחזיר אותו); אישור של מתנדב — רק נסגר כשהתיקון כבר בספרייה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  setFile(['<h1>ספר</h1>', 'הקדמה', P2E, 'סוף']);
  const svc = await ingest('by-service', 2, P2E, fixErr, 'source_changed_after_pr_close');
  const vol = await ingest('by-volunteer', 2, P2E, fixErr, 'source_changed_after_pr_close');
  const state = (authority) => ({ $set: { 'publish.status': 'failed', 'publish.conflictReason': 'source_changed_after_pr_close', 'approval.authority': authority, 'approval.scope': 'technical_and_content', 'approval.changeId': 'chg_1' } });
  await ErrorReport.updateOne({ _id: svc }, state('service'));
  await ErrorReport.updateOne({ _id: vol }, state('volunteer'));
  const res = await go({ includePrClosed: true });
  assert.deepEqual([res.actions, res.written], [{ close: 0, send: 1, left: 1 }, { closed: 0, sent: 1 }]);
  assert.equal((await load(vol)).approval.authority, 'volunteer', 'האישור של המתנדב נשאר');
  assert.equal((await load(svc)).publish.conflictReason, null);
  await revertRelocateRun({ runId: RUN, apply: true });
  const back = await load(svc);
  assert.deepEqual([back.approval.authority, back.approval.changeId, back.publish.conflictReason], ['service', 'chg_1', 'source_changed_after_pr_close']);
  setFile(['<h1>ספר</h1>', 'הקדמה', P2, 'סוף']);
  const fixed = await go({ includePrClosed: true });
  assert.deepEqual(fixed.written, { closed: 2, sent: 0 });
  assert.equal((await load(vol)).state, 'closed_already_fixed');
});

test('שורת הפקודה: --include-pr-closed', () => {
  assert.equal(parseRelocateArgs(['--include-pr-closed']).includePrClosed, true);
  assert.ok(parseRelocateArgs(['--include-pr-closed=1']).error);
  assert.ok(parseRelocateArgs(['--revert', '--run', RUN, '--include-pr-closed']).error);
});
