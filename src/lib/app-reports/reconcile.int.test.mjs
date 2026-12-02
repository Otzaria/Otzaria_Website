/**
 * reconcileIssueLocations: תיקון מיקומים של issues שהועברו בלי webhook. dry-run כברירת מחדל.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import AppReport from '../../models/AppReport.js';
import { startMongo } from '../corrections/testing/mongo.js';
import { FakeGitHubRepos } from './testing/fake-github.js';
import { handleAppReportPost } from './handler.js';
import { getAppReportsConfig } from './config.js';
import { reconcileIssueLocations, relocateIssue } from './transfer.js';

const OTZ_REPO = 'Otzaria/otzaria';
const UPD_REPO = 'Otzaria/Otzaria_Offline_update';
const OTHER_REPO = 'Otzaria/some-other-repo';
const config = getAppReportsConfig({ DICTA_LIBRARY_GITHUB_TOKEN: 'test-token', NEXTAUTH_SECRET: 'unsub-secret', NEXTAUTH_URL: 'https://otzaria.org' });

let db;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });

let hub;
beforeEach(async () => {
  if (db.skip) return;
  await db.reset();
  hub = new FakeGitHubRepos([OTZ_REPO, UPD_REPO, OTHER_REPO]);
});

let seq = 0;
const newId = () => `00000000-0000-4000-a000-${String(++seq).padStart(12, '0')}`;
async function post(over = {}) {
  const body = JSON.stringify({
    schema: 1, reportId: newId(), type: 'bug', trigger: 'manual', title: `דיווח ${seq}`, description: `תיאור ${seq}`,
    reporterEmail: 'reporter@example.com', appVersion: '0.9.98', platform: 'windows', osVersion: '10', arch: 'x64',
    createdAt: '2026-09-17T10:00:00.000Z', attachments: { diagnostics: {}, errorLog: 'boom' }, ...over,
  });
  const req = new Request('http://localhost/api/app-reports', {
    method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) }, body,
  });
  const res = await handleAppReportPost(req, {
    saveFile: async () => ({ gridfsId: new mongoose.Types.ObjectId() }), deleteFile: async () => {},
    config, fetchImpl: hub.fetch, connectDB: async () => {}, rateLimit: () => true,
  });
  return res.json();
}
const find = (reportId) => AppReport.findOne({ reportId }).lean();
const reconcile = (over = {}) => reconcileIssueLocations({ config, fetchImpl: hub.fetch, ...over });

/** שלושה דיווחים: אחד במקומו, אחד שהועבר (בלי webhook), ואחד שה-issue שלו נעלם */
async function scenario() {
  const ok = await post();
  const movedReport = await post();
  const gone = await post();
  const moved = hub.transfer(OTZ_REPO, movedReport.issueNumber, UPD_REPO);
  hub.repo(OTZ_REPO).issues.delete(gone.issueNumber);
  return { ok, movedReport, gone, moved };
}

test('reconcile dry-run (ברירת מחדל): מדווח על מה שהועבר ומה שחסר, בלי לכתוב דבר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { movedReport, gone, moved } = await scenario();
  const before = await AppReport.find().sort({ reportId: 1 }).lean();

  const r = await reconcile();

  assert.equal(r.dryRun, true);
  assert.equal(r.checked, 3);
  assert.equal(r.ok, 1);
  assert.deepEqual(r.moved.map((m) => [m.from.repo, m.from.number, m.to.repo, m.to.number, m.reportIds]),
    [[OTZ_REPO, movedReport.issueNumber, UPD_REPO, moved.number, [movedReport.reportId]]]);
  assert.deepEqual(r.missing.map((m) => [m.repo, m.number, m.status, m.reportIds]), [[OTZ_REPO, gone.issueNumber, 404, [gone.reportId]]]);
  assert.deepEqual(await AppReport.find().sort({ reportId: 1 }).lean(), before);
});

test('reconcile apply: מעביר את שהועבר, מסמן needs-reconcile את שחסר, ולעולם אינו סוגר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { ok, movedReport, gone, moved } = await scenario();

  const r = await reconcile({ apply: true });
  assert.equal(r.dryRun, false);

  const m = await find(movedReport.reportId);
  assert.equal(m.product, 'offline-update');
  assert.equal(m.issueNumber, moved.number);
  assert.equal(m.issueUrl, `https://github.com/${UPD_REPO}/issues/${moved.number}`);
  assert.deepEqual(m.locationHistory.map((h) => [h.repo, h.issueNumber, h.source]), [[OTZ_REPO, movedReport.issueNumber, 'reconcile']]);

  const g = await find(gone.reportId);
  assert.equal(g.issueState, 'open');
  assert.equal(g.issueLocationStatus, 'needs-reconcile');
  assert.equal((await find(ok.reportId)).issueLocationStatus, null);
  assert.equal(await AppReport.countDocuments({ issueState: 'closed' }), 0);

  // ריצה שנייה: הכל במקומו (החסר עדיין חסר), בלי העברה כפולה
  const again = await reconcile({ apply: true });
  assert.deepEqual(again.moved, []);
  assert.equal((await find(movedReport.reportId)).locationHistory.length, 1);

  // ה-issue חזר (למשל הרשאה תוקנה): הסימון מתנקה
  hub.repo(OTZ_REPO).issues.set(gone.issueNumber, { number: gone.issueNumber, state: 'open', html_url: gone.issueUrl });
  await reconcile({ apply: true });
  assert.equal((await find(gone.reportId)).issueLocationStatus, null);
});

test('reconcile: דיווח בריפו שאינו ממופה נבדק מול הריפו שלו', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post();
  const first = hub.transfer(OTZ_REPO, a.issueNumber, OTHER_REPO);
  await relocateIssue({ repo: OTZ_REPO, number: a.issueNumber }, { repo: OTHER_REPO, number: first.number, url: first.html_url }, { source: 'webhook' });
  // הועבר שוב בלי webhook (ה-App אינו מותקן בריפו שאינו ממופה)
  const second = hub.transfer(OTHER_REPO, first.number, OTZ_REPO);

  const dry = await reconcile();
  assert.deepEqual(dry.moved.map((m) => [m.from.repo, m.to.repo, m.to.number]), [[OTHER_REPO, OTZ_REPO, second.number]]);

  await reconcile({ apply: true });
  const doc = await find(a.reportId);
  assert.equal(doc.issueRepo, null);
  assert.equal(doc.product, 'otzaria');
  assert.equal(doc.issueNumber, second.number);
  assert.equal(doc.locationHistory.length, 2);
});

test('relocateIssue: אותו deliveryId פעמיים — no-op גם אם מיקום המקור שוב מכיל דיווחים', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post();
  const to = { repo: UPD_REPO, number: 7, url: null };
  assert.deepEqual(await relocateIssue({ repo: OTZ_REPO, number: a.issueNumber }, to, { source: 'webhook', deliveryId: 'd-1' }), { moved: 1 });
  const b = await post();
  await AppReport.updateOne({ reportId: b.reportId }, { $set: { issueNumber: a.issueNumber } });
  assert.deepEqual(await relocateIssue({ repo: OTZ_REPO, number: a.issueNumber }, to, { source: 'webhook', deliveryId: 'd-1' }), { moved: 0, duplicate: true });
  assert.equal((await find(b.reportId)).issueNumber, a.issueNumber);
  assert.equal((await find(a.reportId)).issueUrl, `https://github.com/${UPD_REPO}/issues/7`);
});

test('reconcile apply מתקדם מעבר לאצווה של issues תקינים במקום לבדוק אותם לנצח', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await post();
  await post();
  const a = await post();
  const moved = hub.transfer(OTZ_REPO, a.issueNumber, UPD_REPO);
  await AppReport.updateMany({}, { $set: { issueCheckedAt: null } });
  const first = await reconcile({ apply: true, limit: 2 });
  assert.equal(first.ok, 2);
  const second = await reconcile({ apply: true, limit: 2 });
  assert.equal(second.moved.length, 1);
  assert.equal((await find(a.reportId)).issueNumber, moved.number);
  assert.equal((await find(a.reportId)).product, 'offline-update');
});

test('איתור מיקום במאגר חיצוני וזיהוי delivery כפול אינם סורקים את כל הדיווחים', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await AppReport.collection.insertMany(Array.from({ length: 1000 }, (_, i) => ({
    reportId: `indexed-${i}`, issueRepo: OTHER_REPO, issueNumber: i + 1,
    locationHistory: [{ deliveryId: `delivery-${i}` }],
  })));
  for (const filter of [
    { issueRepo: OTHER_REPO, issueNumber: 500 },
    { 'locationHistory.deliveryId': 'delivery-499' },
  ]) {
    const plan = await AppReport.find(filter).explain('executionStats');
    assert.equal(plan.executionStats.nReturned, 1);
    assert.ok(plan.executionStats.totalDocsExamined <= 1, JSON.stringify(plan.executionStats));
  }
});
