/**
 * רגרסיות בקוד הדיווחים אחרי העברת issue (Transfer): שיוך לכפילות לפי המוצר המקורי, ופרסום דיווח חדש
 * כשה-issue עם אותה חתימה הועבר לריפו שאינו של מוצר. MongoDB אמיתי ו-GitHub מדומה, כמו transfer.int.test.mjs.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import AppReport from '../../models/AppReport.js';
import { startMongo } from '../corrections/testing/mongo.js';
import { FakeGitHubRepos } from './testing/fake-github.js';
import { handleAppReportPost } from './handler.js';
import { publishReport, runAppReportsSync } from './service.js';
import { getAppReportsConfig } from './config.js';
import { handleGithubWebhook } from './webhook.js';
import { applyTriageDecision } from './triage-decision.js';

const OTZ_REPO = 'Otzaria/otzaria';
const UPD_REPO = 'Otzaria/Otzaria_Offline_update';
const OTHER_REPO = 'Otzaria/some-other-repo';
const hookSecret = 'hook-secret';
const baseConfig = {
  ...getAppReportsConfig({ DICTA_LIBRARY_GITHUB_TOKEN: 'test-token', NEXTAUTH_SECRET: 'unsub-secret', NEXTAUTH_URL: 'https://otzaria.org' }),
  webhookSecret: hookSecret,
};

let db;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });

let hub;
let mails;
beforeEach(async () => {
  if (db.skip) return;
  await db.reset();
  hub = new FakeGitHubRepos([OTZ_REPO, UPD_REPO, OTHER_REPO]);
  mails = [];
});

const saveFile = async () => ({ gridfsId: new mongoose.Types.ObjectId() });
const sendClosedMail = async (m) => { mails.push(m); return { sent: true }; };

let seq = 0;
const newId = () => `00000000-0000-4000-a000-${String(++seq).padStart(12, '0')}`;
const crash = (over = {}) => ({
  schema: 1, reportId: newId(), type: 'crash', trigger: 'auto_crash', title: 'התוכנה קרסה', description: `תיאור ${seq}`,
  reporterEmail: 'reporter@example.com', appVersion: '0.9.98', platform: 'windows', osVersion: '10.0.26200', arch: 'x64',
  createdAt: '2026-09-17T10:00:00.000Z', signature: { exceptionType: 'StateError', frames: ['package:otzaria/a.dart:10'] },
  attachments: { diagnostics: { settings: { theme: 'dark' } }, errorLog: 'Exception: boom\n#0 main' },
  ...over,
});

async function post(body, config = baseConfig) {
  const serialized = JSON.stringify(body);
  const req = new Request('http://localhost/api/app-reports', {
    method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', 'content-length': String(Buffer.byteLength(serialized)) }, body: serialized,
  });
  const res = await handleAppReportPost(req, {
    saveFile, deleteFile: async () => {}, config, fetchImpl: hub.fetch, connectDB: async () => {}, rateLimit: () => true,
  });
  return (await res.json());
}

const sync = (over = {}) => runAppReportsSync({ config: baseConfig, fetchImpl: hub.fetch, sendClosedMail, ...over });
const find = (reportId) => AppReport.findOne({ reportId }).lean();

async function hook(payload) {
  const body = JSON.stringify(payload);
  const signature = `sha256=${crypto.createHmac('sha256', hookSecret).update(body).digest('hex')}`;
  const req = new Request('http://localhost/api/app-reports/github-webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-github-event': 'issues', 'x-hub-signature-256': signature, 'x-github-delivery': crypto.randomUUID() },
    body,
  });
  return (await handleGithubWebhook(req, { config: baseConfig, fetchImpl: hub.fetch, sendClosedMail, connectDB: async () => {} })).status;
}

function transferredEvent(fromRepo, oldNumber, moved) {
  const toRepo = moved.repository_url.replace('https://api.github.com/repos/', '');
  return {
    action: 'transferred',
    issue: { number: oldNumber, state: 'open', html_url: `https://github.com/${fromRepo}/issues/${oldNumber}` },
    repository: { full_name: fromRepo },
    changes: {
      new_issue: { number: moved.number, html_url: moved.html_url, node_id: moved.node_id, repository_url: moved.repository_url },
      new_repository: { full_name: toRepo },
    },
  };
}

test('החלטת "לא לפתוח" עם כפילות: הקישור והמייל נקבעים לפי המוצר המקורי של הדיווח, לא לפי מוצר שהשתנה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const dup = await post(crash({ reporterEmail: 'same@example.com' }));
  assert.equal(dup.issueNumber, 100);
  await AppReport.updateOne({ reportId: dup.reportId }, { $set: { notifiedClosedAt: new Date() } });

  // דיווח שממתין לבדיקה, שמוצרו הנוכחי (offline-update) שונה ממוצרו המקורי (otzaria, לפי היסטוריית המיקומים)
  const config = { ...baseConfig, triageSecret: 'triage-secret', triageDispatchToken: null };
  const pending = await post(crash({ reporterEmail: 'same@example.com' }), config);
  assert.equal(pending.issuePending, true);
  await AppReport.updateOne({ reportId: pending.reportId }, { $set: {
    product: 'offline-update',
    locationHistory: [{ product: 'otzaria', repo: OTZ_REPO, issueNumber: 55, movedAt: new Date('2026-09-18T10:00:00Z'), source: 'webhook' }],
  } });

  const result = await applyTriageDecision(pending.reportId, {
    action: 'hold', verdict: 'duplicate', confidence: 'high', summary: 'אותה קריסה.', linkIssue: 100,
  }, { config, fetchImpl: hub.fetch, sendClosedMail });
  assert.equal(result.status, 200);

  const doc = await find(pending.reportId);
  assert.equal(doc.product, 'otzaria');
  assert.equal(doc.issueNumber, 100);
  assert.equal(doc.issueUrl, `https://github.com/${OTZ_REPO}/issues/100`);
  // גם הריפו שנשמר לקישור (בבדיקה חוזרת) הוא ריפו המוצר המקורי, לא ריפו ה-issue שאחריו המוצר עוקב
  assert.equal(doc.triage.linkedIssueRepo, OTZ_REPO);
  // המדווח כבר קיבל מייל סגירה על issue 100 מדיווח אחר שלו: לא נשלח שוב
  assert.notEqual(doc.notifiedClosedAt, null);
});

const closedEvent = (repo, number) => ({
  action: 'closed', issue: { number, state: 'closed', state_reason: 'completed' }, repository: { full_name: repo },
});

/** דיווח ראשון עם חתימה, ה-issue שלו מועבר לריפו שאינו של מוצר (מספר חדש 500), ומחזיר את הדיווח והמעבר */
async function reportInTransferredIssue() {
  hub.repo(OTHER_REPO).nextNumber = 500;
  const a = await post(crash({ reporterEmail: 'first@example.com' }));
  assert.equal(a.issueNumber, 100);
  const moved = hub.transfer(OTZ_REPO, 100, OTHER_REPO);
  assert.equal(await hook(transferredEvent(OTZ_REPO, 100, moved)), 202);
  assert.equal((await find(a.reportId)).issueRepo, OTHER_REPO);
  return a;
}

const reportMarkerOf = (reportId) => `<!-- app-report: ${reportId} -->`;
const withFlag = { ...baseConfig, attachToTransferredIssues: true };

test('ברירת המחדל (דגל כבוי): אחרי העברה לריפו אחר, דיווח חדש עם אותה חתימה פותח issue אחד באוצריא, וההמשכים מצטרפים אליו', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await reportInTransferredIssue();
  const b = await post(crash({ reporterEmail: 'second@example.com' }));
  const c = await post(crash({ reporterEmail: 'third@example.com' }));
  // לא issue לכל דיווח: רק הראשון אחרי ההעברה פותח, והבא אחריו מצטרף אליו
  assert.equal(hub.repo(OTZ_REPO).issues.size, 1);
  assert.equal(c.issueNumber, b.issueNumber);
  assert.equal((await find(c.reportId)).mergedIntoExisting, true);
  assert.equal((await find(b.reportId)).issueRepo, null);
  assert.equal(hub.repo(OTHER_REPO).comments.length, 0);
});

test('דגל attachToTransferredIssues: דיווח חדש עם אותה חתימה מצטרף ל-issue הפתוח שהועבר, בלי issue חדש באוצריא', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await reportInTransferredIssue();
  const b = await post(crash({ reporterEmail: 'second@example.com' }), withFlag);
  assert.equal(b.issueNumber, 500);
  assert.equal(hub.repo(OTZ_REPO).issues.size, 0);
  assert.equal(hub.repo(OTHER_REPO).comments.filter((c) => c.body.includes(reportMarkerOf(b.reportId))).length, 1);

  const doc = await find(b.reportId);
  assert.equal(doc.issueRepo, OTHER_REPO);
  assert.equal(doc.issueNumber, 500);
  assert.equal(doc.issueUrl, `https://github.com/${OTHER_REPO}/issues/500`);
  assert.equal(doc.product, 'otzaria');
  assert.equal(doc.mergedIntoExisting, true);
  assert.equal(doc.issuePending, false);

  // הסגירה בריפו האחר מגיעה לשני הדיווחים, וכל מדווח מקבל מייל אחד
  hub.repo(OTHER_REPO).setState(500, 'closed', 'completed');
  assert.equal(await hook(closedEvent(OTHER_REPO, 500)), 202);
  await sync();
  assert.deepEqual(mails.map((m) => m.to).sort(), ['first@example.com', 'second@example.com']);
  assert.equal((await find(a.reportId)).issueState, 'closed');
  assert.equal((await find(b.reportId)).issueState, 'closed');
});

test('דגל attachToTransferredIssues: issue שהועבר וכבר סגור אינו מקבל צירוף, ונפתח issue חדש', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await reportInTransferredIssue();
  hub.repo(OTHER_REPO).setState(500, 'closed', 'completed');
  assert.equal(await hook(closedEvent(OTHER_REPO, 500)), 202);
  const b = await post(crash({ reporterEmail: 'second@example.com' }), withFlag);
  const doc = await find(b.reportId);
  assert.equal(doc.issueRepo, null);
  assert.equal(doc.mergedIntoExisting, false);
  assert.equal(hub.repo(OTZ_REPO).issues.size, 1);
  assert.equal(hub.repo(OTHER_REPO).comments.length, 0);
});

test('דגל attachToTransferredIssues: issue שהועבר ואינו נגיש (404) אינו תוקע את הדיווח, ונפתח issue חדש באוצריא', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await reportInTransferredIssue();
  hub.repo(OTHER_REPO).issues.delete(500);
  const b = await post(crash({ reporterEmail: 'second@example.com' }), withFlag);
  const doc = await find(b.reportId);
  assert.equal(doc.issuePending, false);
  assert.equal(doc.issueRepo, null);
  assert.equal(hub.repo(OTZ_REPO).issues.size, 1);
});

test('הדגל APP_REPORTS_ATTACH_TO_TRANSFERRED כבוי כברירת מחדל ונדלק רק ב-1 או true', () => {
  assert.equal(getAppReportsConfig({}).attachToTransferredIssues, false);
  assert.equal(getAppReportsConfig({ APP_REPORTS_ATTACH_TO_TRANSFERRED: '0' }).attachToTransferredIssues, false);
  assert.equal(getAppReportsConfig({ APP_REPORTS_ATTACH_TO_TRANSFERRED: 'yes' }).attachToTransferredIssues, false);
  assert.equal(getAppReportsConfig({ APP_REPORTS_ATTACH_TO_TRANSFERRED: '1' }).attachToTransferredIssues, true);
  assert.equal(getAppReportsConfig({ APP_REPORTS_ATTACH_TO_TRANSFERRED: ' TRUE ' }).attachToTransferredIssues, true);
});

for (const status of [403, 404]) {
  test(`failed transferred write (${status}) still waits for the competing publisher before creating an issue`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const first = await reportInTransferredIssue();
    const original = await find(first.reportId);
    const pending = async (lease) => {
      const reportId = newId();
      const { _id, ...fields } = original;
      await AppReport.create({ ...fields, reportId, issueNumber: null, issueRepo: null, issueNodeId: null,
        issueUrl: null, issuePending: true, issueLeaseUntil: lease });
      return reportId;
    };
    const racingId = await pending(new Date(Date.now() + 60_000));
    const waitingId = await pending(null);
    const deps = { config: withFlag, fetchImpl: hub.fetch, githubForRepo: () => ({
      getIssue: async () => ({ state: 'open', number: 500 }),
      createComment: async () => { throw Object.assign(new Error('unreachable'), { status }); },
    }) };
    await publishReport(waitingId, deps);
    assert.equal(hub.repo(OTZ_REPO).issues.size, 0);
    const waiting = await find(waitingId);
    assert.equal(waiting.issuePending, true);
    assert.equal(waiting.issueLeaseUntil, null);
    // Once the competing lease is gone, the normal fallback can create the issue.
    await AppReport.deleteOne({ reportId: racingId });
    await publishReport(waitingId, deps);
    assert.equal(hub.repo(OTZ_REPO).issues.size, 1);
    assert.equal((await find(waitingId)).issuePending, false);
  });
}
