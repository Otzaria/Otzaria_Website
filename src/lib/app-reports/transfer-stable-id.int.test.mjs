/**
 * העברת issue בין ריפו (Transfer issue) — זיהוי יציב של ה-issue של דיווח: ריפו+מספר+היסטוריית מיקומים, לא מספר בלבד.
 * כל מסלול טיפול שעבד לפני ההעברה חייב להמשיך לעבוד אחריה, גם כשהיעד אינו ריפו של מוצר.
 * MongoDB אמיתי ו-GitHub מדומה (כמה ריפו, אותה התחלת מספור: אותו מספר issue קיים בכולם).
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import AppReport from '../../models/AppReport.js';
import { startMongo } from '../corrections/testing/mongo.js';
import { FakeGitHubRepos } from './testing/fake-github.js';
import { handleAppReportPost } from './handler.js';
import { runAppReportsSync, contactReporter, ingestInboundReply, ensureReplyToken, serializeReport } from './service.js';
import { getAppReportsConfig } from './config.js';
import { handleGithubWebhook } from './webhook.js';
import { requestRetriage } from './triage.js';
import { forcePublishReport, getTriageMaterial, getTriageStatus, listTriageQueue } from './triage-decision.js';
import { cleanupClosedReportPayloads, PAYLOAD_RETENTION_MS } from './retention.js';
import { createTestClock } from './testing/test-clock.js';
import { relocateIssue } from './transfer.js';
import { buildReplyAddress } from './inbound.js';
import { issueBadge } from '../adminAppReportsScreen/appReportsTerms.js';

const OTZ_REPO = 'Otzaria/otzaria';
const UPD_REPO = 'Otzaria/Otzaria_Offline_update';
const OTHER_REPO = 'Otzaria/some-other-repo';
const THIRD_REPO = 'Otzaria/third-repo';
const hookSecret = 'hook-secret';
const config = {
  ...getAppReportsConfig({
    DICTA_LIBRARY_GITHUB_TOKEN: 'test-token', NEXTAUTH_SECRET: 'unsub-secret', NEXTAUTH_URL: 'https://otzaria.org',
    APP_REPORTS_REPLY_DOMAIN: 'reply.otzaria.org', APP_REPORTS_INBOUND_SECRET: 'inbound-secret',
  }),
  webhookSecret: hookSecret,
};

let db;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });

let hub;
let mails;
let contactMails;
beforeEach(async () => {
  if (db.skip) return;
  await db.reset();
  hub = new FakeGitHubRepos([OTZ_REPO, UPD_REPO, OTHER_REPO, THIRD_REPO]);
  mails = [];
  contactMails = [];
});

const saveFile = async () => ({ gridfsId: new mongoose.Types.ObjectId() });
const sendClosedMail = async (m) => { mails.push(m); return { sent: true }; };
const sendContactMail = async (m) => { contactMails.push(m); return { sent: true }; };

let seq = 0;
const newId = () => `00000000-0000-4000-b000-${String(++seq).padStart(12, '0')}`;
const manual = (over = {}) => ({
  schema: 1, reportId: newId(), type: 'bug', trigger: 'manual', title: `החיפוש לא עובד ${seq}`, description: `תיאור ${seq}`,
  reporterEmail: 'reporter@example.com', appVersion: '0.9.98', platform: 'windows', osVersion: '10.0.26200', arch: 'x64',
  createdAt: '2026-09-17T10:00:00.000Z',
  attachments: { diagnostics: { settings: { theme: 'dark' } }, errorLog: 'Exception: boom\n#0 main' },
  ...over,
});
const crash = (over = {}) => manual({
  type: 'crash', trigger: 'auto_crash', title: 'קריסה: StateError', description: '',
  signature: { exceptionType: 'StateError', frames: ['package:otzaria/a.dart in foo'] }, ...over,
});

async function post(body) {
  const serialized = JSON.stringify(body);
  const req = new Request('http://localhost/api/app-reports', {
    method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', 'content-length': String(Buffer.byteLength(serialized)) }, body: serialized,
  });
  const res = await handleAppReportPost(req, {
    saveFile, deleteFile: async () => {}, config, fetchImpl: hub.fetch, connectDB: async () => {}, rateLimit: () => true,
  });
  return res.json();
}

const sync = (over = {}) => runAppReportsSync({ config, fetchImpl: hub.fetch, sendClosedMail, sendContactMail, ...over });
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
const issueEvent = (action, repo, number) => ({ action, issue: { number, state: action === 'closed' ? 'closed' : 'open' }, repository: { full_name: repo } });
const closedEvent = (repo, number) => issueEvent('closed', repo, number);
const reopenedEvent = (repo, number) => issueEvent('reopened', repo, number);

/** Transfer issue ב-GitHub, ואחריו ה-webhook שלו (אם deliver). */
async function transfer(fromRepo, number, toRepo, { deliver = true, delivery } = {}) {
  const moved = hub.transfer(fromRepo, number, toRepo);
  if (deliver) assert.equal(await hook(transferredEvent(fromRepo, number, moved), { delivery }), 202);
  return moved;
}

const closeAt = (repo, number, reason = 'completed', opts) => hub.repo(repo).setState(number, 'closed', reason, opts);
const commentsOn = (repo, number) => hub.repo(repo).comments.filter((c) => c.issue === number);
const locationOf = (doc) => [doc.issueRepo || (doc.product === 'offline-update' ? UPD_REPO : OTZ_REPO), doc.issueNumber];

// ---------------------------------------------------------------- העברה חוזרת וכמה ריפו

test('A→B→A: ההיסטוריה מתארכת, אירוע ישן שנשלח שוב אינו משנה דבר, ומייל סגירה אחד בלבד', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const before = await find(a.reportId);
  const m1 = await transfer(OTZ_REPO, 100, UPD_REPO, { delivery: 'e1' });
  const m2 = await transfer(UPD_REPO, m1.number, OTZ_REPO, { delivery: 'e2' });
  assert.equal(m2.number, 101);

  let doc = await find(a.reportId);
  assert.deepEqual([doc.product, doc.issueRepo ?? null, doc.issueNumber], ['otzaria', null, 101]);
  assert.deepEqual(doc.locationHistory.map((h) => [h.repo, h.issueNumber]), [[OTZ_REPO, 100], [UPD_REPO, m1.number]]);
  const settled = doc;

  // שליחה חוזרת של שני האירועים (גם עם מזהה משלוח חדש), ושל סגירה בכתובות הישנות
  await hook(transferredEvent(OTZ_REPO, 100, m1));
  await hook(transferredEvent(UPD_REPO, m1.number, m2));
  closeAt(OTZ_REPO, 101);
  await hook(closedEvent(OTZ_REPO, 100));
  await hook(closedEvent(UPD_REPO, m1.number));
  doc = await find(a.reportId);
  assert.deepEqual(doc.locationHistory, settled.locationHistory);
  // הסגירה בכתובות הישנות לא סוגרת ולא שולחת; הסגירה במיקום הנוכחי כן, פעם אחת
  assert.equal(mails.length, 0);
  await hook(closedEvent(OTZ_REPO, 101));
  await hook(closedEvent(OTZ_REPO, 101));
  await sync();
  assert.deepEqual(mails.map((m) => [m.to, m.issueUrl]), [['reporter@example.com', `https://github.com/${OTZ_REPO}/issues/101`]]);

  // הצרופות והנתונים נשמרו לאורך ההעברות
  assert.deepEqual(doc.fileIds, before.fileIds);
  assert.equal(doc.reporterEmail, before.reporterEmail);
  assert.equal(String(doc._id), String(before._id));
  assert.equal(await AppReport.countDocuments(), 1);
});

test('A→B→C בריפו שאינם ממופים: האירועים מגיעים בסדר הפוך, והדיווח מגיע למיקום הסופי ושולח מייל אחד', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const m1 = hub.transfer(OTZ_REPO, 100, OTHER_REPO);
  const m2 = hub.transfer(OTHER_REPO, m1.number, THIRD_REPO);
  // e2 (OTHER→THIRD) מגיע לפני e1 (OTZ→OTHER): בזמנו אין דיווח ב-OTHER ולכן אין מה להזיז
  assert.equal(await hook(transferredEvent(OTHER_REPO, m1.number, m2), { delivery: 'e2' }), 202);
  assert.equal((await find(a.reportId)).issueNumber, 100);
  assert.equal(await hook(transferredEvent(OTZ_REPO, 100, m1), { delivery: 'e1' }), 202);

  const doc = await find(a.reportId);
  assert.deepEqual([doc.issueRepo, doc.issueNumber], [THIRD_REPO, m2.number]);
  assert.deepEqual(doc.locationHistory.map((h) => [h.repo, h.issueNumber]), [[OTZ_REPO, 100], [OTHER_REPO, m1.number]]);

  closeAt(THIRD_REPO, m2.number);
  assert.equal(await hook(closedEvent(THIRD_REPO, m2.number)), 202);
  assert.deepEqual(mails.map((m) => [m.to, m.issueUrl]), [['reporter@example.com', `https://github.com/${THIRD_REPO}/issues/${m2.number}`]]);
});

test('A→B→C, כל ההעברות בלי webhook: הסנכרון מגיע למיקום הסופי גם כשהוא ריפו שאינו ממופה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const m1 = hub.transfer(OTZ_REPO, 100, UPD_REPO);
  const m2 = hub.transfer(UPD_REPO, m1.number, THIRD_REPO);
  closeAt(THIRD_REPO, m2.number);

  await sync();
  await sync();

  const doc = await find(a.reportId);
  assert.deepEqual([doc.issueRepo, doc.issueNumber, doc.issueState], [THIRD_REPO, m2.number, 'closed']);
  assert.equal(mails.length, 1);
  await sync();
  assert.equal(mails.length, 1);
});

test('אותו מספר issue בשלושה ריפו: כל סגירה משפיעה ומודיעה רק למדווח של המיקום שלה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual({ reporterEmail: 'a@example.com' }));
  const b = await post(manual({ product: 'offline-update', reporterEmail: 'b@example.com' }));
  const c0 = await post(manual({ reporterEmail: 'c@example.com' }));
  assert.deepEqual([a.issueNumber, b.issueNumber, c0.issueNumber], [100, 100, 101]);
  const moved = await transfer(OTZ_REPO, 101, OTHER_REPO);
  assert.equal(moved.number, 100, 'אותו מספר ב-3 ריפו');
  const c = await find(c0.reportId);
  assert.deepEqual([c.issueRepo, c.issueNumber, c.product], [OTHER_REPO, 100, 'otzaria']);

  for (const [repo, to] of [[OTHER_REPO, 'c@example.com'], [OTZ_REPO, 'a@example.com'], [UPD_REPO, 'b@example.com']]) {
    closeAt(repo, 100);
    assert.equal(await hook(closedEvent(repo, 100)), 202);
    assert.ok(mails.some((m) => m.to === to && m.issueUrl === `https://github.com/${repo}/issues/100`), `מייל ל-${to}`);
  }
  assert.equal(mails.length, 3);
  assert.deepEqual((await find(a.reportId)).issueState, 'closed');
  await sync();
  assert.equal(mails.length, 3);
});

// ---------------------------------------------------------------- סדר אירועים

for (const target of [UPD_REPO, OTHER_REPO]) {
  test(`closed ביעד מגיע לפני transferred (${target}): הסגירה לא אובדת, והמייל נשלח פעם אחת`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const a = await post(manual());
    const moved = hub.transfer(OTZ_REPO, 100, target);
    closeAt(target, moved.number);

    // ביעד שאינו ממופה עוד אין דיווח במיקום הזה (204); ביעד ממופה האירוע נקלט וממתין (202). בשני המקרים אין מייל.
    assert.ok([202, 204].includes(await hook(closedEvent(target, moved.number))));
    assert.equal(mails.length, 0, 'אין מייל על סמך מיקום שעוד לא ידוע');
    assert.equal((await find(a.reportId)).issueNumber, 100);

    assert.equal(await hook(transferredEvent(OTZ_REPO, 100, moved)), 202);
    assert.deepEqual(mails.map((m) => [m.to, m.issueUrl]), [['reporter@example.com', `https://github.com/${target}/issues/${moved.number}`]]);
    assert.equal((await find(a.reportId)).issueState, 'closed');

    await hook(closedEvent(target, moved.number));
    await hook(transferredEvent(OTZ_REPO, 100, moved));
    await sync();
    assert.equal(mails.length, 1);
  });
}

test('שני דיווחים של אותה כתובת על אותו issue שהועבר: מייל סגירה אחד', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const first = await post(crash({ reporterEmail: 'same@example.com' }));
  const second = await post(crash({ reporterEmail: 'same@example.com', description: 'פרטים נוספים מהדיווח השני' }));
  assert.equal(second.issueNumber, first.issueNumber);
  const moved = await transfer(OTZ_REPO, first.issueNumber, OTHER_REPO);
  closeAt(OTHER_REPO, moved.number);

  await hook(closedEvent(OTHER_REPO, moved.number));
  await sync();

  assert.equal(mails.length, 1);
  assert.equal((await find(first.reportId)).notifiedClosedAt instanceof Date, true);
  assert.equal((await find(second.reportId)).notifiedClosedAt instanceof Date, true);
});

// ---------------------------------------------------------------- כשלים באמצע

test('GitHub לא זמין באמצע הסנכרון אחרי העברה: אין שינוי חלקי, הניסיון הבא משלים, ומייל אחד', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const moved = hub.transfer(OTZ_REPO, 100, OTHER_REPO);
  closeAt(OTHER_REPO, moved.number);

  hub.repo(OTHER_REPO).failNext = 1;
  const failed = await sync();
  assert.equal(failed.states.errors, 1);
  let doc = await find(a.reportId);
  assert.deepEqual([doc.issueRepo ?? null, doc.issueNumber, doc.issueState], [null, 100, 'open']);
  assert.equal(mails.length, 0);

  await sync();
  doc = await find(a.reportId);
  assert.deepEqual([doc.issueRepo, doc.issueNumber], [OTHER_REPO, moved.number]);
  await sync();
  assert.equal((await find(a.reportId)).issueState, 'closed');
  assert.equal(mails.length, 1);
  await sync();
  assert.equal(mails.length, 1);
});

test('כשל בכתיבת תגובה במיקום החדש: התשובה נשארת ממתינה, ואחרי ההתאוששות מתפרסמת פעם אחת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  await AppReport.updateOne({ reportId: a.reportId }, {
    $push: { contactLog: { direction: 'in', message: 'עדיין קורה', fromEmail: 'reporter@example.com', sentAt: new Date(), issueComment: 'pending' } },
    $set: { lastInboundAt: new Date() },
  });
  const moved = await transfer(OTZ_REPO, 100, OTHER_REPO);

  hub.repo(OTHER_REPO).failNext = 1;
  const failed = await sync();
  assert.equal(failed.inbound.errors, 1);
  assert.equal((await find(a.reportId)).contactLog[0].issueComment, 'pending');
  assert.equal(commentsOn(OTHER_REPO, moved.number).length, 0);

  await sync();
  const doc = await find(a.reportId);
  assert.equal(doc.contactLog[0].issueComment, 'posted');
  assert.equal(commentsOn(OTHER_REPO, moved.number).length, 1);
  await sync();
  assert.equal(commentsOn(OTHER_REPO, moved.number).length, 1);
  assert.equal(commentsOn(OTZ_REPO, 100).length, 0);
});

test('העברה שהושלמה רק לחלק מהדיווחים של ה-issue: שליחה חוזרת של אותו אירוע ואחריה סנכרון משלימים את השאר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(crash({ reporterEmail: 'a@example.com' }));
  const b = await post(crash({ reporterEmail: 'b@example.com' }));
  assert.equal(b.issueNumber, a.issueNumber);
  const moved = hub.transfer(OTZ_REPO, 100, UPD_REPO);
  // קריסה באמצע updateMany: רק a הועבר, וההיסטוריה שלו מסמנת את ה-delivery
  await AppReport.updateOne({ reportId: b.reportId }, { $set: { issueNumber: 999 } });
  await relocateIssue({ repo: OTZ_REPO, number: 100 }, { repo: UPD_REPO, number: moved.number, url: moved.html_url }, { source: 'webhook', deliveryId: 'partial' });
  await AppReport.updateOne({ reportId: b.reportId }, { $set: { issueNumber: 100 } });

  assert.equal(await hook(transferredEvent(OTZ_REPO, 100, moved), { delivery: 'partial' }), 202);
  await sync();

  for (const r of [a, b]) {
    const doc = await find(r.reportId);
    assert.deepEqual([doc.product, doc.issueNumber], ['offline-update', moved.number]);
    assert.equal(doc.locationHistory.length, 1);
  }
  closeAt(UPD_REPO, moved.number);
  await sync();
  assert.deepEqual(mails.map((m) => m.to).sort(), ['a@example.com', 'b@example.com']);
  await sync();
  assert.equal(mails.length, 2);
});

// ---------------------------------------------------------------- תגובות המדווח ותגובות אוטומטיות אחרי העברה

const inboundFor = async (reportId, over = {}) => ({
  to: buildReplyAddress(await ensureReplyToken(reportId), 'reply.otzaria.org'), from: 'Reporter@Example.com', subject: 'Re: שאלה',
  messageId: '<m1@mail.example.com>', text: 'זה קורה רק בפתיחה הראשונה.', headers: {}, attachments: 0, ...over,
});
const inboundDeps = (over = {}) => ({ config, fetchImpl: hub.fetch, saveFile, deleteFile: async () => {}, ...over });

for (const target of [UPD_REPO, OTHER_REPO]) {
  test(`תשובת מדווח במייל אחרי העברה (${target}): מתפרסמת ב-issue במיקום החדש בלבד, פעם אחת`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const a = await post(manual());
    const moved = await transfer(OTZ_REPO, 100, target);

    const first = await ingestInboundReply(await inboundFor(a.reportId), inboundDeps());
    assert.equal(first.body.status, 'stored');
    const again = await ingestInboundReply(await inboundFor(a.reportId), inboundDeps());
    assert.equal(again.body.status, 'duplicate');

    const doc = await find(a.reportId);
    assert.equal(doc.contactLog.at(-1).issueComment, 'posted');
    assert.equal(commentsOn(target, moved.number).length, 1);
    assert.equal(commentsOn(OTZ_REPO, 100).length, 0);
    assert.equal(doc.contactLog.at(-1).issueCommentUrl.startsWith(`https://github.com/${target}/issues/${moved.number}#`), true);
  });

  test(`תשובת מדווח שמגיעה לפני כל אירוע העברה (${target}): ה-301 בכתיבה מעביר את הדיווח, והתגובה נכתבת במיקום החדש`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const a = await post(manual());
    const moved = hub.transfer(OTZ_REPO, 100, target);

    const res = await ingestInboundReply(await inboundFor(a.reportId), inboundDeps());
    assert.equal(res.body.status, 'stored');

    const doc = await find(a.reportId);
    assert.deepEqual(locationOf(doc).slice(1), [moved.number]);
    assert.equal(doc.contactLog.at(-1).issueComment, 'posted');
    assert.equal(commentsOn(target, moved.number).length, 1);
    assert.equal(commentsOn(OTZ_REPO, 100).length, 0);
  });
}

test('פנייה ידנית למדווח אחרי העברה לריפו שאינו ממופה: התגובה ב-issue נכתבת במיקום החדש', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const moved = await transfer(OTZ_REPO, 100, OTHER_REPO);

  const res = await contactReporter(
    { reportId: a.reportId, subject: 'שאלה', message: 'אפשר פרטים?', user: { id: String(new mongoose.Types.ObjectId()), name: 'מפתח' } },
    { config, fetchImpl: hub.fetch, sendContactMail },
  );
  assert.equal(res.status, 200);
  assert.equal(contactMails.length, 1);
  assert.equal(commentsOn(OTHER_REPO, moved.number).length, 1);
  assert.equal(commentsOn(OTZ_REPO, 100).length, 0);
});

async function moveWithTriage(triage, { toRepo = OTHER_REPO, otzNumbers = 2 } = {}) {
  const reports = [];
  for (let i = 0; i < otzNumbers; i += 1) reports.push(await post(manual({ reporterEmail: `r${i}@example.com`, title: `דיווח ${i}` })));
  const a = reports.at(-1);
  const moved = await transfer(OTZ_REPO, a.issueNumber, toRepo);
  await AppReport.updateOne({ reportId: a.reportId }, { $set: { type: 'crash', triage } });
  return { a, reports, moved };
}

test('שאלות הבדיקה האוטומטית אחרי העברה לריפו שאינו ממופה: המייל נשלח, והתגובה נכתבת ב-issue שהועבר, פעם אחת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { a, moved } = await moveWithTriage({ state: 'opened', runs: 1, decidedAt: new Date(), questionsPending: true, questions: ['באיזה ספר?'] });

  await sync();
  await sync();

  assert.equal(contactMails.length, 1);
  assert.equal(commentsOn(OTHER_REPO, moved.number).length, 1);
  assert.equal(commentsOn(OTZ_REPO, a.issueNumber).length, 0);
  assert.equal((await find(a.reportId)).triage.questionsPending, false);
});

test('המשך הבדיקה האוטומטית (פענוח ושיוך) על issue שהועבר לריפו שאינו ממופה: מתבצע שם, פעם אחת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { a, moved } = await moveWithTriage({
    state: 'opened', runs: 1, summary: 'פענוח הבדיקה', decidedAt: new Date(), verdict: 'needs_human', confidence: 'medium',
    followUp: { status: 'pending', assign: true, close: null, duplicateOf: null },
  });

  await sync();
  await sync();

  const issue = hub.repo(OTHER_REPO).issues.get(moved.number);
  assert.deepEqual(issue.assignees, [config.triageAssignee]);
  assert.equal(commentsOn(OTHER_REPO, moved.number).filter((c) => c.body.includes('פענוח הבדיקה')).length, 1);
  assert.equal(commentsOn(OTZ_REPO, a.issueNumber).length, 0);
  assert.equal((await find(a.reportId)).triage.followUp.status, 'done');
});

const lateDuplicate = (duplicateOf) => ({
  state: 'timeout', runs: 1, summary: 'כפילות', decidedAt: new Date(), lateDecidedAt: new Date(), verdict: 'duplicate', confidence: 'high',
  followUp: { status: 'pending', assign: false, close: 'duplicate', duplicateOf },
});

test('סגירה ככפילות שתוכננה לפני העברת ה-issue לריפו אחר: לא נסגרת ולא מקושרת לאותו מספר בריפו החדש, ולא נשארת בניסיונות אינסופיים', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const target = await post(manual({ title: 'הבעיה המקורית' }));
  const dup = await post(manual({ title: 'הכפילות' }));
  assert.deepEqual([target.issueNumber, dup.issueNumber], [100, 101]);
  // מספרים שונים בריפו היעד, כדי שמספר הכפילות לא יפגוש issue אחר שם
  hub.repo(UPD_REPO).nextNumber = 150;
  // תכנון שנשמר לפני ההעברה (בלי שדה הריפו: שורות שנכתבו לפני התיקון)
  await AppReport.updateOne({ reportId: dup.reportId }, { $set: { triage: lateDuplicate(100) } });
  const moved = await transfer(OTZ_REPO, 101, UPD_REPO);
  assert.equal(moved.number, 150);

  await sync();
  await sync();

  const issue = hub.repo(UPD_REPO).issues.get(150);
  assert.equal(issue.state, 'open');
  assert.equal(hub.graphqlCalls.length, 0);
  const doc = await find(dup.reportId);
  assert.equal(doc.triage.followUp.status, 'done');
  assert.match(doc.triage.followUp.error, /Otzaria\/otzaria#100/);
  assert.equal(commentsOn(UPD_REPO, 150).filter((c) => c.body.includes('כפילות')).length, 1);
});

test('סגירה ככפילות כשהכפילות עצמה הועברה לריפו אחר: לא נסגרת, וההמשך אינו נשאר בניסיונות אינסופיים', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const original = await post(manual({ title: 'הבעיה המקורית' }));
  const dup = await post(manual({ title: 'הכפילות' }));
  await AppReport.updateOne({ reportId: dup.reportId }, { $set: { triage: lateDuplicate(original.issueNumber) } });
  const moved = await transfer(OTZ_REPO, original.issueNumber, UPD_REPO);

  await sync();

  assert.equal(hub.repo(OTZ_REPO).issues.get(dup.issueNumber).state, 'open');
  assert.equal(hub.graphqlCalls.length, 0);
  const doc = await find(dup.reportId);
  assert.equal(doc.triage.followUp.status, 'done');
  assert.match(doc.triage.followUp.error, new RegExp(`${UPD_REPO}#${moved.number}`));
});

test('סגירה ככפילות אחרי העברה ושובה לאותו ריפו (A→B→A): הכפילות נקראת בריפו שבו נקבעה, והסגירה מתבצעת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const target = await post(manual({ title: 'הבעיה המקורית' }));
  const dup = await post(manual({ title: 'הכפילות' }));
  await AppReport.updateOne({ reportId: dup.reportId }, { $set: { triage: lateDuplicate(target.issueNumber) } });
  const m1 = await transfer(OTZ_REPO, dup.issueNumber, UPD_REPO);
  const m2 = await transfer(UPD_REPO, m1.number, OTZ_REPO);

  await sync();

  const closed = hub.repo(OTZ_REPO).issues.get(m2.number);
  assert.deepEqual([closed.state, closed.state_reason, closed.duplicate_of, closed.duplicate_of_repo], ['closed', 'duplicate', target.issueNumber, OTZ_REPO]);
  assert.equal((await find(dup.reportId)).triage.followUp.status, 'done');
});

// ---------------------------------------------------------------- פתיחה מחדש

for (const target of [UPD_REPO, OTHER_REPO]) {
  test(`סגור → הועבר → נפתח מחדש → נסגר שוב (${target}): מייל לכל סגירה, בלי כפילויות`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const a = await post(manual());
    closeAt(OTZ_REPO, 100);
    await hook(closedEvent(OTZ_REPO, 100));
    assert.equal(mails.length, 1);

    const moved = await transfer(OTZ_REPO, 100, target);
    await sync();
    assert.equal(mails.length, 1, 'ההעברה אינה סגירה חדשה');
    assert.equal((await find(a.reportId)).issueState, 'closed');

    hub.repo(target).setState(moved.number, 'open');
    await hook(reopenedEvent(target, moved.number));
    let doc = await find(a.reportId);
    assert.deepEqual([doc.issueState, doc.notifiedClosedAt], ['open', null]);

    closeAt(target, moved.number, 'not_planned');
    await hook(closedEvent(target, moved.number));
    await hook(closedEvent(target, moved.number));
    await sync();
    assert.deepEqual(mails.map((m) => m.reasonKind), ['completed', 'not_planned']);
    doc = await find(a.reportId);
    assert.deepEqual(doc.locationHistory.map((h) => h.repo), [OTZ_REPO]);
  });
}

// ---------------------------------------------------------------- ניתוק ושיוך מחדש

/** דיווח שלא נפתח ומקושר לכפילות (issue של דיווח אחר), והכפילות הועברה ל-UPD */
async function heldLinkedToTransferred() {
  const target = await post(manual({ title: 'הכפילות' }));
  const h = await post(manual({ title: 'הדיווח שלא נפתח', reporterEmail: 'held@example.com' }));
  // מספר חדש בריפו היעד, אחרת הקישור לא היה משתנה גם בלי מעקב אחרי ההעברה
  hub.repo(UPD_REPO).nextNumber = 150;
  await AppReport.updateOne({ reportId: h.reportId }, { $set: {
    issueNumber: target.issueNumber, issueUrl: target.issueUrl, mergedIntoExisting: true, issuePending: false,
    triage: { state: 'held', runs: 1, decidedAt: new Date(), requestedAt: new Date(Date.now() - 60_000), verdict: 'duplicate', confidence: 'high', summary: 'כפילות', linkedIssue: target.issueNumber },
  } });
  const moved = await transfer(OTZ_REPO, target.issueNumber, UPD_REPO);
  return { target, h, moved };
}

test('דיווח שלא נפתח ומקושר לכפילות שהועברה: הקישור המוצג והבדיקה האוטומטית עוקבים אחרי הכפילות', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { h, moved } = await heldLinkedToTransferred();
  const doc = await find(h.reportId);
  assert.equal(doc.issueNumber, moved.number);
  assert.equal(doc.triage.linkedIssue, moved.number);
  assert.equal((await getTriageMaterial(h.reportId)).triage.linkedIssue, null);
  const badge = issueBadge(serializeReport(doc, 'admin'));
  assert.deepEqual([badge.number, badge.url], [moved.number, `https://github.com/${UPD_REPO}/issues/${moved.number}`]);
});

test('פתיחה בכל זאת של דיווח שלא נפתח אחרי שהכפילות הועברה: issue חדש בריפו של המוצר שממנו נשלח הדיווח, וההיסטוריה נשמרת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { h, moved } = await heldLinkedToTransferred();
  const updIssues = hub.repo(UPD_REPO).issues.size;
  const otzIssues = hub.repo(OTZ_REPO).issues.size;

  const res = await forcePublishReport(h.reportId, { config, fetchImpl: hub.fetch });
  assert.equal(res.status, 200);

  const doc = await find(h.reportId);
  assert.equal(doc.product, 'otzaria');
  assert.equal(doc.issueRepo ?? null, null);
  assert.equal(hub.repo(UPD_REPO).issues.size, updIssues, 'לא נפתח issue בריפו שאליו הועברה הכפילות');
  assert.equal(hub.repo(OTZ_REPO).issues.size, otzIssues + 1);
  assert.deepEqual(locationOf(doc), [OTZ_REPO, doc.issueNumber]);
  assert.ok(hub.repo(OTZ_REPO).issues.has(doc.issueNumber));
  assert.deepEqual(doc.locationHistory.map((x) => [x.repo, x.issueNumber]), [[OTZ_REPO, 100]]);
  assert.notEqual(doc.issueNumber, moved.number);
  // סגירה בכתובת הישנה/החדשה של הכפילות אינה נוגעת בדיווח שנפתח מחדש
  closeAt(UPD_REPO, moved.number);
  await hook(closedEvent(UPD_REPO, moved.number));
  assert.equal((await find(h.reportId)).issueState, 'open');
});

test('בדיקה חוזרת של דיווח שלא נפתח אחרי שהכפילות הועברה: חוזר לבדיקה כדיווח של המוצר המקורי', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { h } = await heldLinkedToTransferred();

  assert.equal(await requestRetriage(h.reportId, { config, fetchImpl: hub.fetch }), true);

  const doc = await find(h.reportId);
  assert.deepEqual([doc.product, doc.issueNumber, doc.issueRepo ?? null, doc.issuePending], ['otzaria', null, null, true]);
  assert.equal(doc.locationHistory.length, 1);
  const material = await getTriageMaterial(h.reportId);
  assert.equal(material.triage.linkedIssue, null, 'מספר בריפו אחר אינו אישור לכפילות בריפו המקורי');
  assert.equal(doc.triage.linkedIssueRepo, UPD_REPO);
});

// ---------------------------------------------------------------- קליטה חוזרת, מיזוג ופרסום

test('שליחה חוזרת של אותו דיווח אחרי שה-issue שלו הועבר: מזוהה ככפילות, בלי דיווח ו-issue נוספים', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const body = manual();
  const first = await post(body);
  await transfer(OTZ_REPO, first.issueNumber, UPD_REPO);
  const issues = hub.repo(OTZ_REPO).issues.size + hub.repo(UPD_REPO).issues.size;

  const again = await post({ ...body, reportId: newId() });

  assert.equal(again.duplicate, true);
  assert.equal(await AppReport.countDocuments(), 1);
  assert.equal(hub.repo(OTZ_REPO).issues.size + hub.repo(UPD_REPO).issues.size, issues);
});

test('דיווח חדש עם חתימה של issue שהועבר בלי webhook: הפרסום מזהה את ההעברה ומסתיים מיד, בלי כתיבה ל-issue שגוי', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const first = await post(crash({ reporterEmail: '' }));
  const moved = hub.transfer(OTZ_REPO, first.issueNumber, UPD_REPO);
  const updComments = commentsOn(UPD_REPO, moved.number).length;

  const second = await post(crash({ reporterEmail: '', description: 'דיווח שני עם אותה חתימה' }));

  assert.equal(second.issuePending, false);
  assert.ok(second.issueNumber);
  const moved1 = await find(first.reportId);
  assert.deepEqual([moved1.product, moved1.issueNumber], ['offline-update', moved.number]);
  assert.equal(commentsOn(UPD_REPO, moved.number).length, updComments);
  assert.equal(commentsOn(OTZ_REPO, first.issueNumber).length, 0);
});

// ---------------------------------------------------------------- ניקוי צרופות

const oldClose = (now) => new Date(now.getTime() - PAYLOAD_RETENTION_MS - 60_000);

test('ניקוי צרופות: issue סגור שהועבר לריפו שאינו ממופה נמחק לפי מועד הסגירה, פעם אחת, וההיסטוריה נשמרת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const moved = await transfer(OTZ_REPO, 100, OTHER_REPO);
  const now = createTestClock().now();
  const closedAt = oldClose(now);
  closeAt(OTHER_REPO, moved.number, 'completed', { closedAt });
  await AppReport.updateOne({ reportId: a.reportId }, { $set: { issueState: 'closed', issueStateReason: 'completed', issueClosedAt: closedAt } });
  let deleted = 0;
  const run = () => cleanupClosedReportPayloads({ now, config, fetchImpl: hub.fetch, deletePayloadFile: async () => { deleted += 1; return { bytes: 1 }; } });

  const summary = await run();
  assert.equal(summary.purged, 1);
  assert.equal(summary.errors, 0);
  const doc = await find(a.reportId);
  assert.equal(doc.fileIds.diagnostics?.gridfsId ?? null, null);
  assert.ok(doc.payloadCleanup.purgedAt);
  assert.deepEqual([doc.issueRepo, doc.issueNumber, doc.locationHistory.length], [OTHER_REPO, moved.number, 1]);
  const deletedFirst = deleted;
  assert.ok(deletedFirst >= 1);

  assert.equal((await run()).purged, 0);
  assert.equal(deleted, deletedFirst);
});

test('ניקוי צרופות: issue שהועבר לריפו שאינו ממופה ונפתח שם מחדש אינו נמחק', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const moved = await transfer(OTZ_REPO, 100, OTHER_REPO);
  const now = createTestClock().now();
  await AppReport.updateOne({ reportId: a.reportId }, { $set: { issueState: 'closed', issueStateReason: 'completed', issueClosedAt: oldClose(now) } });
  let deleted = 0;

  const summary = await cleanupClosedReportPayloads({ now, config, fetchImpl: hub.fetch, deletePayloadFile: async () => { deleted += 1; return { bytes: 1 }; } });

  assert.equal(summary.purged, 0);
  assert.equal(deleted, 0);
  const doc = await find(a.reportId);
  assert.equal(doc.issueState, 'open');
  assert.ok(doc.fileIds.diagnostics.gridfsId);
  assert.equal(doc.issueNumber, moved.number);
});

test('ניקוי צרופות: מיקום ישן במסד (בלי webhook) של issue שהועבר ונפתח מחדש — מעביר ואינו מוחק', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const moved = hub.transfer(OTZ_REPO, 100, OTHER_REPO);
  const now = createTestClock().now();
  await AppReport.updateOne({ reportId: a.reportId }, { $set: { issueState: 'closed', issueStateReason: 'completed', issueClosedAt: oldClose(now) } });
  let deleted = 0;

  const summary = await cleanupClosedReportPayloads({ now, config, fetchImpl: hub.fetch, deletePayloadFile: async () => { deleted += 1; return { bytes: 1 }; } });

  assert.equal(summary.purged, 0);
  assert.equal(deleted, 0);
  const doc = await find(a.reportId);
  assert.deepEqual([doc.issueRepo, doc.issueNumber], [OTHER_REPO, moved.number]);
});

// ---------------------------------------------------------------- החוזה מול שירות הבדיקה

test('חוזה שירות הבדיקה: כל מקום שמחזיר issueNumber מחזיר גם את הריפו שלו', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const plain = await post(manual({ title: 'במקומו' }));
  const moved = await post(manual({ title: 'הועבר' }));
  const toUpd = await post(manual({ title: 'הועבר למוצר' }));
  const late = { state: 'timeout', runs: 1, decidedAt: new Date(), lateDecidedAt: null };
  const m1 = await transfer(OTZ_REPO, moved.issueNumber, OTHER_REPO);
  const m2 = await transfer(OTZ_REPO, toUpd.issueNumber, UPD_REPO);
  await AppReport.updateMany({ reportId: { $in: [plain.reportId, moved.reportId, toUpd.reportId] } }, { $set: { triage: late } });

  const status = (r) => getTriageStatus(r.reportId);
  assert.deepEqual(await status(plain), { reportId: plain.reportId, state: 'timeout', issuePending: false, issueNumber: plain.issueNumber, issueRepo: OTZ_REPO, issueUrl: plain.issueUrl, merged: false });
  const movedStatus = await status(moved);
  assert.deepEqual([movedStatus.issueNumber, movedStatus.issueRepo], [m1.number, OTHER_REPO]);
  const updStatus = await status(toUpd);
  assert.deepEqual([updStatus.issueNumber, updStatus.issueRepo], [m2.number, UPD_REPO]);

  const queue = await listTriageQueue();
  assert.deepEqual(
    queue.late.map((x) => [x.reportId, x.issueNumber, x.issueRepo]).sort(),
    [[plain.reportId, plain.issueNumber, OTZ_REPO], [moved.reportId, m1.number, OTHER_REPO], [toUpd.reportId, m2.number, UPD_REPO]].sort(),
  );

  const material = await getTriageMaterial(moved.reportId);
  assert.deepEqual([material.issueNumber, material.issueRepo, material.product], [m1.number, OTHER_REPO, 'otzaria']);
});

// ---------------------------------------------------------------- שלמות הכתיבה של ההעברה

test('העברה של דיווח בלי בדיקה אוטומטית אינה משנה את שדה triage, ו-node_id נשמר מהיצירה ומההעברה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  const created = await find(a.reportId);
  assert.equal(created.issueNodeId, `I_${OTZ_REPO}_100`);

  const moved = await transfer(OTZ_REPO, 100, OTHER_REPO);

  const doc = await find(a.reportId);
  assert.deepEqual(doc.triage, created.triage);
  assert.equal('triage' in doc, 'triage' in created);
  assert.equal(doc.issueNodeId, moved.node_id);
  assert.equal(doc.locationHistory[0].issueNodeId, `I_${OTZ_REPO}_100`);
});

test('אירוע closed מריפו שאין בו דיווחים: מתעלמים בלי פנייה ל-GitHub', async (t) => {
  if (db.skip) return t.skip(db.skip);
  await post(manual());
  const calls = hub.calls.length;

  assert.equal(await hook(closedEvent(THIRD_REPO, 5)), 204);
  assert.equal(hub.calls.length, calls);
});

test('המשך הבדיקה האוטומטית על issue שהועבר בלי שה-webhook הגיע: ה-301 מעביר את הדיווח וההמשך מושלם במיקום החדש, פעם אחת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  await AppReport.updateOne({ reportId: a.reportId }, { $set: { type: 'crash', triage: {
    state: 'opened', runs: 1, summary: 'פענוח הבדיקה', decidedAt: new Date(), verdict: 'needs_human', confidence: 'medium',
    followUp: { status: 'pending', assign: true, close: null, duplicateOf: null },
  } } });
  const moved = hub.transfer(OTZ_REPO, 100, OTHER_REPO);

  await sync();
  await sync();

  const doc = await find(a.reportId);
  assert.deepEqual([doc.issueRepo, doc.issueNumber, doc.triage.followUp.status], [OTHER_REPO, moved.number, 'done']);
  assert.equal(commentsOn(OTHER_REPO, moved.number).filter((c) => c.body.includes('פענוח הבדיקה')).length, 1);
  assert.deepEqual(hub.repo(OTHER_REPO).issues.get(moved.number).assignees, [config.triageAssignee]);
  assert.equal(commentsOn(OTZ_REPO, 100).length, 0);
});


test('חומר בדיקה ישן: קישור ללא ריפו מותר רק כשאין היסטוריית העברה עמומה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(manual());
  await AppReport.updateOne({ reportId: a.reportId }, { $set: {
    issueNumber: null, triage: { state: 'pending', runs: 2, linkedIssue: 150 },
  } });
  assert.equal((await getTriageMaterial(a.reportId)).triage.linkedIssue, 150);
  await AppReport.updateOne({ reportId: a.reportId }, { $set: {
    locationHistory: [{ product: 'otzaria', repo: OTZ_REPO, issueNumber: 100, movedAt: new Date(), source: 'test' }],
  } });
  assert.equal((await getTriageMaterial(a.reportId)).triage.linkedIssue, null);
  await AppReport.updateOne({ reportId: a.reportId }, { $set: { 'triage.linkedIssueRepo': OTZ_REPO } });
  assert.equal((await getTriageMaterial(a.reportId)).triage.linkedIssue, 150, 'מיקום מפורש נשמר גם כשקיימת היסטוריה');
});
