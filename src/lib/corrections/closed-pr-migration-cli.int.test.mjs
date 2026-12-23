/**
 * בדיקות אינטגרציה לתוספות של סקריפט ה-migration של PR שנסגרו (scripts/migrate-corrections-closed-prs.mjs,
 * closed-pr-migration-cli.js): תקציב חישוב גדול יותר לשלב האיתור בהרצה ידנית בלבד, ספר שהועבר (מפת נתיבים), סירוב
 * בשבת/יו"ט (גם ב-dry-run ובביטול) ועצירה באמצע, --exclude, וביטול של הרצה אחת בלבד. MongoDB אמיתי ו-GitHub מדומה.
 * הרצה: npm test
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ErrorReport from '../../models/ErrorReport.js';
import CorrectionEvent from '../../models/CorrectionEvent.js';
import { migrateClosedPullReports } from './migrate.js';
import { EXIT, LOCATE_BUDGETS, migrationRunId, parseMigrationArgs, parsePathMap, runClosedPrMigrationCli } from './closed-pr-migration-cli.js';
import { ABSORPTION_RULE_VERSION, createAbsorptionChecker } from './closed-pr.js';
import { locateLimits } from './locate-edit.js';
import { manualQueueSet } from './store.js';
import { startMongo } from './testing/mongo.js';
import { CONFIG, DAY, PATH, at, createClosedPrScenario, fileOf, withFixes } from './testing/closed-pr-scenario.js';

let db;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });
beforeEach(async () => { if (!db.skip) await db.reset(); });

const NEW_PATH = 'ToratEmetToOtzaria/ספרים/אוצריא/תנך/תורה/ספר בראשית.txt';
const NOW = at(40 * DAY);

/** המעקב הישן: ה-PR נסגר (מזמן — תום ההמתנה לקליטה עבר) ונכשל לידני (publish_failed), כמו 515 הדיווחים לפני ה-migration. */
async function failedOld(s, id, observedAt = at(DAY)) {
  const r = await s.load(id);
  s.gh.closePull(r.publish.prNumber, { comment: 'נקלט בקומיט abcdef123', at: observedAt });
  await ErrorReport.updateOne({ _id: id }, { $set: { 'publish.status': 'failed', 'publish.lastError': 'pr_closed_unmerged', 'publish.updatedAt': observedAt, ...manualQueueSet('publish_failed', observedAt) } });
}

/** הסקריפט בתוך התהליך: שער השבת, המסד והפלט מוזרקים. */
async function cli(s, args, { closed = () => false, now = NOW, ...deps } = {}) {
  const out = [];
  const err = [];
  let connects = 0;
  const code = await runClosedPrMigrationCli(args, {
    isRestClosed: closed, githubFetch: s?.gh.fetch, loadConfig: async () => CONFIG, now: () => now,
    out: (x) => out.push(String(x)), err: (x) => err.push(String(x)), connect: async () => { connects += 1; }, disconnect: async () => {}, ...deps,
  });
  const json = out.find((x) => x.startsWith('{'));
  return { code, out: out.join('\n'), err: err.join('\n'), summary: json ? JSON.parse(json) : null, connects };
}

const snapAll = async () => JSON.stringify(await ErrorReport.find({}).sort({ _id: 1 }).lean());

// ---------------------------------------------------------------- ארגומנטים ומגבלות

test('ארגומנטים: --locate-budget/--max-cells/--path-map/--exclude/--run; צירופים שגויים נדחים', () => {
  assert.deepEqual(parseMigrationArgs(['--apply', '--locate-budget', 'large', '--max-cells=40000000', '--exclude', 'a'.repeat(24)]), {
    apply: true, revert: false, allRuns: false, run: null, out: null, budget: 'large', maxCells: 40_000_000, pathMapFile: null, exclude: ['a'.repeat(24)], includeAwaiting: false, commitEvidence: false, onlyClose: false, help: false,
  });
  assert.equal(parseMigrationArgs(['--include-awaiting', '--locate-budget', 'large']).includeAwaiting, true);
  const ce = parseMigrationArgs(['--include-awaiting', '--commit-evidence', '--only-close']);
  assert.equal(ce.commitEvidence, true);
  assert.equal(ce.onlyClose, true);
  for (const bad of [
    ['--locate-budget', 'huge'], ['--max-cells', '50000000'], ['--locate-budget', 'large', '--max-cells', '10'], ['--exclude', 'x'],
    ['--run', 'r1'], ['--revert', '--locate-budget', 'large'], ['--revert', '--exclude', 'a'.repeat(24)], ['--apply=1'], ['--what'],
    ['--all-runs'], ['--apply', '--all-runs'], ['--revert', '--run', 'closed-prs-20261128T201500Z', '--all-runs'], ['--revert', '--all-runs=1'],
    ['--revert', '--include-awaiting'], ['--include-awaiting=1'], ['--revert', '--commit-evidence'], ['--revert', '--only-close'], ['--commit-evidence=1'],
  ]) assert.ok(parseMigrationArgs(bad).error, JSON.stringify(bad));
  // ביטול כללי בכתיבה — רק עם --all-runs; תצוגה מקדימה (dry-run) כללית מותרת
  assert.match(parseMigrationArgs(['--revert', '--apply']).error, /--all-runs/);
  assert.equal(parseMigrationArgs(['--revert', '--apply', '--all-runs']).allRuns, true);
  assert.equal(parseMigrationArgs(['--revert']).error, undefined);
  assert.equal(parseMigrationArgs(['--revert', '--run', 'closed-prs-20261128T201500Z', '--apply']).error, undefined);
  assert.equal(parseMigrationArgs(['--revert', '--run', 'closed-prs-20261128T201500Z']).run, 'closed-prs-20261128T201500Z');
  assert.equal(migrationRunId(new Date('2026-11-28T20:15:00.123Z')), 'closed-prs-20261128T201500Z');
  // התקציב הגדול: אותם מפתחות כמו ברירת המחדל, כולם גדולים ממנה (הכלל עצמו אינו משתנה)
  const dflt = locateLimits();
  for (const [k, v] of Object.entries(LOCATE_BUDGETS.large)) assert.ok(v > dflt[k], k);
  assert.throws(() => parsePathMap({ [PATH]: 'ToratEmetToOtzaria/../x.txt' }), /נתיב לא תקין/);
  assert.throws(() => parsePathMap({ [PATH]: PATH }), /נתיב לא תקין/);
  assert.throws(() => parsePathMap({}), /ריקה/);
  assert.equal(parsePathMap({ [PATH]: NEW_PATH }).get(PATH), NEW_PATH);
});

test('תקציב חישוב: עובר רק מהרצה ידנית ונרשם; ה-worker והבדיקה הרגילה — במגבלות ברירת המחדל, ואינם ממחזרים תוצאה שחושבה בתקציב אחר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const id = await s.ingest('budget', 2);
  await s.approve(id);
  await failedOld(s, id);
  s.gh.pushExternal('main', { [PATH]: fileOf(withFixes([2])) }, 'batch');
  // אותה הכרעה בכל המגבלות שמספיקות; מגבלה קטנה מדי → "לא ודאי" (נשאר בתור הידני), ובלי מגבלות — ההכרעה של היום
  const tiny = await migrateClosedPullReports({ config: CONFIG, deps: { githubFetch: s.gh.fetch, locateLimits: { maxWork: 1 } }, now: NOW });
  assert.deepEqual(tiny.details, { 'changed:unlocated_crowded_work': 1 });
  assert.deepEqual(tiny.locateLimits, { ...locateLimits(), maxWork: 1 });
  const plain = await migrateClosedPullReports({ config: CONFIG, deps: { githubFetch: s.gh.fetch }, now: NOW });
  assert.deepEqual([plain.details, plain.locateLimits], [{ 'absorbed:applied': 1 }, null]);

  const run = await cli(s, ['--apply', '--locate-budget', 'large']);
  assert.equal(run.code, EXIT.OK, run.err);
  assert.deepEqual(run.summary.locateLimits, { ...LOCATE_BUDGETS.large });
  assert.deepEqual(run.summary.written, { close_absorbed: 1 });
  const r = await s.load(id);
  assert.equal(r.state, 'closed_published');
  assert.deepEqual(r.publish.absorptionCheck.locateLimits, { ...LOCATE_BUDGETS.large }, 'התוצאה מסומנת');
  const ev = await CorrectionEvent.findOne({ report: id, type: 'pr_absorbed' }).lean();
  assert.deepEqual([ev.data.migration, ev.data.migrationRun, ev.data.locateLimits], [true, run.summary.runId, { ...LOCATE_BUDGETS.large }]);

  // הבודק של ה-worker (בלי deps.locateLimits): תוצאה שמורה מתקציב אחר אינה ממוחזרת; תוצאה רגילה — כן
  const checker = createAbsorptionChecker({ config: CONFIG, deps: { githubFetch: s.gh.fetch } });
  const mainSha = s.gh.headSha('main');
  const prev = { v: ABSORPTION_RULE_VERSION, mainSha, blobSha: s.gh.fileSha('main', PATH), path: PATH, changeId: r.publish.changeId, outcome: 'changed', detail: 'line_changed', baseError: false };
  const report = { ...r, publish: { ...r.publish, absorptionCheck: { ...prev, locateLimits: { ...LOCATE_BUDGETS.large } } } };
  const fresh = await checker.check(report);
  assert.equal(fresh.reused, undefined);
  assert.deepEqual([fresh.outcome, fresh.locateLimits], ['absorbed', undefined], 'נבדק מחדש במגבלות ברירת המחדל');
  assert.equal((await checker.check({ ...r, publish: { ...r.publish, absorptionCheck: prev } })).reused, 'main');
});

// ---------------------------------------------------------------- ספר שהועבר

test('ספר שהועבר: בלי מפת נתיבים — target_missing ונשאר; עם המפה — אותו כלל על הקובץ בנתיב החדש, נסגר ונרשם renamedFrom', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const moved = await s.ingest('moved', 2);
  const stays = await s.ingest('stays', 4);
  for (const id of [moved, stays]) {
    await s.approve(id);
    await failedOld(s, id);
  }
  // מנהל הספרייה העביר את הספר (ושילב את התיקון של moved בדרך)
  s.gh.pushExternal('main', { [PATH]: null, [NEW_PATH]: fileOf(withFixes([2])) }, 'שינוי שם ספר');
  const dir = mkdtempSync(path.join(tmpdir(), 'mig-path-map-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const mapFile = path.join(dir, 'path-map.json');
  writeFileSync(mapFile, JSON.stringify({ [PATH]: NEW_PATH }));
  const rowsFile = path.join(dir, 'rows.jsonl');

  const without = await cli(s, []);
  assert.deepEqual([without.summary.details, without.summary.renamed], [{ 'changed:target_missing': 2 }, 0]);
  const dry = await cli(s, ['--path-map', mapFile, '--out', rowsFile]);
  assert.equal(dry.code, EXIT.OK, dry.err);
  assert.equal(dry.summary.renamed, 2);
  assert.deepEqual(dry.summary.details, { 'absorbed:applied': 1, 'pending:original_in_place': 1 });
  const rows = readFileSync(rowsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((x) => [x.id, x.path, x.renamedFrom]).sort(), [[moved, NEW_PATH, PATH], [stays, NEW_PATH, PATH]].sort());

  const applied = await cli(s, ['--apply', '--path-map', mapFile]);
  assert.deepEqual(applied.summary.written, { close_absorbed: 1, handoff_not_absorbed: 1 });
  const r = await s.load(moved);
  assert.deepEqual([r.state, r.publish.absorptionCheck.path, r.publish.absorptionCheck.blobSha], ['closed_published', NEW_PATH, s.gh.fileSha('main', NEW_PATH)]);
  const ev = await CorrectionEvent.findOne({ report: moved, type: 'pr_absorbed' }).lean();
  assert.deepEqual([ev.data.path, ev.data.renamedFrom], [NEW_PATH, PATH]);
  assert.deepEqual([(await s.load(stays)).state, (await s.load(stays)).manual.handoffReason], ['open', 'pr_closed_not_absorbed']);
});

test('ספר שהועבר: המפה אינה חלה כשהנתיב הישן עדיין קיים ב-main', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const id = await s.ingest('copy', 2);
  await s.approve(id);
  await failedOld(s, id);
  // עותק בנתיב אחר שבו התיקון, והמקור עדיין בנתיב הישן
  s.gh.pushExternal('main', { [NEW_PATH]: fileOf(withFixes([2])) }, 'עותק');
  const dir = mkdtempSync(path.join(tmpdir(), 'mig-path-map-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'm.json'), JSON.stringify({ [PATH]: NEW_PATH }));
  const run = await cli(s, ['--apply', '--path-map', path.join(dir, 'm.json')]);
  assert.equal(run.summary.renamed, 0);
  assert.deepEqual(run.summary.details, { 'pending:original_in_place': 1 });
  assert.equal((await s.load(id)).state, 'open');
});

// ---------------------------------------------------------------- שבת/יו"ט, --exclude

test('שבת/יו"ט: סירוב לפני כל גישה למסד — dry-run, --apply ו---revert; שער שנכשל — סגור; חלון שמתחיל באמצע עוצר לפני הכתיבה הבאה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const a = await s.ingest('rest-a', 2);
  const b = await s.ingest('rest-b', 4);
  for (const id of [a, b]) {
    await s.approve(id);
    await failedOld(s, id);
  }
  s.gh.pushExternal('main', { [PATH]: fileOf(withFixes([2, 4])) }, 'batch');
  const before1 = await snapAll();
  let loads = 0;
  for (const args of [[], ['--apply'], ['--revert'], ['--revert', '--apply', '--all-runs'], ['--apply', '--locate-budget', 'large']]) {
    const run = await cli(s, args, { closed: () => true, loadConfig: async () => { loads += 1; return CONFIG; } });
    assert.equal(run.code, EXIT.REFUSED, JSON.stringify(args));
    assert.match(run.err, /שבת\/יום טוב/);
    assert.deepEqual([run.connects, run.summary], [0, null], 'אין חיבור למסד');
  }
  assert.equal((await cli(s, ['--apply'], { closed: () => { throw new Error('boom'); } })).code, EXIT.REFUSED);
  assert.equal(loads, 0);
  assert.equal(await snapAll(), before1);

  // פתוח בבדיקה הראשונה ובכתיבה הראשונה, נסגר לפני השנייה
  let checks = 0;
  const run = await cli(s, ['--apply'], { closed: () => ++checks > 2 });
  assert.equal(run.code, EXIT.REFUSED);
  assert.equal(run.summary.stoppedForRest, true);
  assert.deepEqual(run.summary.written, { close_absorbed: 1 });
  assert.match(run.err, /ההרצה נעצרה/);
  const states = [(await s.load(a)).state, (await s.load(b)).state].sort();
  assert.deepEqual(states, ['closed_published', 'open'], 'רק כתיבה אחת');
  // ביטול באמצע: אותו שער
  checks = 0;
  const undo = await cli(s, ['--revert', '--apply', '--all-runs'], { closed: () => ++checks > 1 });
  assert.deepEqual([undo.code, undo.summary.stoppedForRest, undo.summary.reverted], [EXIT.REFUSED, true, 0]);
});

test('--exclude: הדיווח אינו נבדק ואינו נכתב; השאר כרגיל', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const a = await s.ingest('ex-a', 2);
  const b = await s.ingest('ex-b', 4);
  for (const id of [a, b]) {
    await s.approve(id);
    await failedOld(s, id);
  }
  s.gh.pushExternal('main', { [PATH]: fileOf(withFixes([2, 4])) }, 'batch');
  const snapB = JSON.stringify(await s.load(b));
  const run = await cli(s, ['--apply', '--exclude', b]);
  assert.equal(run.code, EXIT.OK, run.err);
  assert.deepEqual([run.summary.candidates, run.summary.skippedExcluded, run.summary.written], [2, 1, { close_absorbed: 1 }]);
  assert.equal((await s.load(a)).state, 'closed_published');
  assert.equal(JSON.stringify(await s.load(b)), snapB);
});

// ---------------------------------------------------------------- ביטול של הרצה אחת

test('--revert --run: מחזיר רק את ההרצה הזו — למצב שאחרי ההרצה הקודמת (סיבה, תוצאת בדיקה והערת סגירה); ואז גם את הקודמת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const id = await s.ingest('runs', 2);
  await s.approve(id);
  await failedOld(s, id);
  const r0 = await s.load(id);
  assert.equal(r0.publish.prCloseComment ?? null, null);

  // הרצה 1: התיקון עוד לא ב-main → נשאר בתור, הסיבה מתעדכנת והערת הסגירה נשמרת
  const run1 = await cli(s, ['--apply'], { now: at(40 * DAY) });
  assert.deepEqual(run1.summary.written, { handoff_not_absorbed: 1 });
  const r1 = await s.load(id);
  assert.deepEqual([r1.manual.handoffReason, r1.publish.prCloseComment.body, r1.publish.absorptionCheck.outcome], ['pr_closed_not_absorbed', 'נקלט בקומיט abcdef123', 'pending']);
  // הרצה 2: התיקון הגיע → נסגר
  s.gh.pushExternal('main', { [PATH]: fileOf(withFixes([2])) }, 'batch');
  const run2 = await cli(s, ['--apply', '--locate-budget', 'large'], { now: at(41 * DAY) });
  assert.deepEqual(run2.summary.written, { close_absorbed: 1 });
  assert.notEqual(run2.summary.runId, run1.summary.runId);
  assert.match(run2.out, new RegExp(`--revert --run ${run2.summary.runId}`));

  const dry = await cli(s, ['--revert', '--run', run2.summary.runId]);
  assert.deepEqual([dry.summary.events, dry.summary.revertible, dry.summary.reverted], [1, 1, 0]);
  assert.equal((await s.load(id)).state, 'closed_published', 'dry-run אינו כותב');
  const undo2 = await cli(s, ['--revert', '--run', run2.summary.runId, '--apply']);
  assert.equal(undo2.summary.reverted, 1);
  const x = await s.load(id);
  assert.deepEqual(
    [x.state, x.status, x.publish.status, x.publish.absorbed, x.manual.status, x.manual.handoffReason, x.closeReason, x.closedAt],
    ['open', 'pending', 'failed', undefined, 'queued', 'pr_closed_not_absorbed', null, null],
  );
  assert.deepEqual(x.publish.absorptionCheck, r1.publish.absorptionCheck, 'תוצאת הבדיקה של הרצה 1');
  assert.deepEqual(x.publish.prCloseComment, r1.publish.prCloseComment, 'הערת הסגירה (מהרצה 1) נשארת');
  assert.equal(x.workflowGeneration, r1.workflowGeneration + 2);
  assert.equal((await cli(s, ['--revert', '--run', run2.summary.runId, '--apply'])).summary.reverted, 0, 'ביטול חוזר אינו כותב');

  // ביטול הרצה 1: הדיווח השתנה מאז (generation) — לא נוגעים; ההרצה הכללית הישנה עדיין זמינה
  assert.equal((await cli(s, ['--revert', '--run', run1.summary.runId, '--apply'])).summary.skippedChanged, 1);
  const ev = await CorrectionEvent.findOne({ report: id, type: 'migration_reverted' }).lean();
  assert.deepEqual([ev.actorKind, ev.data.migrationRun], ['system', run2.summary.runId]);
});

test('--revert --run: דיווח שהוחזר להמתנה ונסגר אחר כך במעקב ה-PR — לא נוגעים בו', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const s = await createClosedPrScenario();
  const id = await s.ingest('run-changed', 2);
  await s.approve(id);
  await failedOld(s, id);
  s.gh.pushExternal('main', { [PATH]: fileOf(withFixes([2])) }, 'batch');
  const run = await cli(s, ['--apply']);
  assert.deepEqual(run.summary.written, { close_absorbed: 1 });
  // אחרי ההרצה מישהו פתח מחדש (generation עלה)
  await ErrorReport.updateOne({ _id: id }, { $inc: { workflowGeneration: 1 } });
  const undo = await cli(s, ['--revert', '--run', run.summary.runId, '--apply']);
  assert.deepEqual([undo.summary.revertible, undo.summary.skippedChanged, undo.summary.reverted], [0, 1, 0]);
  assert.equal((await s.load(id)).state, 'closed_published');
});
