/**
 * בדיקות אינטגרציה לסקריפט החד-פעמי של דיווחים שהפרסום שלהם נכשל (scripts/resolve-corrections-failed-publish.mjs,
 * failed-publish-backlog.js): הבדיקה מחדש בזמן הריצה (SHA מול הקומיט שסווג, הערת מנהל הספרייה, קומיט מצוטט, השורה
 * המעוגנת והנוסח השגוי, המקור לפרסום), המעבר לכל סוג, התנאים בכתיבה, שבת/יו"ט, הביטול לפי היומן, ושום מייל.
 * MongoDB אמיתי ו-GitHub מדומה. הרצה: npm test
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import ErrorReport from '../../models/ErrorReport.js';
import ChangePackage from '../../models/ChangePackage.js';
import CorrectionEvent from '../../models/CorrectionEvent.js';
import CorrectionJob from '../../models/CorrectionJob.js';
import SentEmailLog from '../../models/SentEmailLog.js';
import { claimReport } from './volunteer.js';
import { CLOSED_PR_ACTION } from './absorption.js';
import { manualQueueSet } from './store.js';
import {
  BUCKET_CLASSES, EXIT, FAILED_PUBLISH_SCRIPT, LEFT_FOR_HUMANS, citedCommits, classifyCloseNote, needsPerson, parseBuckets, parseFailedPublishArgs,
  readLogRows, resolveFailedPublish, revertFailedPublish, runFailedPublishCli,
} from './failed-publish-backlog.js';
import { LOCATE_BUDGETS } from './closed-pr-migration-cli.js';
import { json } from './testing/fake-github.js';
import { startMongo } from './testing/mongo.js';
import { CONFIG, DAY, LINES, PATH, at, createClosedPrScenario, fileOf, fixed } from './testing/closed-pr-scenario.js';

// שום מייל: כל transport של SMTP בתהליך (reporter-thanks, דוחות, כל מסלול) עובר כאן — ונספר.
let transports = 0;
const realCreateTransport = nodemailer.createTransport;
let db;
before(async () => {
  nodemailer.createTransport = () => {
    transports += 1;
    return { sendMail: async () => { throw new Error('maintenance scripts must not send email'); } };
  };
  db = await startMongo();
});
after(async () => {
  nodemailer.createTransport = realCreateTransport;
  if (!db.skip) await db.stop();
});
beforeEach(async () => { if (!db.skip) await db.reset(); });

const NEW_PATH = 'ToratEmetToOtzaria/ספרים/אוצריא/תנך/תורה/ספר בראשית.txt';
const OTHER_PATH = 'ToratEmetToOtzaria/ספרים/אוצריא/תנך/תורה/שמות.txt';
const NOW = at(40 * DAY);
const NOTES = {
  B: 'לא שולב: הנוסח שבמקור נכון לפי הדפוס',
  C: 'נקלט חלקית בקומיט 0123456ab — בלי הרווח הכפול',
};
const partial = (line) => line.replace(' לדורות', ' לדורות.');

/**
 * כל הסוגים על אותו ספר, כמו בייצור אחרי ה-migration של 27.11:
 * B (שורה 1) — נדחה, המקור במקומו; C (3) — נקלט חלקית; D (2) — נקלט בקומיט; X (5) — 422 והתיקון כבר ב-main;
 * F (4) — "נקלט" אבל המקור במקומו (נמחק בייבוא מחדש); Fnet (6) — כשל רשת בלי PR.
 */
async function buildAll(s, { moveTo = null } = {}) {
  const ids = {};
  for (const [k, i] of [['B', 1], ['C', 3], ['D', 2], ['X', 5], ['F', 4], ['Fnet', 6]]) ids[k] = await s.ingest(`fp-${k}`, i);
  for (const k of ['B', 'C', 'D', 'F']) await s.approve(ids[k]);
  // X: יצירת הקובץ ב-GitHub נכשלת ב-422 ("הקלט גדול מדי")
  s.gh.hooks.beforeRequest = ({ method, path: p }) => (method === 'POST' && p.endsWith('/git/blobs') ? json(422, { message: 'Sorry, your input was too large to process' }) : null);
  await s.approve(ids.X, { expect: 'failed' });
  s.gh.hooks.beforeRequest = null;
  assert.equal((await s.load(ids.X)).publish.lastError, 'github_422');
  // Fnet: כשל רשת בבדיקת תוצאת הפרסום, בלי PR
  await s.approve(ids.Fnet, { publish: false });
  await ErrorReport.updateOne({ _id: ids.Fnet }, { $set: { 'publish.status': 'failed', 'publish.lastError': 'reconcile_failed:net', 'dispatch.publish': false, ...manualQueueSet('publish_failed', at(DAY)) } });
  // הקומיט המרוכז של מנהל הספרייה: D ו-X תוקנו, C חלקית; B ו-F לא
  const lines = LINES.map((l, i) => (i === 2 || i === 5 ? fixed(l) : i === 3 ? partial(l) : l));
  const batch = s.gh.pushExternal('main', { [PATH]: fileOf(lines) }, 'batch');
  await s.closeByMaintainer(ids.B, { note: NOTES.B, action: CLOSED_PR_ACTION.HANDOFF_NOT_ABSORBED });
  await s.closeByMaintainer(ids.C, { note: NOTES.C });
  await s.closeByMaintainer(ids.D, { note: `נקלט בקומיט ${batch.slice(0, 9)}` });
  await s.closeByMaintainer(ids.F, { note: `נקלט בקומיט ${batch.slice(0, 9)}`, action: CLOSED_PR_ACTION.HANDOFF_NOT_ABSORBED });
  if (moveTo) s.gh.pushExternal('main', { [PATH]: null, [moveTo]: fileOf(lines) }, 'שינוי שם ספר');
  return { ids, batch, lines, classifiedAt: s.gh.headSha('main') };
}

const BUCKET_OF = { B: '2a_maint_rejected', C: '3e_line_changed_maint_partial', D: '4b_uncertain', X: 'N_large_file_422_fixed', F: '2b_applied_then_overwritten', Fnet: 'N_reconcile_net' };
const bucketsOf = (ids) => {
  const out = {};
  for (const [k, id] of Object.entries(ids)) (out[BUCKET_OF[k]] ||= []).push(id);
  return out;
};
function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'failed-publish-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function writeBuckets(dir, buckets) {
  const f = path.join(dir, 'buckets.json');
  writeFileSync(f, JSON.stringify(buckets));
  return f;
}

/** הסקריפט בתוך התהליך: שער השבת, ההגדרות, GitHub המדומה והפלט מוזרקים. */
async function cli(s, args, { closed = () => false, ...deps } = {}) {
  const out = [];
  const err = [];
  let connects = 0;
  const code = await runFailedPublishCli(args, {
    isRestClosed: closed, githubFetch: s?.gh.fetch, loadConfig: async () => CONFIG, now: () => NOW,
    out: (x) => out.push(String(x)), err: (x) => err.push(String(x)), connect: async () => { connects += 1; }, disconnect: async () => {}, ...deps,
  });
  const jsonOut = out.find((x) => x.startsWith('{'));
  return { code, out: out.join('\n'), err: err.join('\n'), summary: jsonOut ? JSON.parse(jsonOut) : null, connects };
}

const snapAll = async () => JSON.stringify(await ErrorReport.find({}).sort({ _id: 1 }).lean());
const reasonOf = (summary, id) => summary.rows.find((r) => r.id === id);
const noEmail = async () => {
  assert.equal(transports, 0, 'אף transport של מייל לא נוצר');
  assert.equal(await SentEmailLog.countDocuments(), 0);
  assert.equal(await ErrorReport.countDocuments({ 'reporterThanks.sentAt': { $ne: null } }), 0, 'מייל התודה לא נתפס לשום דיווח');
};

// ---------------------------------------------------------------- טהור

test('הערת מנהל הספרייה: אותו סיווג כמו בחקירה, והקומיטים המצוטטים', () => {
  assert.equal(classifyCloseNote(null), 'no_comment');
  assert.equal(classifyCloseNote('לא שולב: הנוסח נכון'), 'rejected');
  assert.equal(classifyCloseNote('נדחה — שורת מחבר נעולה'), 'rejected');
  assert.equal(classifyCloseNote('התיקון "א" נדחה, השאר נקלט'), 'partial');
  assert.equal(classifyCloseNote('נקלט חלקית בקומיט 0123456ab'), 'partial');
  assert.equal(classifyCloseNote('נקלט בקומיט מקומי, ייכנס ל-main בקרוב'), 'applied_local_commit');
  assert.equal(classifyCloseNote('כבר ב-main דרך PR אחר'), 'already_in_main');
  assert.equal(classifyCloseNote('@משתמש נקלט בקומיט 0123456ab'), 'other', 'אזכור (גם בעברית)');
  assert.equal(classifyCloseNote('נקלט בקומיט 0123456ab'), 'applied_commit');
  assert.equal(classifyCloseNote('תוקן ושולב ב-main'), 'applied_main_nosha');
  assert.equal(classifyCloseNote('תודה'), 'other');
  assert.deepEqual(citedCommits('נקלט ב-0123456ab וב-abcdef012, שוב 0123456ab; לא 0123456abc'), ['0123456ab', 'abcdef012']);
});

test('קובץ הקבוצות והארגומנטים: קבוצה לא מוכרת, מזהה כפול, --apply בלי --log ו---revert עם אחרים — נדחים', () => {
  const id = (n) => n.toString(16).padStart(24, '0');
  const c = parseBuckets({ '2a_maint_rejected': [id(1)], '4a_absorbed_if_budget': [id(2)], N_large_file_422: [id(3)], N_reconcile_net: [id(4)], '3d_line_changed_maint_applied': [id(5)] });
  assert.deepEqual(c, [{ id: id(1), bucket: '2a_maint_rejected', cls: 'B' }, { id: id(3), bucket: 'N_large_file_422', cls: 'G' }, { id: id(4), bucket: 'N_reconcile_net', cls: 'F' }], 'סוג א ו-ה אינם של הסקריפט');
  assert.throws(() => parseBuckets({ new_bucket: [id(1)] }), /קבוצה לא מוכרת/);
  assert.throws(() => parseBuckets({ '2a_maint_rejected': [id(1)], '4b_uncertain': [id(1)] }), /בשתי קבוצות/);
  assert.throws(() => parseBuckets({ '2a_maint_rejected': ['x'] }), /מזהים לא תקינים/);
  assert.deepEqual(Object.values(BUCKET_CLASSES).sort(), ['B', 'B', 'B', 'C', 'D', 'D', 'F', 'F', 'F', 'G', 'X']);
  // מה דורש אדם: לא מה שכבר טופל, בטיפול, בחירת המפעיל, מצב זמני, או G שממתין למיזוג
  for (const r of ['state_closed_rejected', 'manual_claimed', 'publish_pr_opened', 'excluded', 'active_job', 'fix_not_in_main_yet']) assert.equal(needsPerson(r), false, r);
  for (const r of ['not_anchored', 'source_source_changed', 'original_still_in_file', 'file_changed_since_classification', 'note_partial', 'cited_commit_not_verified']) assert.equal(needsPerson(r), true, r);
  const sha = 'a'.repeat(40);
  assert.equal(parseFailedPublishArgs(['--candidates', 'b.json', '--classified-at', sha, '--apply']).error, '--apply דורש --log (בלי היומן אין --revert)');
  assert.ok(parseFailedPublishArgs(['--candidates', 'b.json']).error);
  assert.ok(parseFailedPublishArgs(['--candidates', 'b.json', '--classified-at', 'abc']).error);
  assert.ok(parseFailedPublishArgs(['--candidates', 'b.json', '--classified-at', sha, '--log', 'x.jsonl']).error, '--log רק עם --apply');
  assert.ok(parseFailedPublishArgs(['--revert', 'x.jsonl', '--class', 'B']).error);
  assert.ok(parseFailedPublishArgs(['--candidates', 'b.json', '--classified-at', sha, '--class', 'A']).error, 'סוג א — ב-migration');
  assert.deepEqual(parseFailedPublishArgs(['--candidates', 'b.json', '--classified-at', sha, '--class', 'D', '--class', 'B', '--exclude', id(9)]).classes, ['D', 'B']);
  assert.deepEqual(LEFT_FOR_HUMANS, { '6acf744cb9775d9e1a5d2528': 'no_close_note_left_for_humans' });
});

test('אין מייל: גרף הייבוא של שני הסקריפטים אינו כולל את שולחי מייל התודה וההתראות', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+['"](\.[^'"]+)['"]/g)) walk(path.resolve(path.dirname(file), m[1]));
    for (const m of src.matchAll(/import\(\s*['"](\.[^'"]+)['"]\s*\)/g)) walk(path.resolve(path.dirname(file), m[1]));
  };
  for (const entry of ['scripts/resolve-corrections-failed-publish.mjs', 'scripts/migrate-corrections-closed-prs.mjs']) walk(path.join(root, entry));
  const graph = [...seen].map((f) => path.relative(root, f));
  assert.ok(graph.includes('src/lib/corrections/failed-publish-backlog.js') && graph.includes('src/lib/corrections/migrate.js'));
  for (const banned of ['src/lib/corrections/reporter-thanks.js', 'src/lib/corrections/actions.js', 'src/lib/corrections/worker.js', 'src/lib/corrections/run-batch.js', 'src/lib/emailService.js']) {
    assert.ok(!graph.includes(banned), `${banned} אינו בגרף`);
  }
  // report-email.js בגרף רק בשביל קבועים (reachesOtzariaInbox, NON_OTZARIA_SOURCE_FOLDER_RE): אף מודול בגרף אינו קורא לשליחה
  for (const f of graph) {
    const src = readFileSync(path.join(root, f), 'utf8');
    for (const call of ['scheduleApprovalThanks(', 'sendApprovalThanks(', 'sendAlreadyFixedThanks(', 'notifyReportByEmail(', 'runReportAction(', 'triggerWorkerBatch(']) {
      const defined = f === 'src/lib/corrections/report-email.js' && call === 'notifyReportByEmail(';
      assert.ok(defined || !src.includes(call), `${f}: ${call}`);
    }
  }
});

// ---------------------------------------------------------------- dry-run, ואז הכתיבה

test('dry-run: כל המועמדים נבדקים מחדש מול main — בלי כתיבה, ו-GitHub לקריאה בלבד', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const { ids, batch, classifiedAt } = await buildAll(s);
  const dir = tempDir(t);
  const before1 = await snapAll();
  const events = await CorrectionEvent.countDocuments();
  const packages = await ChangePackage.countDocuments();
  const calls = s.gh.calls.length;
  const run = await cli(s, ['--candidates', writeBuckets(dir, bucketsOf(ids)), '--classified-at', classifiedAt]);
  assert.equal(run.code, EXIT.OK, run.err);
  assert.equal(await snapAll(), before1, 'dry-run אינו כותב');
  assert.equal(await CorrectionEvent.countDocuments(), events);
  assert.equal(await ChangePackage.countDocuments(), packages);
  assert.equal(s.gh.calls.slice(calls).filter((c) => c.method !== 'GET').length, 0, 'GitHub: קריאה בלבד');
  assert.deepEqual(run.summary.eligibleIds, { B: [ids.B], C: [ids.C], D: [ids.D], X: [ids.X], F: [ids.F, ids.Fnet].sort() });
  assert.deepEqual(Object.fromEntries(Object.entries(run.summary.classes).map(([k, v]) => [k, [v.candidates, v.eligible, v.written]])), {
    B: [1, 1, 0], C: [1, 1, 0], D: [1, 1, 0], X: [1, 1, 0], F: [2, 2, 0],
  });
  const d = reasonOf(run.summary, ids.D);
  assert.deepEqual([d.result, d.path, d.lineIndex, d.noteCategory, d.commits], ['eligible', PATH, 4, 'applied_commit', [batch]]);
  assert.equal(reasonOf(run.summary, ids.X).lineIndex, 7);
  assert.equal(run.summary.mainSha, classifiedAt);
  assert.match(run.out, /dry-run בלבד/);
  assert.ok(!run.out.includes('reporter@example.org'), 'בלי פרטי המדווח בפלט');
  await noEmail();
});

test('--apply: כל סוג במעבר שלו, מותנה ומתועד; ו מתפרסם מחדש במסלול של האתר עם האישור המקורי; ובלי שום מייל', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const { ids, batch, classifiedAt } = await buildAll(s);
  const dir = tempDir(t);
  const log = path.join(dir, 'applied.jsonl');
  const before1 = Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([k, id]) => [k, await s.load(id)])));
  const run = await cli(s, ['--candidates', writeBuckets(dir, bucketsOf(ids)), '--classified-at', classifiedAt, '--apply', '--log', log]);
  assert.equal(run.code, EXIT.OK, run.err);
  assert.equal(run.summary.written, 6);
  assert.match(run.out, new RegExp(`--revert ${log.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  const r = Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([k, id]) => [k, await s.load(id)])));

  const closes = { B: ['closed_rejected', 'rejected', 'maintainer_rejected_pr', 'rejected'], C: ['closed_manual', 'resolved', 'maintainer_partially_applied', 'closed_manual'], D: ['closed_published', 'resolved', 'maintainer_confirmed_absorbed', 'published'], X: ['closed_manual', 'resolved', 'already_fixed_in_source', 'closed_manual'] };
  for (const [k, [state, status, closeReason, decision]] of Object.entries(closes)) {
    const x = r[k];
    assert.deepEqual([x.state, x.status, x.closeReason, x.manual.status, x.manual.handoffReason, x.manual.queuedAt, x.dispatch.publish], [state, status, closeReason, 'none', null, null, false], k);
    assert.equal(x.workflowGeneration, before1[k].workflowGeneration + 1, k);
    const dec = x.decisions.at(-1);
    assert.deepEqual([dec.source, dec.decision, dec.reasonCode, dec.revision, dec.generation], ['system', decision, closeReason, before1[k].currentRevision, before1[k].workflowGeneration], k);
    assert.equal(x.approval.authority, 'volunteer', `${k}: האישור המקורי נשאר לתיעוד`);
  }
  assert.deepEqual([r.B.decisions.at(-1).message, r.B.decisions.at(-1).actorName], [NOTES.B, 'מנהל הספרייה'], 'הערת מנהל הספרייה היא הנימוק');
  assert.equal(r.C.decisions.at(-1).message, NOTES.C);
  assert.deepEqual([r.D.publish.status, r.D.inclusion.status, r.D.publish.lastError], ['committed', 'merged_to_main', null]);
  assert.deepEqual([r.B.publish.status, r.B.publish.lastError], ['failed', 'pr_closed_unmerged'], 'דחייה: מצב הפרסום נשאר לתיעוד');
  assert.equal(r.X.decisions.at(-1).message, 'כבר תוקן במקור');

  // יומן הדיווח: data.script, המצב הקודם והראיות
  const evB = await CorrectionEvent.findOne({ report: ids.B, type: 'maintainer_rejected' }).lean();
  assert.deepEqual([evB.actorKind, evB.data.script, evB.data.class, evB.data.fromGeneration, evB.data.before.state, evB.data.before.manual_handoffReason, evB.data.comment],
    ['system', FAILED_PUBLISH_SCRIPT, 'B', before1.B.workflowGeneration, 'open', 'pr_closed_not_absorbed', NOTES.B]);
  const evD = await CorrectionEvent.findOne({ report: ids.D, type: 'maintainer_confirmed_absorbed' }).lean();
  assert.deepEqual([evD.data.commits, evD.data.path, evD.data.lineIndex, evD.data.noteCategory, evD.data.blobSha], [[batch], PATH, 4, 'applied_commit', s.gh.fileSha('main', PATH)]);
  assert.equal((await CorrectionEvent.findOne({ report: ids.X, type: 'closed_manual' }).lean()).data.reason, 'כבר תוקן במקור');

  // ו: אישור המתנדב המקורי נשמר, חבילה חדשה מ-main, ממתין לפרסום
  for (const k of ['F', 'Fnet']) {
    const x = r[k];
    const pkg = await ChangePackage.findOne({ changeId: x.publish.changeId }).lean();
    assert.notEqual(x.publish.changeId, before1[k].publish.changeId, k);
    assert.deepEqual([x.publish.status, x.dispatch.publish, x.approval.changeId, x.manual.status, x.state], ['ready', true, x.publish.changeId, 'none', 'open'], k);
    assert.deepEqual([String(x.approval.by), x.approval.byName, x.approval.at.getTime(), x.approval.revision, x.approval.scope],
      [String(before1[k].approval.by), 'מתנדב א', before1[k].approval.at.getTime(), before1[k].approval.revision, 'technical_and_content'], `${k}: האישור המקורי`);
    assert.deepEqual([pkg.createdBy, String(pkg.createdById), pkg.baseBlobSha, pkg.baseCommitSha, pkg.path], ['volunteer', String(s.users.a._id), s.gh.fileSha('main', PATH), s.gh.headSha('main'), PATH], k);
    const ev = await CorrectionEvent.findOne({ report: ids[k], type: 'republish_requested' }).lean();
    assert.deepEqual([ev.data.changeId, ev.data.previousChangeId], [x.publish.changeId, before1[k].publish.changeId]);
  }
  const rows = readLogRows(log);
  assert.equal(rows.length, 6);
  assert.ok(rows.every((x) => x.run === run.summary.run && x.decisionId && Array.isArray(x.before) && !JSON.stringify(x).includes('reporter@example.org')));
  assert.equal(await CorrectionJob.countDocuments({ type: 'publish', status: { $in: ['pending', 'leased'] } }), 0, 'אין אצווה: ה-worker יוצר את משימת הפרסום');

  // ה-worker של האתר מפרסם — PR חדש, "מקור האישור: מתנדב מורשה"
  const pulls = s.gh.pulls.length;
  await s.work(at(40 * DAY + 60));
  for (const k of ['F', 'Fnet']) {
    const x = await s.load(ids[k]);
    assert.equal(x.publish.status, 'pr_opened', k);
    const pr = s.gh.pulls[x.publish.prNumber - 1];
    assert.ok(x.publish.prNumber > pulls && pr.state === 'open', k);
    assert.match(pr.body, /מקור האישור: מתנדב מורשה/);
  }
  assert.ok(s.gh.readFile(`corrections/${ids.F}-${(await s.load(ids.F)).publish.attemptId}`, PATH).includes(fixed(LINES[4])));

  // הרצה חוזרת: אף אחד אינו מועמד עוד
  const again = await cli(s, ['--candidates', writeBuckets(dir, bucketsOf(ids)), '--classified-at', classifiedAt, '--apply', '--log', log]);
  assert.equal(again.summary.written, 0);
  assert.deepEqual(Object.fromEntries(Object.entries(again.summary.classes).map(([k, v]) => [k, v.eligible])), { B: 0, C: 0, D: 0, X: 0, F: 0 });
  assert.equal(reasonOf(again.summary, ids.B).reason, 'state_closed_rejected');
  assert.equal(reasonOf(again.summary, ids.F).reason, 'manual_none', 'פורסם מחדש: כבר לא בתור הידני');
  await noEmail();
});

// ---------------------------------------------------------------- ביטול

test('--revert: dry-run ואז --apply — כל דיווח שלא השתנה חוזר בדיוק למצבו הקודם; ו שכבר פורסם (PR) — לא נוגעים בו', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const { ids, classifiedAt } = await buildAll(s);
  const dir = tempDir(t);
  const log = path.join(dir, 'applied.jsonl');
  const strip = (x) => {
    const { workflowGeneration, updatedAt, ...rest } = x;
    return JSON.stringify(rest);
  };
  const before1 = Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([k, id]) => [k, await s.load(id)])));
  const packagesBefore = await ChangePackage.countDocuments();
  assert.equal((await cli(s, ['--candidates', writeBuckets(dir, bucketsOf(ids)), '--classified-at', classifiedAt, '--apply', '--log', log])).code, EXIT.OK);
  // ו כבר יצא לפרסום (PR נפתח); Fnet עדיין ממתין
  await ErrorReport.updateOne({ _id: ids.Fnet }, { $set: { 'dispatch.publish': false } });
  await s.work(at(40 * DAY + 60));
  await ErrorReport.updateOne({ _id: ids.Fnet }, { $set: { 'dispatch.publish': true } });
  assert.equal((await s.load(ids.F)).publish.status, 'pr_opened');
  assert.equal((await s.load(ids.Fnet)).publish.status, 'ready');

  const snapshot = await snapAll();
  const dry = await cli(s, ['--revert', log]);
  assert.equal(dry.code, EXIT.OK, dry.err);
  assert.deepEqual([dry.summary.rows, dry.summary.revertible, dry.summary.skippedChanged, dry.summary.changedIds], [6, 5, 1, [ids.F]]);
  assert.equal(await snapAll(), snapshot, 'dry-run אינו כותב');
  const undo = await cli(s, ['--revert', log, '--apply']);
  assert.equal(undo.code, EXIT.OK, undo.err);
  assert.equal(undo.summary.reverted, 5);
  assert.match(undo.err, /השתנו מאז הכתיבה/);
  for (const k of ['B', 'C', 'D', 'X', 'Fnet']) {
    const x = await s.load(ids[k]);
    assert.equal(strip(x), strip(before1[k]), `${k}: בדיוק המצב הקודם (חוץ מ-generation)`);
    assert.equal(x.workflowGeneration, before1[k].workflowGeneration + 2, k);
    const ev = await CorrectionEvent.findOne({ report: ids[k], type: 'migration_reverted' }).lean();
    assert.deepEqual([ev.actorKind, ev.data.script], ['system', FAILED_PUBLISH_SCRIPT], k);
  }
  assert.equal(await ChangePackage.countDocuments(), packagesBefore + 1, 'החבילה של Fnet נמחקה; של F (שפורסם) נשארה');
  assert.equal((await s.load(ids.F)).publish.status, 'pr_opened', 'F לא נגעו בו');
  // ביטול חוזר אינו כותב
  assert.equal((await cli(s, ['--revert', log, '--apply'])).summary.reverted, 0);
  // אחרי הביטול — שוב מועמדים
  const back = await cli(s, ['--candidates', writeBuckets(dir, bucketsOf(ids)), '--classified-at', classifiedAt]);
  assert.deepEqual(Object.fromEntries(Object.entries(back.summary.classes).map(([k, v]) => [k, v.eligible])), { B: 1, C: 1, D: 1, X: 1, F: 1 });
  await noEmail();
});

// ---------------------------------------------------------------- הבדיקה מחדש בזמן הריצה

test('בדיקה מחדש: הקובץ ב-main השתנה מאז הסיווג — אף סוג אינו נכתב', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const { ids, lines, classifiedAt } = await buildAll(s);
  s.gh.pushExternal('main', { [PATH]: fileOf([...lines, 'שורה חדשה']) }, 'אחרי הסיווג');
  const dir = tempDir(t);
  const before1 = await snapAll();
  const run = await cli(s, ['--candidates', writeBuckets(dir, bucketsOf(ids)), '--classified-at', classifiedAt, '--apply', '--log', path.join(dir, 'l.jsonl')]);
  assert.equal(run.code, EXIT.OK, run.err);
  assert.equal(run.summary.written, 0);
  for (const id of Object.values(ids)) assert.equal(reasonOf(run.summary, id).reason, 'file_changed_since_classification', id);
  assert.equal(await snapAll(), before1);
});

test('בדיקה מחדש: הערה שאינה מהסוג, קומיט שלא ב-main או שלא נגע בקובץ, תיקון שאינו בשורה המעוגנת, נוסח שגוי שנשאר, "כבר תוקן" בפרסום מחדש', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario({ files: { [PATH]: fileOf(LINES), [OTHER_PATH]: fileOf(['(א) ואלה שמות', '(ב) ראובן שמעון']) } });
  const ids = {};
  for (const [k, i] of [['notePartial', 5], ['noNote', 2], ['fakeCommit', 3], ['otherFile', 4], ['notAtLine', 1], ['stillThere', 6], ['fixedAlready', 7]]) {
    ids[k] = await s.ingest(`rq-${k}`, i);
    await s.approve(ids[k]);
  }
  const other = s.gh.pushExternal('main', { [OTHER_PATH]: fileOf(['(א) ואלה שמות בני', '(ב) ראובן שמעון']) }, 'ספר אחר');
  // notAtLine: בשורה המעוגנת נוסח אחר; stillThere: מתוקן, אבל עותק של הנוסח השגוי נשאר בסוף הספר
  const lines = LINES.map((l, i) => (i >= 2 && i !== 5 ? fixed(l) : i === 1 ? 'נוסח אחר לגמרי בלי התיקון' : l));
  const batch = s.gh.pushExternal('main', { [PATH]: fileOf([...lines, LINES[6]]) }, 'batch');
  const cite = `נקלט בקומיט ${batch.slice(0, 9)}`;
  await s.closeByMaintainer(ids.notePartial, { note: 'נקלט חלקית בקומיט 0123456ab' });
  await s.closeByMaintainer(ids.noNote, { note: null });
  await s.closeByMaintainer(ids.fakeCommit, { note: 'נקלט בקומיט 0badc0de1' });
  await s.closeByMaintainer(ids.otherFile, { note: `נקלט בקומיט ${other.slice(0, 9)}` });
  await s.closeByMaintainer(ids.notAtLine, { note: cite });
  await s.closeByMaintainer(ids.stillThere, { note: cite });
  await s.closeByMaintainer(ids.fixedAlready, { note: cite, action: CLOSED_PR_ACTION.HANDOFF_NOT_ABSORBED });
  const dir = tempDir(t);
  const buckets = { '2a_maint_rejected': [ids.notePartial], '4b_uncertain': [ids.noNote, ids.fakeCommit, ids.otherFile, ids.notAtLine, ids.stillThere], '2b_applied_then_overwritten': [ids.fixedAlready] };
  const run = await cli(s, ['--candidates', writeBuckets(dir, buckets), '--classified-at', s.gh.headSha('main')]);
  assert.equal(run.code, EXIT.OK, run.err);
  const why = (k) => reasonOf(run.summary, ids[k]).reason;
  assert.equal(why('notePartial'), 'note_partial');
  assert.equal(why('noNote'), 'no_close_note');
  assert.equal(why('fakeCommit'), 'cited_commit_not_verified');
  assert.equal(why('otherFile'), 'cited_commit_not_verified', 'הקומיט ב-main אבל לא נגע בקובץ');
  assert.equal(why('notAtLine'), 'fix_not_at_anchored_line');
  assert.equal(why('stillThere'), 'original_still_in_file');
  assert.equal(why('fixedAlready'), 'already_applied');
  assert.deepEqual(run.summary.eligibleIds, {});
});

test('בדיקה מחדש: נלקח בידי מתנדב, משימה פעילה, תוצאה שמורה שסותרת את הסיווג, והמזהה שהחקירה השאירה לאדם', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const { ids, classifiedAt } = await buildAll(s);
  assert.equal((await claimReport({ user: s.users.b, id: ids.B, config: CONFIG, now: NOW })).status, 200);
  await CorrectionJob.create({ type: 'publish', report: ids.C, status: 'pending', generation: 1, maxAttempts: 3, deadlineAt: at(50 * DAY) });
  await ErrorReport.updateOne({ _id: ids.D }, { $set: { 'publish.absorptionCheck.mainSha': classifiedAt, 'publish.absorptionCheck.path': PATH, 'publish.absorptionCheck.blobSha': 'f'.repeat(40) } });
  // עותק של D במזהה שהחקירה השאירה לאדם (4ב בלי הערת סגירה)
  const d = await s.load(ids.D);
  await ErrorReport.collection.insertOne({ ...d, _id: new mongoose.Types.ObjectId('6acf744cb9775d9e1a5d2528'), reportId: 'left-for-humans' });
  const dir = tempDir(t);
  const buckets = bucketsOf(ids);
  buckets['4b_uncertain'].push('6acf744cb9775d9e1a5d2528');
  const run = await cli(s, ['--candidates', writeBuckets(dir, buckets), '--classified-at', classifiedAt, '--exclude', ids.X]);
  const why = (id) => reasonOf(run.summary, id).reason;
  assert.equal(why(ids.B), 'manual_claimed');
  assert.equal(why(ids.C), 'active_job');
  assert.equal(why(ids.D), 'classification_mismatch');
  assert.equal(why('6acf744cb9775d9e1a5d2528'), 'no_close_note_left_for_humans');
  assert.equal(why(ids.X), 'excluded');
  assert.deepEqual(run.summary.eligibleIds, { F: [ids.F, ids.Fnet].sort() });
});

test('ספר שהועבר: עם מפת הנתיבים — ה-SHA והשורה בנתיב החדש, והקומיט המצוטט נמצא בהיסטוריה של הנתיב הישן', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const { ids, batch, classifiedAt } = await buildAll(s, { moveTo: NEW_PATH });
  const dir = tempDir(t);
  const buckets = { '3c_renamed_fix_at_line_uncertain': [ids.D], '3b_renamed_original_present_rejected': [ids.B] };
  const without = await cli(s, ['--candidates', writeBuckets(dir, buckets), '--classified-at', classifiedAt]);
  assert.deepEqual([reasonOf(without.summary, ids.D).reason, reasonOf(without.summary, ids.B).reason], ['target_missing', 'target_missing']);
  const mapFile = path.join(dir, 'path-map.json');
  writeFileSync(mapFile, JSON.stringify({ [PATH]: NEW_PATH }));
  const log = path.join(dir, 'l.jsonl');
  const run = await cli(s, ['--candidates', writeBuckets(dir, buckets), '--classified-at', classifiedAt, '--path-map', mapFile, '--apply', '--log', log]);
  assert.equal(run.code, EXIT.OK, run.err);
  const d = reasonOf(run.summary, ids.D);
  assert.deepEqual([d.result, d.path, d.renamedFrom, d.commits], ['written', NEW_PATH, PATH, [batch]]);
  assert.equal(reasonOf(run.summary, ids.B).result, 'written');
  const ev = await CorrectionEvent.findOne({ report: ids.D, type: 'maintainer_confirmed_absorbed' }).lean();
  assert.deepEqual([ev.data.path, ev.data.renamedFrom, ev.data.blobSha], [NEW_PATH, PATH, s.gh.fileSha('main', NEW_PATH)]);
});

// ---------------------------------------------------------------- תנאי הכתיבה

test('תנאי הכתיבה: לקיחה, generation, הערה, שגיאת פרסום או גרסה שהשתנו בין הבדיקה לכתיבה — לא נכתב (וחבילת הפרסום מחדש נמחקת)', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const { ids, classifiedAt } = await buildAll(s);
  const changes = {
    [ids.B]: async (id) => assert.equal((await claimReport({ user: s.users.b, id, config: CONFIG, now: NOW })).status, 200),
    [ids.C]: (id) => ErrorReport.updateOne({ _id: id }, { $inc: { workflowGeneration: 1 } }),
    [ids.D]: (id) => ErrorReport.updateOne({ _id: id }, { $set: { 'publish.prCloseComment.body': 'לא שולב' } }),
    [ids.X]: (id) => ErrorReport.updateOne({ _id: id }, { $set: { 'publish.lastError': 'github_500' } }),
    [ids.F]: (id) => ErrorReport.updateOne({ _id: id }, { $set: { currentRevision: 7 } }),
    [ids.Fnet]: (id) => ErrorReport.updateOne({ _id: id }, { $set: { 'manual.assignee': s.users.b._id } }),
  };
  const after1 = {};
  const hooks = {
    beforeWrite: async (r) => {
      await changes[String(r._id)](String(r._id));
      after1[String(r._id)] = JSON.stringify(await s.load(r._id));
    },
  };
  const packages = await ChangePackage.countDocuments();
  const res = await resolveFailedPublish({
    config: CONFIG, candidates: parseBuckets(bucketsOf(ids)), classifiedAt, apply: true, deps: { githubFetch: s.gh.fetch, hooks }, now: NOW, runId: 'r',
  });
  assert.deepEqual([res.written, res.raced], [0, 6]);
  for (const [id, snap] of Object.entries(after1)) assert.equal(JSON.stringify(await s.load(id)), snap, 'המצב שאחרי השינוי נשאר');
  assert.equal(await ChangePackage.countDocuments(), packages, 'חבילת הפרסום מחדש נמחקה');
  assert.equal(await CorrectionEvent.countDocuments({ 'data.script': FAILED_PUBLISH_SCRIPT }), 0);
});

// ---------------------------------------------------------------- שבת/יו"ט

test('שבת/יו"ט: סירוב לפני כל גישה למסד — dry-run, --apply ו---revert; שער שנכשל — סגור; חלון שמתחיל באמצע עוצר לפני הכתיבה הבאה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const { ids, classifiedAt } = await buildAll(s);
  const dir = tempDir(t);
  const b = writeBuckets(dir, bucketsOf(ids));
  const log = path.join(dir, 'l.jsonl');
  writeFileSync(log, '');
  const before1 = await snapAll();
  let loads = 0;
  for (const args of [['--candidates', b, '--classified-at', classifiedAt], ['--candidates', b, '--classified-at', classifiedAt, '--apply', '--log', log], ['--revert', log], ['--revert', log, '--apply']]) {
    const run = await cli(s, args, { closed: () => true, loadConfig: async () => { loads += 1; return CONFIG; } });
    assert.equal(run.code, EXIT.REFUSED, JSON.stringify(args));
    assert.match(run.err, /שבת\/יום טוב/);
    assert.deepEqual([run.connects, run.summary], [0, null], 'אין חיבור למסד');
  }
  assert.equal((await cli(s, ['--candidates', b, '--classified-at', classifiedAt], { closed: () => { throw new Error('boom'); } })).code, EXIT.REFUSED);
  assert.equal(loads, 0);
  assert.equal(await snapAll(), before1);

  // פתוח בבדיקה הראשונה ובכתיבה הראשונה, נסגר לפני השנייה
  let checks = 0;
  const run = await cli(s, ['--candidates', b, '--classified-at', classifiedAt, '--apply', '--log', log], { closed: () => ++checks > 2 });
  assert.equal(run.code, EXIT.REFUSED);
  assert.deepEqual([run.summary.stoppedForRest, run.summary.written], [true, 1]);
  assert.match(run.err, /ההרצה נעצרה/);
  assert.equal(readLogRows(log).length, 1);
  assert.equal(await ErrorReport.countDocuments({ state: { $ne: 'open' } }), 1);
  // ביטול באמצע: אותו שער
  checks = 0;
  const undo = await cli(s, ['--revert', log, '--apply'], { closed: () => ++checks > 1 });
  assert.deepEqual([undo.code, undo.summary.stoppedForRest, undo.summary.reverted], [EXIT.REFUSED, true, 0]);
  const res = await revertFailedPublish({ rows: readLogRows(log), apply: true, isRestClosed: () => false });
  assert.equal(res.reverted, 1);
  await noEmail();
});

test('קובץ הסקריפט נטען ומחבר את ה-CLI (--help: בלי מסד ובלי שער)', () => {
  const script = fileURLToPath(new URL('../../../scripts/resolve-corrections-failed-publish.mjs', import.meta.url));
  const res = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', script, '--help'], {
    encoding: 'utf8', cwd: fileURLToPath(new URL('../../../', import.meta.url)), timeout: 60_000, env: { ...process.env, MONGODB_URI: 'mongodb://127.0.0.1:1/none' },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /--classified-at/);
});

// ---------------------------------------------------------------- G: הקבצים הענקיים, אחרי מיזוג ה-PR

test('G: רק עם --class G; לפני המיזוג — "ממתין" (לא לאדם); אחרי המיזוג — closed_published בתקציב הגדול, גם כשהקובץ השתנה מאז הסיווג', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const ids = {};
  for (const [k, i] of [['g1', 2], ['g2', 5], ['gElsewhere', 6]]) ids[k] = await s.ingest(`g-${k}`, i);
  s.gh.hooks.beforeRequest = ({ method, path: p }) => (method === 'POST' && p.endsWith('/git/blobs') ? json(422, { message: 'Sorry, your input was too large to process' }) : null);
  for (const id of Object.values(ids)) await s.approve(id, { expect: 'failed' });
  s.gh.hooks.beforeRequest = null;
  const classifiedAt = s.gh.headSha('main');
  const dir = tempDir(t);
  const b = writeBuckets(dir, { N_large_file_422: Object.values(ids) });

  const dflt = await cli(s, ['--candidates', b, '--classified-at', classifiedAt]);
  assert.deepEqual([dflt.summary.classesRun, dflt.summary.rows.length], [['B', 'C', 'D', 'X', 'F'], 0], 'בלי --class: G אינו רץ');
  assert.match(dflt.err, /--class G/);
  const before1 = await snapAll();
  const waiting = await cli(s, ['--candidates', b, '--classified-at', classifiedAt, '--class', 'G', '--apply', '--log', path.join(dir, 'w.jsonl')]);
  assert.equal(waiting.code, EXIT.OK, waiting.err);
  assert.equal(waiting.summary.written, 0);
  for (const id of Object.values(ids)) assert.equal(reasonOf(waiting.summary, id).reason, 'fix_not_in_main_yet');
  assert.deepEqual(waiting.summary.needsPerson, [], 'ממתין למיזוג — לא לאדם');
  assert.equal(await snapAll(), before1);

  // ה-PR של מנהל הספרייה מוזג: g1 ו-g2 תוקנו; ב-gElsewhere התיקון בשורה, אבל עותק של הנוסח השגוי נשאר בסוף הספר
  const lines = LINES.map((l, i) => ([2, 5, 6].includes(i) ? fixed(l) : l));
  s.gh.pushExternal('main', { [PATH]: fileOf([...lines, LINES[6]]) }, 'Merge pull request: תיקונים מקומיים לקבצים גדולים');
  const log = path.join(dir, 'g.jsonl');
  const run = await cli(s, ['--candidates', b, '--classified-at', classifiedAt, '--class', 'G', '--apply', '--log', log]);
  assert.equal(run.code, EXIT.OK, run.err);
  assert.deepEqual(run.summary.eligibleIds, { G: [ids.g1, ids.g2].sort() });
  assert.equal(reasonOf(run.summary, ids.gElsewhere).reason, 'original_still_in_file');
  assert.deepEqual(run.summary.needsPerson, [{ id: ids.gElsewhere, class: 'G', bucket: 'N_large_file_422', reason: 'original_still_in_file' }]);
  for (const id of [ids.g1, ids.g2]) {
    const x = await s.load(id);
    assert.deepEqual([x.state, x.closeReason, x.publish.status, x.inclusion.status, x.manual.status], ['closed_published', 'large_file_fix_merged', 'committed', 'merged_to_main', 'none']);
    const ev = await CorrectionEvent.findOne({ report: id, type: 'large_file_fix_merged' }).lean();
    assert.deepEqual([ev.data.script, ev.data.class, ev.data.locateLimits, ev.data.rule], [FAILED_PUBLISH_SCRIPT, 'G', { ...LOCATE_BUDGETS.large }, 'absorbed:applied'], 'התקציב הגדול של סוג א');
    assert.equal(ev.data.mainSha, s.gh.headSha('main'));
  }
  assert.equal((await s.load(ids.gElsewhere)).state, 'open');
  // ביטול כמו בשאר הסוגים
  const undo = await cli(s, ['--revert', log, '--apply']);
  assert.equal(undo.summary.reverted, 2);
  assert.equal((await s.load(ids.g1)).state, 'open');
  await noEmail();
});

// ---------------------------------------------------------------- F: פסקה שהייבוא שבר מחדש

test('F: פסקה שהייבוא מחדש שבר (העיגון אינו נמצא) — מדולג ומופיע ב-needsPerson; השאר מתפרסמים מחדש', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const ok = await s.ingest('f-ok', 2);
  const broken = await s.ingest('f-broken', 5);
  for (const id of [ok, broken]) {
    await s.approve(id);
    await s.closeByMaintainer(id, { note: 'נקלט בקומיט 0123456ab', action: CLOSED_PR_ACTION.HANDOFF_NOT_ABSORBED });
  }
  // הייבוא מחדש: השורה של broken (והשכנים שלה) נשברו לשורות אחרות; ok נשארה במקומה עם הנוסח השגוי
  const reflowed = LINES.flatMap((l, i) => (i >= 4 && i <= 6 ? l.split(' ').reduce((acc, w, k) => {
    if (k % 4 === 0) acc.push(w);
    else acc[acc.length - 1] += ` ${w}`;
    return acc;
  }, []) : [l]));
  s.gh.pushExternal('main', { [PATH]: fileOf(reflowed) }, 'ייבוא מחדש');
  const dir = tempDir(t);
  const run = await cli(s, ['--candidates', writeBuckets(dir, { '2b_applied_then_overwritten': [ok, broken] }), '--classified-at', s.gh.headSha('main')]);
  assert.equal(run.code, EXIT.OK, run.err);
  assert.deepEqual(run.summary.eligibleIds, { F: [ok] });
  const why = reasonOf(run.summary, broken).reason;
  assert.ok(/^(not_anchored|source_|original_not_at_anchored_line_)/.test(why), why);
  assert.deepEqual(run.summary.needsPerson, [{ id: broken, class: 'F', bucket: '2b_applied_then_overwritten', reason: why }]);
});
