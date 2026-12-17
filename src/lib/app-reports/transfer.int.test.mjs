/**
 * העברת issue של דיווח לריפו אחר (Transfer issue ב-GitHub): webhook, סנכרון ותיקון מיקומים.
 * MongoDB אמיתי ו-GitHub מדומה, כמו service.int.test.mjs.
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
import { createGithubClient } from './github.js';
import { requestRetriage, runTriageFollowUp } from './triage.js';
import { applyTriageDecision } from './triage-decision.js';
import { cleanupClosedReportPayloads, PAYLOAD_RETENTION_MS } from './retention.js';
import { createTestClock } from './testing/test-clock.js';
import { handleIssueStateChange } from './state-change.js';
import { handleIssueFetchError } from './transfer.js';

const OTZ_REPO = 'Otzaria/otzaria';
const UPD_REPO = 'Otzaria/Otzaria_Offline_update';
const OTHER_REPO = 'Otzaria/some-other-repo';
const hookSecret = 'hook-secret';
const config = {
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
const newId = () => `00000000-0000-4000-9000-${String(++seq).padStart(12, '0')}`;
const manual = (over = {}) => ({
  schema: 1, reportId: newId(), type: 'bug', trigger: 'manual', title: 'החיפוש לא עובד', description: `תיאור ${seq}`,
  reporterEmail: 'reporter@example.com', appVersion: '0.9.98', platform: 'windows', osVersion: '10.0.26200', arch: 'x64',
  createdAt: '2026-09-17T10:00:00.000Z',
  attachments: { diagnostics: { settings: { theme: 'dark' } }, errorLog: 'Exception: boom\n#0 main' },
  ...over,
});

async function post(body) {
  const serialized = JSON.stringify(body);
  const req = new Request('http://localhost/api/app-reports', {
    method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', 'content-length': String(Buffer.byteLength(serialized)) }, body: serialized,
  });
  const res = await handleAppReportPost(req, {
    saveFile, deleteFile: async () => {}, config, fetchImpl: hub.fetch, connectDB: async () => {}, rateLimit: () => true,
  });
  return (await res.json());
}

const sync = (over = {}) => runAppReportsSync({ config, fetchImpl: hub.fetch, sendClosedMail, ...over });
const find = (reportId) => AppReport.findOne({ reportId }).lean();

async function hook(payload, { delivery = crypto.randomUUID() } = {}) {
  const body = JSON.stringify(payload);
  const signature = `sha256=${crypto.createHmac('sha256', hookSecret).update(body).digest('hex')}`;
  const req = new Request('http://localhost/api/app-reports/github-webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-github-event': 'issues', 'x-hub-signature-256': signature, 'x-github-delivery': delivery },
    body,
  });
  const res = await handleGithubWebhook(req, { config, fetchImpl: hub.fetch, sendClosedMail, connectDB: async () => {} });
  return res.status;
}

/** ה-payload ש-GitHub שולח לריפו המקור אחרי Transfer issue. */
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

const closedEvent = (repo, number) => ({
  action: 'closed', issue: { number, state: 'closed', state_reason: 'completed' }, repository: { full_name: repo },
});

/** דיווח עם היסטוריית פנייה, כדי לוודא שההעברה לא נוגעת בה */
async function reportWithHistory(over) {
  const r = await post(manual(over));
  await AppReport.updateOne({ reportId: r.reportId }, {
    $push: { contactLog: { direction: 'out', byName: 'צוות', subject: 'שאלה', message: 'אפשר פרטים?', sentAt: new Date('2026-09-18T10:00:00Z') } },
  });
  return r;
}

// ---------------------------------------------------------------- webhook: transferred

test('webhook transferred: הדיווח עובר למיקום החדש, המזהה והנתונים נשמרים, והמיקום הישן בהיסטוריה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await reportWithHistory();
  assert.equal(a.issueNumber, 100);
  const before = await find(a.reportId);
  const moved = hub.transfer(OTZ_REPO, 100, UPD_REPO);

  assert.equal(await hook(transferredEvent(OTZ_REPO, 100, moved), { delivery: 'delivery-1' }), 202);

  const doc = await find(a.reportId);
  assert.equal(String(doc._id), String(before._id));
  assert.equal(doc.reportId, a.reportId);
  assert.equal(doc.product, 'offline-update');
  assert.equal(doc.issueNumber, moved.number);
  assert.equal(doc.issueUrl, `https://github.com/${UPD_REPO}/issues/${moved.number}`);
  assert.equal(doc.issueNodeId, moved.node_id);
  assert.equal(doc.issueRepo ?? null, null);
  assert.equal(doc.issueState, 'open');
  assert.equal(doc.locationHistory.length, 1);
  assert.deepEqual(
    { repo: doc.locationHistory[0].repo, issueNumber: doc.locationHistory[0].issueNumber, issueUrl: doc.locationHistory[0].issueUrl, product: doc.locationHistory[0].product, deliveryId: doc.locationHistory[0].deliveryId, source: doc.locationHistory[0].source },
    { repo: OTZ_REPO, issueNumber: 100, issueUrl: `https://github.com/${OTZ_REPO}/issues/100`, product: 'otzaria', deliveryId: 'delivery-1', source: 'webhook' },
  );
  assert.ok(doc.locationHistory[0].movedAt instanceof Date);
  // שום דבר מהדיווח עצמו לא נמחק או נוצר מחדש
  assert.deepEqual(doc.fileIds, before.fileIds);
  assert.equal(doc.reporterEmail, before.reporterEmail);
  assert.deepEqual(doc.contactLog, before.contactLog);
  assert.equal(doc.contentHash, before.contentHash);
  assert.equal(await AppReport.countDocuments(), 1);
  assert.equal(mails.length, 0);
});

// ---------------------------------------------------------------- סנכרון (cron)

test('סנכרון אחרי העברה בלי webhook: אין מייל סגירה שגוי לדיווח אחר שמספרו כמספר החדש', async (t) => {
  if (db.skip) return t.skip(db.skip);
  // אוצריא #100 מועבר לעדכונים #101 (שם הוא סגור). באוצריא יש issue אחר ופתוח, #101, של מדווח אחר.
  // fetch עוקב אחרי ה-301, ולפני התיקון ה-cron סגר את אוצריא #101 ושלח מייל סגירה למדווח הלא נכון.
  const a = await post(manual({ reporterEmail: 'moved@example.com' }));
  const b = await post(manual({ reporterEmail: 'bystander@example.com', title: 'בעיה אחרת לגמרי' }));
  assert.equal(b.issueNumber, 101);
  hub.repo(UPD_REPO).nextNumber = 101;
  const moved = hub.transfer(OTZ_REPO, 100, UPD_REPO);
  assert.equal(moved.number, 101);
  hub.repo(UPD_REPO).setState(101, 'closed', 'completed');

  await sync();

  assert.equal((await find(b.reportId)).issueState, 'open');
  assert.ok(!mails.some((m) => m.to === 'bystander@example.com'));
  const doc = await find(a.reportId);
  assert.equal(doc.product, 'offline-update');
  assert.equal(doc.issueNumber, 101);
  assert.equal(doc.locationHistory.at(-1).source, 'sync');
  // ה-issue באמת סגור במיקומו הנוכחי: המייל (אם נשלח) הוא למדווח הנכון ועם הכתובת החדשה
  assert.deepEqual(mails.map((m) => [m.to, m.issueUrl]), [['moved@example.com', `https://github.com/${UPD_REPO}/issues/101`]]);
});

test('סנכרון: 404 מ-GitHub אינו נחשב סגירה — needs-reconcile, בלי מייל ובלי שינוי מצב', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  hub.repo(OTZ_REPO).issues.delete(100);

  await sync();

  const doc = await find(a.reportId);
  assert.equal(doc.issueState, 'open');
  assert.equal(doc.issueLocationStatus, 'needs-reconcile');
  assert.equal(mails.length, 0);
});

test('סנכרון: 301 גלוי (fetch שלא עוקב אחרי הפניות) → העברה, לא סגירה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const moved = hub.transfer(OTZ_REPO, 100, UPD_REPO);
  hub.followRedirects = false;

  await sync();

  const doc = await find(a.reportId);
  assert.equal(doc.product, 'offline-update');
  assert.equal(doc.issueNumber, moved.number);
  assert.equal(doc.issueState, 'open');
  assert.equal(mails.length, 0);
});

test('סנכרון: 404 על issue שכבר נסגר אינו מוחק את סיבת הסגירה ואינו שולח מייל נוסף', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  hub.repo(OTZ_REPO).setState(100, 'closed', 'completed');
  await sync();
  assert.equal(mails.length, 1);
  hub.repo(OTZ_REPO).issues.delete(100);
  await sync();
  const doc = await find(a.reportId);
  assert.equal(doc.issueStateReason, 'completed');
  assert.equal(doc.issueLocationStatus, 'needs-reconcile');
  assert.equal(mails.length, 1);
});

// ---------------------------------------------------------------- אידמפוטנטיות וסדר אירועים

test('webhook transferred: משלוח חוזר (אותו delivery או אותו מיקום חדש) אינו משנה דבר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const moved = hub.transfer(OTZ_REPO, 100, UPD_REPO);
  const event = transferredEvent(OTZ_REPO, 100, moved);
  assert.equal(await hook(event, { delivery: 'same-delivery' }), 202);
  const first = await find(a.reportId);

  assert.equal(await hook(event, { delivery: 'same-delivery' }), 202);
  assert.equal(await hook(event, { delivery: 'redelivery-new-id' }), 202);

  const doc = await find(a.reportId);
  assert.equal(doc.locationHistory.length, 1);
  assert.deepEqual(doc.locationHistory, first.locationHistory);
  assert.equal(doc.issueNumber, moved.number);
  assert.equal(doc.updatedAt.getTime(), first.updatedAt.getTime());
  assert.equal(mails.length, 0);
});

test('webhook: closed מהמיקום הישן שמגיע אחרי ההעברה אינו סוגר ואינו שולח מייל; closed במיקום הנוכחי כן', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const moved = hub.transfer(OTZ_REPO, 100, UPD_REPO);
  assert.equal(await hook(transferredEvent(OTZ_REPO, 100, moved)), 202);
  // ה-issue נסגר במיקום החדש, אבל האירוע שמגיע באיחור הוא של הכתובת הישנה
  hub.repo(UPD_REPO).setState(moved.number, 'closed', 'completed');
  const calls = hub.calls.length;

  assert.equal(await hook(closedEvent(OTZ_REPO, 100)), 202);
  assert.equal(hub.calls.length, calls);
  assert.equal((await find(a.reportId)).issueState, 'open');
  assert.equal(mails.length, 0);

  assert.equal(await hook(closedEvent(UPD_REPO, moved.number)), 202);
  assert.deepEqual(mails.map((m) => [m.to, m.issueNumber, m.issueUrl, m.reasonKind]), [
    ['reporter@example.com', moved.number, `https://github.com/${UPD_REPO}/issues/${moved.number}`, 'completed'],
  ]);
  assert.equal((await find(a.reportId)).issueState, 'closed');
});

test('closed שמגיע לפני ה-transferred: ה-webhook מזהה את ההעברה בקריאה מ-GitHub, ו-transferred המאוחר הוא no-op', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const moved = hub.transfer(OTZ_REPO, 100, UPD_REPO);
  hub.repo(UPD_REPO).setState(moved.number, 'closed', 'completed');

  assert.equal(await hook(closedEvent(OTZ_REPO, 100)), 202);
  let doc = await find(a.reportId);
  // הועבר, אבל לא נסגר ולא נשלח מייל על סמך הכתובת הישנה
  assert.equal(doc.issueNumber, moved.number);
  assert.equal(doc.product, 'offline-update');
  assert.equal(doc.issueState, 'open');
  assert.equal(mails.length, 0);

  assert.equal(await hook(transferredEvent(OTZ_REPO, 100, moved)), 202);
  doc = await find(a.reportId);
  assert.equal(doc.locationHistory.length, 1);
});

// ---------------------------------------------------------------- ריפו שאינו ממופה למוצר

test('העברה לריפו שאינו ממופה: נשמר issueRepo, המוצר לא משתנה, ואין ערבוב עם issue באותו מספר בריפו המוצר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await reportWithHistory({ reporterEmail: 'moved@example.com' });
  // issue אחר באוצריא, #101, שמספרו יהיה גם המספר החדש בריפו שאינו ממופה
  const b = await post(manual({ reporterEmail: 'other@example.com', title: 'משהו אחר' }));
  assert.equal(b.issueNumber, 101);
  hub.repo(OTHER_REPO).nextNumber = 101;
  const moved = hub.transfer(OTZ_REPO, 100, OTHER_REPO);
  assert.equal(moved.number, 101);
  assert.equal(await hook(transferredEvent(OTZ_REPO, 100, moved)), 202);

  let doc = await find(a.reportId);
  assert.equal(doc.product, 'otzaria');
  assert.equal(doc.issueRepo, OTHER_REPO);
  assert.equal(doc.issueNumber, 101);
  assert.equal(doc.issueUrl, `https://github.com/${OTHER_REPO}/issues/101`);
  assert.equal(doc.contactLog.length, 1);

  // הסגירה בריפו שאינו ממופה סוגרת ומודיעה למדווח שהועבר (כמו לפני ההעברה), ואינה נוגעת באוצריא #101
  hub.repo(OTHER_REPO).setState(101, 'closed', 'completed');
  assert.equal(await hook(closedEvent(OTHER_REPO, 101)), 202);
  await sync();
  assert.deepEqual(mails.map((m) => m.to), ['moved@example.com']);
  assert.equal((await find(b.reportId)).issueState, 'open');
  assert.equal((await find(a.reportId)).issueState, 'closed');

  // סגירת אוצריא #101 שולחת מייל רק למדווח שלו, לא לדיווח שהועבר (שכבר קיבל את שלו)
  hub.repo(OTZ_REPO).setState(101, 'closed', 'completed');
  await sync();
  assert.deepEqual(mails.map((m) => m.to), ['moved@example.com', 'other@example.com']);
  doc = await find(a.reportId);
  assert.equal(doc.issueState, 'closed');
  assert.equal(doc.issueRepo, OTHER_REPO);
});

test('העברה חזרה מריפו שאינו ממופה לריפו של מוצר: issueRepo מתאפס וההיסטוריה מתארכת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const first = hub.transfer(OTZ_REPO, 100, OTHER_REPO);
  assert.equal(await hook(transferredEvent(OTZ_REPO, 100, first)), 202);
  const back = hub.transfer(OTHER_REPO, first.number, UPD_REPO);
  assert.equal(await hook(transferredEvent(OTHER_REPO, first.number, back)), 202);

  const doc = await find(a.reportId);
  assert.equal(doc.issueRepo, null);
  assert.equal(doc.product, 'offline-update');
  assert.equal(doc.issueNumber, back.number);
  assert.deepEqual(doc.locationHistory.map((h) => [h.repo, h.issueNumber]), [[OTZ_REPO, 100], [OTHER_REPO, first.number]]);
});

test('webhook transferred עם payload חסר או שגוי → 204 ושום דבר לא משתנה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const base = { action: 'transferred', issue: { number: 100 }, repository: { full_name: OTZ_REPO } };
  assert.equal(await hook(base), 204);
  assert.equal(await hook({ ...base, changes: { new_issue: { number: 5 }, new_repository: { full_name: 'not a repo' } } }), 204);
  const doc = await find(a.reportId);
  assert.equal(doc.issueNumber, 100);
  assert.equal(doc.locationHistory, undefined);
});

// ---------------------------------------------------------------- פעולות על issue בריפו שאינו ממופה

/** דיווח a שה-issue שלו הועבר לריפו שאינו ממופה ושם קיבל את המספר 101 — כמו issue אחר (b) באוצריא. */
async function movedToUnmappedWithCollision() {
  const a = await post(manual({ reporterEmail: 'moved@example.com' }));
  const b = await post(manual({ reporterEmail: 'other@example.com', title: 'משהו אחר' }));
  assert.equal(b.issueNumber, 101);
  hub.repo(OTHER_REPO).nextNumber = 101;
  const moved = hub.transfer(OTZ_REPO, 100, OTHER_REPO);
  assert.equal(await hook(transferredEvent(OTZ_REPO, 100, moved)), 202);
  assert.equal((await find(a.reportId)).issueRepo, OTHER_REPO);
  return { a, b };
}

test('ביטול שיוך (בדיקה חוזרת) של דיווח שה-issue שלו הועבר מאפס גם את המיקום, כדי שה-issue החדש לא ייצא מהסנכרון', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { a } = await movedToUnmappedWithCollision();
  await AppReport.updateOne({ reportId: a.reportId }, { $set: {
    issueLocationStatus: 'needs-reconcile', issueLocationError: 'x',
    triage: { state: 'held', runs: 1, decidedAt: new Date('2026-09-18T10:00:00Z'), requestedAt: new Date('2026-09-18T09:00:00Z') },
  } });

  assert.equal(await requestRetriage(a.reportId, { config, fetchImpl: hub.fetch }), true);

  const doc = await find(a.reportId);
  assert.equal(doc.issueNumber, null);
  assert.equal(doc.issueRepo, null);
  assert.equal(doc.issueNodeId, null);
  assert.equal(doc.issueLocationStatus, null);
  assert.equal(doc.issueLocationError, null);
});

test('פעולות ההמשך של הבדיקה האוטומטית אינן נוגעות ב-issue של מוצר שמספרו כמספר ה-issue שהועבר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { a } = await movedToUnmappedWithCollision();
  await AppReport.updateOne({ reportId: a.reportId }, { $set: { type: 'crash',
    triage: { state: 'opened', runs: 1, summary: 'פענוח', decidedAt: new Date(), followUp: { status: 'pending', assign: true, close: 'completed', duplicateOf: null } },
  } });
  const otz = hub.repo(OTZ_REPO);
  const commentsBefore = otz.comments.length;

  const github = createGithubClient({ token: 'test-token', repo: OTZ_REPO, fetchImpl: hub.fetch });
  await runTriageFollowUp(a.reportId, github, { config: { ...config, triageAssignee: 'triager' }, fetchImpl: hub.fetch });

  assert.equal(otz.comments.length, commentsBefore);
  assert.deepEqual(otz.issues.get(101).assignees, []);
  assert.equal(otz.issues.get(101).state, 'open');
  // ההמשך מתבצע ב-issue שהועבר (ריפו + מספר), לא בוויתור עליו
  const other = hub.repo(OTHER_REPO).issues.get(101);
  assert.deepEqual([other.assignees, other.state, other.state_reason], [['triager'], 'closed', 'completed']);
});

test('העברה בזמן הוספת תגיות: ההמשך עובר למיקום החדש ומשלים את התגיות', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  // הפענוח והשיוך הושלמו לפני ההעברה: הוספת התגיות היא הכתיבה הראשונה שמקבלת 301.
  await AppReport.updateOne({ reportId: a.reportId }, { $set: { triage: {
    state: 'opened', runs: 1, summary: 'פענוח', decidedAt: new Date(),
    followUp: { status: 'pending', assign: false, summaryPosted: true, labels: ['search'], close: null },
  } } });
  const moved = hub.transfer(OTZ_REPO, a.issueNumber, OTHER_REPO);
  const d = { config, fetchImpl: hub.fetch };
  assert.equal(await runTriageFollowUp(a.reportId, createGithubClient({ token: 'test-token', repo: OTZ_REPO, fetchImpl: hub.fetch }), d), 'done');
  const doc = await find(a.reportId);
  assert.deepEqual([doc.issueRepo, doc.issueNumber, doc.triage.followUp.status], [OTHER_REPO, moved.number, 'done']);
  assert.deepEqual(hub.repo(OTHER_REPO).issues.get(moved.number).labels, ['search']);
  assert.equal(doc.triage.followUp.error, null);
  assert.equal(hub.repo(OTHER_REPO).comments.length, 0);
});

test('שאלות הבדיקה האוטומטית: התגובה על הפנייה לא נכתבת ב-issue של מוצר שמספרו כמספר ה-issue שהועבר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { a } = await movedToUnmappedWithCollision();
  await AppReport.updateOne({ reportId: a.reportId }, { $set: {
    triage: { state: 'opened', runs: 1, decidedAt: new Date(), questionsPending: true, questions: ['באיזה ספר?'] },
  } });
  const otz = hub.repo(OTZ_REPO);
  const onIssue101 = () => otz.comments.filter((c) => c.issue === 101).length;
  const before101 = onIssue101();
  const sent = [];

  await sync({ config: { ...config, replyDomain: 'reply.example.org' }, sendContactMail: async (m) => { sent.push(m); return { sent: true }; } });

  assert.equal(sent.length, 1, 'השאלות עצמן נשלחות במייל');
  assert.equal(onIssue101(), before101);
});

test('needs-reconcile מתאפס כשה-issue נקרא שוב בהצלחה באותו מיקום (404 זמני)', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const issue = hub.repo(OTZ_REPO).issues.get(100);
  hub.repo(OTZ_REPO).issues.delete(100);
  await sync();
  assert.equal((await find(a.reportId)).issueLocationStatus, 'needs-reconcile');

  hub.repo(OTZ_REPO).issues.set(100, issue);
  await AppReport.updateOne({ reportId: a.reportId }, { $set: { issueCheckedAt: new Date(0) } });
  await sync();

  const doc = await find(a.reportId);
  assert.equal(doc.issueLocationStatus, null);
  assert.equal(doc.issueLocationError, null);
});

test('תשובת מדווח שממתינה לפרסום עוברת עם הדיווח ומתפרסמת במיקום החדש', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  await AppReport.updateOne({ reportId: a.reportId }, {
    $push: { contactLog: { direction: 'in', message: 'עדיין קורה', fromEmail: 'reporter@example.com', sentAt: new Date(), issueComment: 'pending' } },
    $set: { lastInboundAt: new Date() },
  });
  const moved = hub.transfer(OTZ_REPO, 100, UPD_REPO);
  assert.equal(await hook(transferredEvent(OTZ_REPO, 100, moved)), 202);
  await sync();
  const doc = await find(a.reportId);
  assert.equal(doc.contactLog[0].issueComment, 'posted');
  assert.equal(hub.repo(UPD_REPO).comments.filter((c) => c.issue === moved.number).length, 1);
});

test('העברה בזמן אימות ניקוי מבטלת סגירה ישנה גם כשמספר ה-issue ביעד זהה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const now = createTestClock().now();
  const closedAt = new Date(now.getTime() - PAYLOAD_RETENTION_MS - 1000);
  hub.repo(OTZ_REPO).setState(a.issueNumber, 'closed', 'completed', { closedAt });
  await AppReport.updateOne({ reportId: a.reportId }, { $set: { issueState: 'closed', issueClosedAt: closedAt, issueCheckedAt: null } });
  const github = createGithubClient({ token: 'test-token', repo: OTZ_REPO, fetchImpl: hub.fetch });
  let deleted = 0;
  const cleanup = await cleanupClosedReportPayloads({
    now, githubFor: () => ({ getIssue: async (number) => {
      const old = await github.getIssue(number);
      const moved = hub.transfer(OTZ_REPO, number, UPD_REPO);
      assert.equal(moved.number, number);
      hub.repo(UPD_REPO).setState(number, 'open');
      await hook(transferredEvent(OTZ_REPO, number, moved));
      return old;
    } }),
    deletePayloadFile: async () => { deleted += 1; return { bytes: 1 }; },
  });
  assert.equal(cleanup.errors, 0);
  assert.equal(deleted, 0, 'אין למחוק לפי סגירה שאומתה במיקום הישן');
  assert.ok((await find(a.reportId)).fileIds.diagnostics);
});

test('העברה מבטלת claim ניקוי קיים ומעלה את גרסת המצב', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  await AppReport.updateOne({ reportId: a.reportId }, { $set: {
    issueStateRevision: 7, 'payloadCleanup.leaseToken': 'old-claim',
    'payloadCleanup.leaseUntil': new Date(Date.now() + 60_000),
  } });
  const moved = hub.transfer(OTZ_REPO, a.issueNumber, UPD_REPO);
  await hook(transferredEvent(OTZ_REPO, a.issueNumber, moved));
  const doc = await find(a.reportId);
  assert.equal(doc.issueStateRevision, 8);
  assert.equal(doc.payloadCleanup.leaseToken, null);
  assert.equal(doc.payloadCleanup.leaseUntil, null);
});

test('404 במהלך ניקוי מבטל את ההרשאה הקודמת למחיקת צרופות', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  await AppReport.updateOne({ reportId: a.reportId }, { $set: {
    issueStateRevision: 7, 'payloadCleanup.leaseToken': 'old-claim',
    'payloadCleanup.leaseUntil': new Date(Date.now() + 60_000),
  } });
  await handleIssueFetchError({ status: 404, message: 'Not Found' }, { repo: OTZ_REPO, number: a.issueNumber }, { source: 'sync' });
  const doc = await find(a.reportId);
  assert.equal(doc.issueStateRevision, 8);
  assert.equal(doc.payloadCleanup.leaseToken, null);
  assert.equal(doc.payloadCleanup.leaseUntil, null);
  assert.equal(doc.issueLocationStatus, 'needs-reconcile');
});

test('מייל סגירה לא נתפס אחרי שהדיווח עבר למיקום אחר בזמן שליפת התגובה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  await handleIssueStateChange({ number: a.issueNumber, state: 'closed', state_reason: 'completed',
    closed_at: new Date().toISOString(), closed_by: 'maintainer' }, {
    config, sendClosedMail, github: { listComments: async () => {
      const moved = hub.transfer(OTZ_REPO, a.issueNumber, UPD_REPO);
      await hook(transferredEvent(OTZ_REPO, a.issueNumber, moved));
      return [];
    } },
  });
  assert.equal(mails.length, 0);
  assert.equal((await find(a.reportId)).notifiedClosedAt, null);
});

test('שאלות בהחלטה מאוחרת על דיווח שהועבר אינן נכתבות ב-issue אחר במאגר המוצר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { a } = await movedToUnmappedWithCollision();
  await AppReport.updateOne({ reportId: a.reportId }, { $set: {
    triage: { state: 'timeout', runs: 1, requestedAt: new Date(), decidedAt: new Date() },
  } });
  const otz = hub.repo(OTZ_REPO);
  const before = otz.comments.length;
  const result = await applyTriageDecision(a.reportId, {
    action: 'open', verdict: 'needs_human', confidence: 'medium', summary: 'צריך לבדוק', questions: ['באיזה ספר?'],
  }, { config: { ...config, replyDomain: 'reply.example.org' }, fetchImpl: hub.fetch,
    sendContactMail: async () => ({ sent: true }),
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.questionsSent, true);
  assert.equal(otz.comments.length, before);
});

test('העברה בין טעינת תור השאלות לתפיסת המשלוח שומרת את המוצר והמספר יחד', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const first = await post(manual({ title: 'דיווח ראשון' }));
  const second = await post(manual({ title: 'דיווח שני' }));
  const bystander = await post(manual({ title: 'דיווח שלישי' }));
  hub.repo(UPD_REPO).nextNumber = bystander.issueNumber;
  await AppReport.updateMany({ reportId: { $in: [first.reportId, second.reportId] } }, { $set: {
    triage: { state: 'opened', runs: 1, decidedAt: new Date(), questionsPending: true, questions: ['באיזה ספר?'] },
  } });
  let moved;
  await sync({ config: { ...config, replyDomain: 'reply.example.org' }, sendContactMail: async (mail) => {
    if (mail.reportTitle === 'דיווח ראשון') {
      moved = hub.transfer(OTZ_REPO, second.issueNumber, UPD_REPO);
      await hook(transferredEvent(OTZ_REPO, second.issueNumber, moved));
    }
    return { sent: true };
  } });
  assert.ok(moved);
  assert.equal(hub.repo(OTZ_REPO).comments.filter((c) => c.issue === bystander.issueNumber).length, 0);
  assert.equal(hub.repo(UPD_REPO).comments.filter((c) => c.issue === moved.number).length, 1);
});
