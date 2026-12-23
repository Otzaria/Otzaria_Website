/**
 * בדיקות אינטגרציה: PR פתוח שמתנגש עם main נבנה מחדש על main (אותו ענף ואותו מספר), נסגר כ"נקלט" כשהתיקון כבר שם, או
 * ממתין ואז עובר לידני; ו-PR שנסגר בלי מיזוג נסגר כ"נקלט" לפי ראיה מהקומיט שמנהל הספרייה מצטט. MongoDB אמיתי ו-GitHub מדומה.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import ErrorReport from '../../models/ErrorReport.js';
import CorrectionEvent from '../../models/CorrectionEvent.js';
import { runWorkerBatch } from './worker.js';
import { migrateClosedPullReports, revertClosedPullMigration } from './migrate.js';
import { MANUAL_COMMIT_EVIDENCE } from './closed-pr-migration-cli.js';
import { startMongo } from './testing/mongo.js';
import { createClosedPrScenario, LINES, PATH, fileOf, at, DAY } from './testing/closed-pr-scenario.js';

let db;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });
beforeEach(async () => { if (!db.skip) await db.reset(); });

const P = LINES[0];
const X = P.replace('בתחלה', 'בתחילה');
const Y = P.replace('מנוחה', 'מנוחת');
const XY = X.replace('מנוחה', 'מנוחת');
const withLine = (i, text) => LINES.map((l, k) => (k === i ? text : l));
const line0 = (content) => content.split('\r\n')[2];
const events = async (id, type) => CorrectionEvent.find({ report: id, type }).lean();
const branchWrites = (gh, branch) => gh.calls.filter((c) => c.method === 'PATCH' && c.path.endsWith(`/git/refs/heads/${branch}`));
// מגבלת חישוב זעירה לשלב האיתור: המאתר לבדו נשאר "לא ודאי" (unlocated_crowded_work) — כמו בקבצים הגדולים בייצור
const CROWDED = { maxWork: 1 };
// ומנהל הספרייה איחד את הפסקה עם אחרת: גם לפי דמיון (edited-line.js) אי אפשר לזהות אותה
const MERGED = `ועוד אמרו שם חכמי הדור ההוא כי כל המעשים הללו נרשמו בספר אחד גדול ${XY}`;

/** שני דיווחים על אותה פסקה, כל אחד עם PR משלו על אותו בסיס; הראשון מוזג. */
async function twoOnOneLine(t, { first = X, second = Y } = {}) {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const x = await s.ingest('rx', 0, { proposed: first });
  const rx = await s.approve(x);
  const y = await s.ingest('ry', 0, { proposed: second });
  const ry = await s.approve(y, { user: s.users.b });
  assert.notEqual(rx.publish.prNumber, ry.publish.prNumber);
  s.gh.mergePull(rx.publish.prNumber);
  return { s, x, y, ry };
}

test('PR מתנגש אחרי מיזוג של PR אחר על אותה פסקה → נבנה מחדש על main: אותו ענף ומספר, שני התיקונים נשמרים; בלי בנייה חוזרת', async (t) => {
  const ctx = await twoOnOneLine(t);
  if (!ctx) return;
  const { s, x, y, ry } = ctx;
  const mainBefore = s.gh.headSha('main');
  await s.work(at(60));
  assert.equal((await s.load(x)).closeReason, 'pr_merged');
  const r = await s.load(y);
  assert.equal(r.state, 'open');
  assert.equal(r.publish.status, 'pr_opened');
  assert.equal(r.publish.prNumber, ry.publish.prNumber);
  assert.equal(r.publish.conflictReason, null);
  assert.equal(r.publish.rebuilt.rule, 'rebased');
  assert.equal(r.publish.rebuilt.count, 1);
  const head = s.gh.refs.get(r.publish.branch);
  assert.equal(r.publish.commitSha, head);
  assert.notEqual(head, ry.publish.commitSha);
  // קומיט אחד מעל הראש של main, ובו רק השורה הזו — עם שני התיקונים
  const commit = s.gh.commits.get(head);
  assert.deepEqual(commit.parents, [mainBefore]);
  assert.match(commit.message, new RegExp(`Publish-Attempt: ${r.publish.attemptId}`));
  assert.equal(line0(s.gh.readFile(r.publish.branch, PATH)), XY);
  assert.equal(s.gh.readFile(r.publish.branch, PATH), fileOf(withLine(0, XY)));
  assert.equal(s.gh.pulls[r.publish.prNumber - 1].state, 'open');
  assert.equal((await events(y, 'pr_rebuilt')).length, 1);
  // אצווה נוספת: main לא השתנה → אין בנייה נוספת
  await s.work(at(120));
  assert.equal(s.gh.refs.get(r.publish.branch), head);
  assert.equal((await s.load(y)).publish.rebuilt.count, 1);
  // מנהל הספרייה ממזג → נסגר כפורסם
  s.gh.mergePull(r.publish.prNumber);
  await s.work(at(180));
  const done = await s.load(y);
  assert.equal(done.state, 'closed_published');
  assert.equal(line0(s.gh.readFile('main', PATH)), XY);
});

test('אחרי הבנייה: שינוי סמוך ו-GitHub "מתנגש" → נבנה שוב מהעריכה המאושרת; ותיקון שני באותה פסקה קצרה (דמיון < 0.9) → נבנה לפי הפסקה עצמה', async (t) => {
  const ctx = await twoOnOneLine(t);
  if (!ctx) return;
  const { s, y } = ctx;
  await s.work(at(60));
  let r = await s.load(y);
  s.gh.pushExternal('main', { [PATH]: fileOf(withLine(1, `${LINES[1]} נוסף`).map((l, i) => (i === 0 ? X : l))) }, 'שורה סמוכה');
  s.gh.mergeable.set(r.publish.prNumber, false);
  await s.work(at(120));
  r = await s.load(y);
  assert.equal(r.publish.rebuilt.count, 2);
  assert.equal(r.publish.rebuilt.rule, 'rebased');
  assert.equal(s.gh.readFile(r.publish.branch, PATH), fileOf(withLine(1, `${LINES[1]} נוסף`).map((l, i) => (i === 0 ? XY : l))));
  s.gh.mergeable.delete(r.publish.prNumber);
  // תיקון נוסף של מנהל הספרייה באותה פסקה: בפסקה של 11 מילים הדמיון יורד מתחת ל-0.9, אבל אין בקובץ שורה דומה אחרת
  s.gh.pushExternal('main', { [PATH]: fileOf(withLine(1, `${LINES[1]} נוסף`).map((l, i) => (i === 0 ? X.replace('נברא', 'נבראו') : l))) }, 'תיקון נוסף');
  await s.work(at(180));
  r = await s.load(y);
  assert.equal(r.publish.rebuilt.count, 3);
  assert.equal(r.publish.rebuilt.rule, 'edited');
  assert.equal(r.publish.conflictReason, null);
  assert.equal(line0(s.gh.readFile(r.publish.branch, PATH)), XY.replace('נברא', 'נבראו'), 'כל שלושת התיקונים');
});

test('תיקון אחר במילה הסמוכה לעריכה → נבנה מחדש, ושני התיקונים נשמרים', async (t) => {
  const ctx = await twoOnOneLine(t, { first: P.replace('ובאמת', 'באמת'), second: P.replace('בחסד', 'בחסדו') });
  if (!ctx) return;
  await ctx.s.work(at(60));
  const r = await ctx.s.load(ctx.y);
  assert.deepEqual([r.publish.status, r.publish.conflictReason, r.publish.rebuilt.rule], ['pr_opened', null, 'edited']);
  assert.equal(line0(ctx.s.gh.readFile(r.publish.branch, PATH)), P.replace('בחסד ובאמת', 'בחסדו באמת'));
});

test('נוסח שלישי במקום העריכה עצמו → אין בנייה; ממתינים (pr_conflict_unhealable), ובתום ההמתנה לידני עם האישור שנפסל', async (t) => {
  const ctx = await twoOnOneLine(t, { first: P.replace('בחסד', 'בחסדי'), second: P.replace('בחסד', 'בחסדו') });
  if (!ctx) return;
  const { s, y, ry } = ctx;
  await s.work(at(60));
  let r = await s.load(y);
  assert.equal(r.publish.status, 'pr_opened');
  assert.equal(r.publish.conflictReason, 'pr_conflict_unhealable');
  assert.ok(r.publish.unhealableSince);
  assert.equal(s.gh.refs.get(r.publish.branch), ry.publish.commitSha);
  assert.equal(branchWrites(s.gh, r.publish.branch).length, 0);
  await s.work(at(60 + DAY / 2));
  assert.equal((await s.load(y)).publish.status, 'pr_opened');
  await s.work(at(120 + DAY));
  r = await s.load(y);
  assert.equal(r.state, 'open');
  assert.equal(r.publish.status, 'failed');
  assert.equal(r.manual.status, 'queued');
  assert.equal(r.manual.handoffReason, 'pr_conflict_unhealable');
  assert.equal(r.approval.authority, 'none');
  assert.equal(r.approval.changeId, null);
  assert.equal(branchWrites(s.gh, r.publish.branch).length, 0);
  assert.equal(s.gh.pulls[r.publish.prNumber - 1].state, 'open');
  assert.equal((await events(y, 'pr_conflict_unhealable')).length, 1);
});

test('אותו תיקון כבר ב-main וה-PR פתוח (GitHub: לא ניתן למיזוג) → הדיווח נסגר כ"נקלט"; ה-PR עצמו אינו נסגר ואינו נדחף', async (t) => {
  const ctx = await twoOnOneLine(t, { first: Y, second: Y });
  if (!ctx) return;
  const { s, y, ry } = ctx;
  await s.work(at(60));
  // GitHub עוד לא קבע (mergeable null) והשורה כבר מתוקנת במקומה → אין התנגשות, ממתינים למנהל הספרייה
  assert.equal((await s.load(y)).publish.status, 'pr_opened');
  s.gh.mergeable.set(ry.publish.prNumber, false);
  await s.work(at(120));
  const r = await s.load(y);
  assert.equal(r.state, 'closed_published');
  assert.equal(r.closeReason, 'absorbed_while_pr_open');
  assert.equal(r.publish.absorbed, true);
  assert.equal(s.gh.pulls[ry.publish.prNumber - 1].state, 'open');
  assert.equal(branchWrites(s.gh, ry.publish.branch).length, 0);
  assert.equal(s.gh.issueComments.length, 0);
  assert.equal((await events(y, 'pr_absorbed_while_open')).length, 1);
});

test('שינוי בשורה סמוכה בלבד ו-GitHub "מתנגש" → נבנה מחדש עם אותה שורה במקומה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const y = await s.ingest('ry', 1, { proposed: LINES[1].replace('שוממה', 'שוממת') });
  const ry = await s.approve(y);
  s.gh.pushExternal('main', { [PATH]: fileOf(withLine(2, `${LINES[2]} נוסף`)) }, 'שורה סמוכה');
  await s.work(at(60));
  assert.equal((await s.load(y)).publish.rebuilt, undefined);
  s.gh.mergeable.set(ry.publish.prNumber, false);
  await s.work(at(120));
  const r = await s.load(y);
  assert.equal(r.publish.rebuilt.rule, 'in_place');
  assert.equal(s.gh.readFile(r.publish.branch, PATH), fileOf(withLine(2, `${LINES[2]} נוסף`).map((l, i) => (i === 1 ? LINES[1].replace('שוממה', 'שוממת') : l))));
});

test('המתנה מכוונת (publish.hold), ראש PR שמנהל הספרייה דחף אליו, ו-PR שנסגר בזמן הבנייה → לא נוגעים בענף', async (t) => {
  // hold
  const a = await twoOnOneLine(t);
  if (!a) return;
  await ErrorReport.updateOne({ _id: a.y }, { $set: { 'publish.hold': { reason: 'content_audit', at: new Date() } } });
  await a.s.work(at(60));
  let r = await a.s.load(a.y);
  assert.equal(r.publish.conflictReason, 'base_changed_while_pr_open');
  assert.equal(r.publish.rebuilt, undefined);
  assert.equal(branchWrites(a.s.gh, r.publish.branch).length, 0);
  // מוסרים את הסימון → נבנה
  await ErrorReport.updateOne({ _id: a.y }, { $unset: { 'publish.hold': 1 } });
  await a.s.work(at(120));
  assert.equal((await a.s.load(a.y)).publish.rebuilt.count, 1);

  // ראש זר
  await db.reset();
  const b = await twoOnOneLine(t);
  const rb = await b.s.load(b.y);
  b.s.gh.refs.set(rb.publish.branch, b.s.gh.headSha('main'));
  await b.s.work(at(60));
  r = await b.s.load(b.y);
  assert.equal(r.publish.lastError, 'pr_head_moved');
  assert.equal(r.publish.rebuilt, undefined);
  assert.equal(branchWrites(b.s.gh, r.publish.branch).length, 0);

  // ה-PR נסגר אחרי יצירת הקומיט ולפני עדכון הענף
  await db.reset();
  const c = await twoOnOneLine(t);
  const rc = await c.s.load(c.y);
  c.s.gh.hooks.afterRequest = ({ method, path }) => {
    if (method === 'POST' && path === '/git/commits') c.s.gh.closePull(rc.publish.prNumber);
  };
  await c.s.work(at(60));
  c.s.gh.hooks.afterRequest = null;
  r = await c.s.load(c.y);
  assert.equal(r.publish.rebuilt, undefined);
  assert.equal(branchWrites(c.s.gh, r.publish.branch).length, 0);
});

// ---------------------------------------------------------------- ראיה מקומיט (PR שנסגר)

const crowdedWork = (s, now) => runWorkerBatch({ config: s.config, workerId: 'w', deps: { githubFetch: s.gh.fetch, random: () => 0, locateLimits: CROWDED }, now });

/** דיווח עם PR; מנהל הספרייה מחיל אותו בקומיט מרוכז (עם תיקון נוסף) וסוגר את ה-PR עם הערה. */
async function appliedByMaintainer(t, { note = (sha) => `התיקון נבדק ונקלט בקומיט ${sha.slice(0, 9)} ונדחף ל-main. תודה!`, applied = MERGED, extra = [] } = {}) {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const y = await s.ingest('ry', 0, { proposed: Y });
  const ry = await s.approve(y);
  await new Promise((r) => setTimeout(r, 5));
  s.gh.pushExternal('main', { [PATH]: fileOf([...withLine(0, applied), ...extra]) }, 'תיקוני הבוט: PR מרוכז');
  const sha = s.gh.headSha('main');
  s.gh.closePull(ry.publish.prNumber, { comment: note(sha), at: at(30) });
  return { s, y, ry, sha };
}

test('PR שנסגר, הקליטה לא הוכרעה מהתוכן, ומנהל הספרייה ציטט קומיט שמכיל את העריכה → נסגר כ-maintainer_commit_verified', async (t) => {
  const ctx = await appliedByMaintainer(t);
  if (!ctx) return;
  const { s, y, sha } = ctx;
  await crowdedWork(s, at(60));
  const r = await s.load(y);
  assert.equal(r.state, 'closed_published');
  assert.equal(r.closeReason, 'maintainer_commit_verified');
  assert.equal(r.publish.absorptionCheck.detail, 'maintainer_commit_verified');
  const [ev] = await events(y, 'maintainer_commit_verified');
  assert.equal(ev.data.commitEvidence.commit, sha);
  assert.equal(ev.data.commitEvidence.cited, true);
});

test('ראיה מקומיט — כל ספק נשאר בהמתנה: הערת דחייה, תיקון בנוסח אחר, טעות שנשארה בעותק נוסף, המתנה מכוונת', async (t) => {
  const cases = [
    { note: () => 'לא נקלט: הנוסח המקורי נכון', detail: null },
    { applied: P.replace('מנוחה', 'מנוחות'), detail: 'fix_not_in_main' },
    // הטעות נשארה בעותק נוסף: כלל הקליטה כבר אומר "ממתין" — הראיה מקומיט אינה נבדקת כלל
    { extra: [P], detail: null },
    { hold: true, detail: null },
  ];
  for (const c of cases) {
    if (!db.skip) await db.reset();
    const ctx = await appliedByMaintainer(t, c);
    if (!ctx) return;
    if (c.hold) await ErrorReport.updateOne({ _id: ctx.y }, { $set: { 'publish.hold': { reason: 'test' } } });
    await crowdedWork(ctx.s, at(60));
    const r = await ctx.s.load(ctx.y);
    assert.equal(r.state, 'open', JSON.stringify(c));
    assert.equal(r.publish.status, 'pr_opened');
    assert.equal(r.publish.commitEvidence?.detail ?? null, c.detail, JSON.stringify(c));
  }
});

test('migration --commit-evidence --only-close: דיווח בתור הידני נסגר לפי הקומיט; אחר — בלי כתיבה; ביטול ההרצה מחזיר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const y = await s.ingest('ry', 0, { proposed: Y });
  await s.approve(y);
  const z = await s.ingest('rz', 3, {});
  await s.approve(z, { user: s.users.b });
  await new Promise((r) => setTimeout(r, 5));
  s.gh.pushExternal('main', { [PATH]: fileOf(withLine(0, MERGED)) }, 'תיקוני הבוט: PR מרוכז');
  const sha = s.gh.headSha('main');
  // מעקב ה-PR הישן העביר את שניהם לידני ("המקור השתנה אחרי סגירת ה-PR"), עם הערת הסגירה — כמו בייצור
  await s.closeByMaintainer(y, { note: `התיקון נבדק ונקלט בקומיט ${sha.slice(0, 9)} ונדחף ל-main. תודה!` });
  await s.closeByMaintainer(z, { note: 'לא נקלט: כבר תוקן אחרת' });
  const beforeZ = JSON.stringify(await s.load(z));
  const opts = { config: s.config, deps: { githubFetch: s.gh.fetch, locateLimits: CROWDED }, now: at(16 * DAY), commitEvidence: MANUAL_COMMIT_EVIDENCE, onlyClose: true };
  const dry = await migrateClosedPullReports(opts);
  assert.equal(dry.commitEvidence.verified, 1);
  assert.equal((await s.load(y)).state, 'open');
  const res = await migrateClosedPullReports({ ...opts, apply: true, runId: 'run-ce' });
  assert.equal(res.written.close_absorbed, 1);
  assert.equal(res.skipped.notClose, 1);
  const r = await s.load(y);
  assert.equal(r.state, 'closed_published');
  assert.equal(r.closeReason, 'maintainer_commit_verified');
  assert.equal(r.manual.handoffReason, null);
  const [ev] = await events(y, 'maintainer_commit_verified');
  assert.equal(ev.data.commitEvidence.commit, sha);
  assert.equal(JSON.stringify(await s.load(z)), beforeZ);
  const rev = await revertClosedPullMigration({ apply: true, runId: 'run-ce' });
  assert.equal(rev.reverted, 1);
  const back = await s.load(y);
  assert.equal(back.state, 'open');
  assert.equal(back.publish.status, 'failed');
  assert.equal(back.manual.handoffReason, 'source_changed_after_pr_close');
  // סימון המתנה מכוונת: ההרצה אינה נוגעת
  await ErrorReport.updateOne({ _id: y }, { $set: { 'publish.hold': { reason: 'test' } } });
  const held = await migrateClosedPullReports({ ...opts, apply: true, now: at(17 * DAY), runId: 'run-2' });
  assert.equal(held.skipped.held, 1);
  assert.equal((await s.load(y)).state, 'open');
});
