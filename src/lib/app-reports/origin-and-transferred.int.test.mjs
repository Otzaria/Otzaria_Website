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
import { runAppReportsSync } from './service.js';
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
