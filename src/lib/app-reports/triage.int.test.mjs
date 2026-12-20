/**
 * הבדיקה האוטומטית לפני פתיחת issue, מול MongoDB אמיתי ו-GitHub מדומה. הרצה: npm test
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import mongoose from 'mongoose';
import AppReport from '../../models/AppReport.js';
import { startMongo } from '../corrections/testing/mongo.js';
import { FakeIssuesGitHub } from './testing/fake-github.js';
import { handleAppReportPost } from './handler.js';
import { runAppReportsSync, ingestInboundReply, listReports } from './service.js';
import { applyTriageDecision, forcePublishReport, getTriageMaterial, getTriageStatus, listTriageQueue } from './triage-decision.js';
import { handleTriageDecisionPost, handleTriageFileGet, handleTriageMaterialGet, handleTriageQueueGet } from './triage-handler.js';
import { requestRetriage, triageComment } from './triage.js';
import { getAppReportsConfig } from './config.js';

let db;
before(async () => { db = await startMongo(); });
after(async () => { if (!db.skip) await db.stop(); });

const config = getAppReportsConfig({
  DICTA_LIBRARY_GITHUB_TOKEN: 'test-token', NEXTAUTH_SECRET: 'unsub-secret', NEXTAUTH_URL: 'https://otzaria.org',
  APP_REPORTS_TRIAGE_SECRET: 'triage-secret', APP_REPORTS_TRIAGE_DISPATCH_TOKEN: 'dispatch-token',
  APP_REPORTS_REPLY_DOMAIN: 'reply.otzaria.org', APP_REPORTS_INBOUND_SECRET: 'inbound-secret',
});

let gh;
let dispatches;
let mails;
let contactMails;
let files;
beforeEach(async () => {
  if (db.skip) return;
  await db.reset();
  gh = new FakeIssuesGitHub();
  dispatches = [];
  mails = [];
  contactMails = [];
  files = new Map();
});

// GitHub של הדיווחים, ועוד ה-dispatch למאגר השירות
const fetchImpl = async (url, init = {}) => {
  if (String(url).endsWith('/repos/Otzaria/app-report-triage/dispatches')) {
    dispatches.push({ body: JSON.parse(init.body), auth: init.headers.Authorization });
    return new Response(null, { status: 204 });
  }
  return gh.fetch(url, init);
};
const saveFile = async (buf) => {
  const gridfsId = new mongoose.Types.ObjectId();
  files.set(String(gridfsId), buf);
  return { gridfsId };
};
const deleteFile = async (id) => { files.delete(String(id)); };
const sendContactMail = async (m) => { contactMails.push(m); return { sent: true }; };
const sendClosedMail = async (m) => { mails.push(m); return { sent: true }; };
const deps = (over = {}) => ({ config, fetchImpl, sendContactMail, sendClosedMail, ...over });

let seq = 0;
const newId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const report = (over = {}) => ({
  schema: 1, reportId: newId(), type: 'performance', trigger: 'auto_crash', title: 'התוכנה לא הגיבה', description: '',
  reporterEmail: 'reporter@example.com', appVersion: '0.9.99+99900', platform: 'windows', osVersion: '10.0.26200', arch: 'x64',
  createdAt: '2026-11-14T10:00:00.000Z', signature: { exceptionType: 'AppHang', frames: ['app.so+0x10'] },
  attachments: { diagnostics: { settings: {} }, errorLog: '=== App hang' },
  ...over,
});

async function post(body, over = {}) {
  const serialized = JSON.stringify(body);
  const req = new Request('http://localhost/api/app-reports', {
    method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(serialized)) }, body: serialized,
  });
  const res = await handleAppReportPost(req, {
    saveFile, deleteFile, config, fetchImpl, connectDB: async () => {}, rateLimit: () => true, ...over,
  });
  return { status: res.status, body: await res.json() };
}

const decision = (over = {}) => ({ action: 'hold', verdict: 'external', confidence: 'high', summary: '**מה קרה:** לחץ זיכרון.', ...over });
const sync = (now) => runAppReportsSync({ config, fetchImpl, sendClosedMail, sendContactMail, now });
const later = (ms) => new Date(Date.now() + ms);

const renderMarkdown = (text) => renderToStaticMarkup(createElement(ReactMarkdown, null, text));

for (const mode of ['issue', 'merge']) {
  const cases = [
    ['תג details שלא נסגר', { description: '<details>\n<summary>Log</summary>\n\nSome log' }],
    ['תג script שלא נסגר', { description: '<script>\nSome log' }],
    ['גדר backtick שלא נסגרה', { description: 'Log:\n````text\nSome log' }],
    ['גדר tilde שלא נסגרה', { description: 'Log:\n~~~text\nSome log' }],
    ['בלוק Markdown מאוזן', { description: '```text\nSome log\n```' }],
    ['HTML בגרסה', { appVersion: '<details>' }],
    ['HTML בגרסת מערכת ההפעלה', { osVersion: '<details>' }],
    ['HTML בארכיטקטורה', { arch: '<details>' }],
    ...(mode === 'issue' ? [['גדר בשלבי השחזור', { stepsToReproduce: '~~~\nSome log' }]] : []),
  ];
  for (const [name, fields] of cases) {
    test(`${mode}: ${name} — הפענוח נשאר בתגובה נפרדת וקריאה`, async (t) => {
      if (db.skip) return t.skip(db.skip);
      if (mode === 'merge') await post(report(), { config: { ...config, triageSecret: null } });
      const { status, body } = await post(report({ description: 'דיווח נוסף', ...fields }));
      assert.equal(status, 200);
      const result = await applyTriageDecision(body.reportId, decision({ action: 'open', verdict: 'needs_human', summary: '**TRIAGE_PROBE**' }), deps());
      assert.equal(result.status, 200);
      const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
      assert.equal(doc.triage.followUp.summaryPosted, false);
      assert.equal(doc.triage.followUp.status, 'done');
      const reportPost = mode === 'issue' ? gh.issues.get(doc.issueNumber).body
        : gh.comments.find((c) => c.body.includes(`<!-- app-report: ${body.reportId} -->`)).body;
      assert.doesNotMatch(reportPost, /<!-- app-report-triage -->/);
      const decode = gh.comments.filter((c) => c.body.includes('<!-- app-report-triage -->'));
      assert.equal(decode.length, 1);
      assert.match(renderMarkdown(decode[0].body), /<strong>TRIAGE_PROBE<\/strong>/);
      // ה-cron לא מפרסם שוב גם כשהפענוח לא נכלל בפוסט המקורי.
      await sync(new Date());
      assert.equal(gh.comments.filter((c) => c.body.includes('<!-- app-report-triage -->')).length, 1);
    });
  }

  test(`${mode}: Markdown רגיל וחתימה עם גדרות — הפענוח נשאר באותו פוסט`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const signature = { exceptionType: 'AppHang', frames: ['```', '<details>', '~~~~'] };
    if (mode === 'merge') await post(report({ signature }), { config: { ...config, triageSecret: null } });
    const { body } = await post(report({ signature, description: '## מה קרה\n\n- שלב ראשון\n\n`inline code`',
      // שלבי השחזור לא מוצגים בתגובת הצטרפות ולכן אינם משנים את גבולות ה-Markdown שלה.
      stepsToReproduce: mode === 'merge' ? '<details>' : '1. פתח\n2. חפש' }));
    await applyTriageDecision(body.reportId, decision({ action: 'open', verdict: 'needs_human', summary: '**TRIAGE_PROBE**' }), deps());
    const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
    assert.equal(doc.triage.followUp.summaryPosted, true);
    const reportPost = mode === 'issue' ? gh.issues.get(doc.issueNumber).body : gh.comments[0].body;
    assert.match(renderMarkdown(reportPost), /<strong>TRIAGE_PROBE<\/strong>/);
    assert.equal(gh.comments.length, mode === 'issue' ? 0 : 1);
  });
}

test('תקיעה ממתינה לבדיקה: בלי issue, התוכנה מקבלת "נקלט", השירות מתעורר; דיווח רגיל נפתח מיד', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const hang = await post(report());
  assert.equal(hang.status, 200);
  assert.equal(hang.body.issueNumber, null);
  assert.equal(hang.body.issuePending, true);
  assert.equal(gh.issues.size, 0);
  assert.deepEqual(dispatches, [{ body: { event_type: 'app-report', client_payload: { report: hang.body.reportId } }, auth: 'Bearer dispatch-token' }]);
  assert.deepEqual((await listTriageQueue()).items.map((i) => i.reportId), [hang.body.reportId]);

  // ה-cron לא פותח לפני ה-deadline
  await sync(new Date());
  assert.equal(gh.issues.size, 0);
  assert.equal((await listReports({ issueState: 'triage' }, 'admin')).total, 1);
  assert.equal((await listReports({ issueState: 'pending' }, 'admin')).total, 0);

  const bug = await post(report({ type: 'bug', trigger: 'manual', description: 'החיפוש לא עובד', signature: null }));
  assert.ok(bug.body.issueNumber, JSON.stringify(bug));
  assert.equal(dispatches.length, 1);

  // בלי סוד הבדיקה — כמו קודם
  const plain = await post(report({ signature: { exceptionType: 'AppHang', frames: ['app.so+0x20'] } }), {
    config: { ...config, triageSecret: null },
  });
  assert.ok(plain.body.issueNumber);
});

test('open: האתר פותח את ה-issue ומחזיר את מספרו; החלטה שנייה → 409', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  const r = await applyTriageDecision(body.reportId, decision({ action: 'open', verdict: 'needs_human', confidence: 'medium' }), deps());
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'opened');
  assert.equal(r.body.issueNumber, 100);
  assert.equal(gh.issues.get(100).title, '[תקיעה] התוכנה לא הגיבה');
  const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.issuePending, false);
  assert.equal(doc.triage.verdict, 'needs_human');
  assert.ok(doc.triage.summary.includes('לחץ זיכרון'));
  // האתר כותב את הפענוח ומשייך — השירות לא צריך הרשאת כתיבה ב-GitHub
  // הפענוח בגוף ה-issue, באותו פוסט עם הדיווח — לא בתגובה נפרדת
  const issueBody = gh.issues.get(100).body;
  assert.match(issueBody, /<!-- app-report-triage -->/);
  assert.match(issueBody, /לחץ זיכרון/);
  assert.match(issueBody, /בדיקה אוטומטית · דורש בדיקה · ודאות בינונית/);
  assert.equal(gh.comments.filter((c) => c.issue === 100).length, 0);
  assert.deepEqual(gh.issues.get(100).assignees, ['palmoni5']);
  assert.equal(doc.triage.followUp.status, 'done');

  const again = await applyTriageDecision(body.reportId, decision(), deps());
  assert.equal(again.status, 409);
  assert.equal(again.body.issueNumber, 100);
});

test('hold: לא נפתח ולא נפתח גם אחרי ה-deadline; "פתח בכל זאת" פותח', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  const r = await applyTriageDecision(body.reportId, decision(), deps());
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.state, r.body.issueNumber, r.body.issuePending], ['held', null, false]);

  await sync(later(3 * 60 * 60 * 1000));
  assert.equal(gh.issues.size, 0);
  assert.equal((await listReports({ issueState: 'held' }, 'admin')).total, 1);
  assert.deepEqual((await listTriageQueue()).items, []);

  const forced = await forcePublishReport(body.reportId, deps());
  assert.equal(forced.status, 200);
  assert.equal(forced.body.state, 'forced');
  assert.equal(forced.body.issueNumber, 100);
  assert.equal((await forcePublishReport(body.reportId, deps())).status, 409);
});

test('hold עם קישור לכפילות שנסגרה כמתוקנת: מייל סגירה למדווח, בלי תגובה ב-GitHub', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const first = await post(report({ signature: { exceptionType: 'AppHang', frames: ['app.so+0x99'] } }), { config: { ...config, triageSecret: null } });
  gh.setState(first.body.issueNumber, 'closed', 'completed');

  const { body } = await post(report());
  const r = await applyTriageDecision(body.reportId, decision({ verdict: 'fixed', linkIssue: first.body.issueNumber }), deps());
  assert.equal(r.body.state, 'held');
  assert.equal(r.body.issueNumber, null);
  const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.issueNumber, first.body.issueNumber);

  await sync(new Date());
  assert.equal(gh.comments.length, 0);
  assert.equal(mails.filter((m) => m.issueNumber === first.body.issueNumber).length, 1);
  // ברשימה הוא "לא נפתח", לא חלק מהכרטיס הסגור
  assert.equal((await listReports({ issueState: 'closed' }, 'admin')).total, 1);
});

test('השירות לא ענה עד ה-deadline: ה-cron פותח (timeout); החלטה מאוחרת מפענחת וסוגרת, פעם אחת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  // הנעילה בפרסום נמדדת בשעון אמיתי, ולכן מקדימים את ה-deadline עצמו
  await AppReport.updateOne({ reportId: body.reportId }, { $set: { 'triage.deadline': new Date(Date.now() - 1000) } });
  await sync(new Date());
  assert.equal(gh.issues.size, 1);
  const status = await getTriageStatus(body.reportId);
  assert.equal(status.state, 'timeout');
  const late = await applyTriageDecision(body.reportId, decision(), deps());
  assert.equal(late.status, 200);
  assert.equal(late.body.late, true);
  const issue = gh.issues.get(status.issueNumber);
  assert.deepEqual([issue.state, issue.state_reason], ['closed', 'not_planned']);
  assert.equal(gh.comments.filter((c) => c.body.includes('<!-- app-report-triage -->')).length, 1);
  assert.equal((await applyTriageDecision(body.reportId, decision(), deps())).status, 409);
});

test('החלטה מאוחרת: כפול נסגר ככפול; issue שנפתח ידנית — פענוח בלבד, בלי סגירה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const orig = await post(report({ signature: { exceptionType: 'AppHang', frames: ['app.so+0x60'] } }), { config: { ...config, triageSecret: null } });
  const a = await post(report());
  await AppReport.updateOne({ reportId: a.body.reportId }, { $set: { 'triage.deadline': new Date(Date.now() - 1000) } });
  await sync(new Date());
  const aIssue = (await getTriageStatus(a.body.reportId)).issueNumber;
  await applyTriageDecision(a.body.reportId, decision({ verdict: 'duplicate', linkIssue: orig.body.issueNumber }), deps());
  assert.deepEqual([gh.issues.get(aIssue).state_reason, gh.issues.get(aIssue).duplicate_of], ['duplicate', orig.body.issueNumber]);

  const b = await post(report({ description: 'אחר', signature: { exceptionType: 'AppHang', frames: ['app.so+0x70'] } }));
  await forcePublishReport(b.body.reportId, deps());
  const bIssue = (await getTriageStatus(b.body.reportId)).issueNumber;
  const r = await applyTriageDecision(b.body.reportId, decision(), deps());
  assert.equal(r.status, 200);
  assert.equal(gh.issues.get(bIssue).state, 'open');
  assert.deepEqual(gh.issues.get(bIssue).assignees, []);
  assert.ok(gh.comments.some((c) => c.issue === bIssue && c.body.includes('<!-- app-report-triage -->')));
});

test('כפול עם מידע חדש: לא נפתח, והפענוח נכתב פעם אחת כתגובה בכפילות', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const orig = await post(report({ signature: { exceptionType: 'AppHang', frames: ['app.so+0x80'] } }), { config: { ...config, triageSecret: null } });
  const { body } = await post(report({ description: 'החלון קפא אחרי חיפוש' }));
  const comment = (c) => c.issue === orig.body.issueNumber && c.body.includes('<!-- app-report-triage -->');
  const failing = async (url, init = {}) => (init.method === 'POST' && String(url).endsWith('/comments') ? new Response('{}', { status: 502 }) : fetchImpl(url, init));
  const r = await applyTriageDecision(body.reportId, decision({ verdict: 'duplicate', linkIssue: orig.body.issueNumber, commentOnLink: true }), deps({ fetchImpl: failing }));
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'held');
  assert.equal(gh.comments.filter(comment).length, 0);

  // ה-cron משלים את התגובה שנכשלה, ולא כותב אותה שוב
  await sync(new Date());
  await sync(new Date());
  assert.equal(gh.issues.size, 1);
  const posted = gh.comments.filter(comment);
  assert.equal(posted.length, 1);
  assert.match(posted[0].body, /דיווח נוסף שצורף[\s\S]*החלון קפא אחרי חיפוש[\s\S]*<!-- app-report-triage -->[\s\S]*לחץ זיכרון[\s\S]*מידע חדש מדיווח נוסף · כפול/);
  const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.deepEqual([doc.issueNumber, doc.mergedIntoExisting, doc.triage.followUp.status], [orig.body.issueNumber, true, 'done']);
  assert.deepEqual(gh.issues.get(orig.body.issueNumber).assignees, []);

  // בדיקה חוזרת (למשל אחרי תשובת המדווח) כותבת פענוח חדש; בדיקה חוזרת בלי מידע חדש — לא
  assert.equal(await requestRetriage(body.reportId, deps()), true);
  assert.equal((await AppReport.findOne({ reportId: body.reportId }).lean()).triage.commentOnLink, false);
  assert.equal((await getTriageMaterial(body.reportId)).triage.linkedIssue, orig.body.issueNumber);
  assert.equal((await AppReport.findOne({ reportId: body.reportId }).lean()).triage.linkedIssueRepo, 'Otzaria/otzaria');
  await applyTriageDecision(body.reportId, decision({ verdict: 'duplicate', summary: 'המדווח השיב.', linkIssue: orig.body.issueNumber, commentOnLink: true, runs: 2 }), deps());
  assert.equal(await requestRetriage(body.reportId, deps()), true);
  await applyTriageDecision(body.reportId, decision({ verdict: 'duplicate', linkIssue: orig.body.issueNumber, runs: 3 }), deps());
  await sync(new Date());
  assert.deepEqual(gh.comments.filter(comment).map((c) => /המדווח השיב/.test(c.body)), [false, true]);
  // הדיווח עצמו פורסם פעם אחת, לא בכל סבב
  assert.equal(gh.comments.filter((c) => c.body.includes(`<!-- app-report: ${body.reportId} -->`)).length, 1);

  const other = await post(report({ description: 'אחר' }));
  for (const bad of [{ commentOnLink: true }, { commentOnLink: 'yes', linkIssue: 3 }]) {
    assert.equal((await applyTriageDecision(other.body.reportId, decision({ verdict: 'duplicate', ...bad }), deps())).status, 422);
  }
});

test('כפול עם מידע חדש וגדר קוד בתיאור: הדיווח בתגובה נפרדת לפני הפענוח', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const orig = await post(report({ signature: { exceptionType: 'AppHang', frames: ['app.so+0x90'] } }), { config: { ...config, triageSecret: null } });
  const { body } = await post(report({ description: 'נתקע כאן:\n```\nקוד' }));
  await applyTriageDecision(body.reportId, decision({ verdict: 'duplicate', linkIssue: orig.body.issueNumber, commentOnLink: true }), deps());
  const posted = gh.comments.filter((c) => c.issue === orig.body.issueNumber).map((c) => c.body);
  assert.equal(posted.length, 2);
  assert.ok(posted[0].includes(`<!-- app-report: ${body.reportId} -->`) && !posted[0].includes('<!-- app-report-triage -->'));
  assert.match(posted[1], /^<!-- app-report-triage -->[\s\S]*לחץ זיכרון/);
});

test('כפול עם < בכותרת והפענוח נכשל: ה-cron משלים רק את הפענוח, והדיווח לא נכתב שוב', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const orig = await post(report({ signature: { exceptionType: 'AppHang', frames: ['app.so+0xa0'] } }), { config: { ...config, triageSecret: null } });
  const { body } = await post(report({ title: 'נתקע <div>', description: 'פרטים' }));
  let posts = 0;
  const failSecond = async (url, init = {}) => (init.method === 'POST' && String(url).endsWith('/comments') && ++posts === 2
    ? new Response('{}', { status: 502 }) : fetchImpl(url, init));
  await applyTriageDecision(body.reportId, decision({ verdict: 'duplicate', linkIssue: orig.body.issueNumber, commentOnLink: true }), deps({ fetchImpl: failSecond }));
  await sync(new Date());
  const posted = gh.comments.filter((c) => c.issue === orig.body.issueNumber).map((c) => c.body);
  assert.equal(posted.length, 2);
  assert.equal(posted.filter((b) => b.includes(`<!-- app-report: ${body.reportId} -->`)).length, 1);
  assert.ok(!posted[0].includes('<!-- app-report-triage -->'));
  assert.match(posted[1], /^<!-- app-report-triage -->/);
});

test('GitHub נכשל בפתיחה: ה-cron פותח עם הפענוח בגוף ה-issue, בלי תגובה נוספת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  const failing = async (url, init = {}) => (init.method === 'POST' && String(url).endsWith('/issues') ? new Response('{}', { status: 502 }) : fetchImpl(url, init));
  const r = await applyTriageDecision(body.reportId, decision({ action: 'open', verdict: 'needs_human', confidence: 'medium' }), deps({ fetchImpl: failing }));
  assert.equal(r.body.issueNumber, null);
  assert.equal(gh.issues.size, 0);
  await sync(new Date());
  const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.triage.followUp.status, 'done');
  assert.match(gh.issues.get(doc.issueNumber).body, /<!-- app-report-triage -->[\s\S]*לחץ זיכרון/);
  assert.deepEqual(gh.issues.get(doc.issueNumber).assignees, ['palmoni5']);
  assert.equal(gh.comments.length, 0);
});

test('פוסט שיחרוג ממגבלת האורך של GitHub: הפענוח בתגובה נפרדת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report({ description: '-->'.repeat(3333), stepsToReproduce: '-->'.repeat(1666) }));
  await applyTriageDecision(body.reportId, decision({ action: 'open', verdict: 'needs_human', summary: '<!--'.repeat(5000) }), deps());
  const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  const issueBody = gh.issues.get(doc.issueNumber).body;
  assert.ok(issueBody.length <= 65536);
  assert.doesNotMatch(issueBody, /<!-- app-report-triage -->/);
  assert.equal(gh.comments.filter((c) => c.body.includes('<!-- app-report-triage -->')).length, 1);
  assert.equal(doc.triage.followUp.status, 'done');
});

test('GitHub נכשל בשיוך אחרי הפתיחה: ה-cron משלים, בלי פענוח כפול', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  const failing = async (url, init = {}) => (String(url).includes('/assignees') ? new Response('{}', { status: 502 }) : fetchImpl(url, init));
  const r = await applyTriageDecision(body.reportId, decision({ action: 'open', verdict: 'needs_human', confidence: 'medium' }), deps({ fetchImpl: failing }));
  assert.equal(r.body.issueNumber, 100);
  assert.equal((await AppReport.findOne({ reportId: body.reportId }).lean()).triage.followUp.status, 'pending');
  await sync(new Date());
  assert.equal((await AppReport.findOne({ reportId: body.reportId }).lean()).triage.followUp.status, 'done');
  assert.deepEqual(gh.issues.get(100).assignees, ['palmoni5']);
  assert.match(gh.issues.get(100).body, /<!-- app-report-triage -->/);
  assert.equal(gh.comments.filter((c) => c.body.includes('<!-- app-report-triage -->')).length, 0);
});

test('שאלות למדווח: מייל עם כתובת מענה; התשובה מפעילה בדיקה חוזרת ומתפרסמת רק כשנפתח', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  const r = await applyTriageDecision(body.reportId, decision({
    verdict: 'ask_reporter', confidence: 'medium', questions: ['מה עשית כשהתוכנה נתקעה?'], awaitingReply: true,
  }), deps());
  assert.equal(r.body.questionsSent, true);
  assert.equal(contactMails.length, 1);
  assert.match(contactMails[0].message, /מה עשית כשהתוכנה נתקעה\?/);
  assert.match(contactMails[0].replyTo, /^reply\+[0-9a-f]{40}@reply\.otzaria\.org$/);
  assert.equal(contactMails[0].to, 'reporter@example.com');

  const reply = await ingestInboundReply({
    to: contactMails[0].replyTo, from: 'reporter@example.com', subject: 'Re', messageId: '<a@x>', text: 'פתחתי ספר גדול.', headers: {}, attachments: 0,
  }, { ...deps(), saveFile, deleteFile });
  assert.equal(reply.body.status, 'stored');
  let doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.contactLog.at(-1).issueComment, 'triage');
  assert.equal(doc.triage.state, 'pending');
  assert.equal(doc.triage.runs, 2);
  assert.equal(doc.issuePending, true);
  assert.equal(dispatches.length, 2);
  assert.equal(gh.comments.length, 0);

  const open = await applyTriageDecision(body.reportId, decision({ action: 'open', verdict: 'needs_human', confidence: 'medium', runs: 2 }), deps());
  assert.equal(open.body.issueNumber, 100);
  await sync(new Date());
  doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.contactLog.at(-1).issueComment, 'posted');
  assert.ok(gh.comments.some((c) => c.body.includes('פתחתי ספר גדול.')));
});

test('תשובה מכתובת אחרת: מפעילה בדיקה חוזרת ומגיעה לשירות, אבל לא מתפרסמת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision({
    verdict: 'ask_reporter', confidence: 'medium', questions: ['איפה הספרייה?'], awaitingReply: true,
  }), deps());
  await ingestInboundReply({
    to: contactMails[0].replyTo, from: 'other@example.com', subject: 'Re', messageId: '<o@x>', text: 'כונן חיצוני', headers: {}, attachments: 0,
  }, { ...deps(), saveFile, deleteFile });
  let doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.contactLog.at(-1).issueComment, 'held');
  assert.deepEqual([doc.triage.state, doc.triage.runs, dispatches.length], ['pending', 2, 2]);

  const m = await getTriageMaterial(body.reportId);
  assert.deepEqual(m.contactLog.map((c) => [c.direction, c.fromReporter]), [['out', undefined], ['in', false]]);
  assert.equal(m.contactLog[1].message, 'כונן חיצוני');
  assert.equal(JSON.stringify(m).includes('other@example.com'), false);

  await applyTriageDecision(body.reportId, decision({ action: 'open', verdict: 'needs_human', confidence: 'medium', runs: 2 }), deps());
  await sync(new Date());
  doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.contactLog.at(-1).issueComment, 'held');
  assert.equal(gh.comments.some((c) => c.body.includes('כונן חיצוני')), false);
});

test('תשובה מכתובת אחרת על דיווח שלא ממתין לתשובה: נשמרת בלי בדיקה חוזרת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  // שאלה אגב, בלי המתנה לתשובה
  await applyTriageDecision(body.reportId, decision({ verdict: 'external', questions: ['איזה כונן?'] }), deps());
  await ingestInboundReply({
    to: contactMails[0].replyTo, from: 'other@example.com', subject: 'Re', messageId: '<n@x>', text: 'שלום', headers: {}, attachments: 0,
  }, { ...deps(), saveFile, deleteFile });
  const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.deepEqual([doc.triage.state, doc.triage.runs, doc.contactLog.at(-1).issueComment], ['held', 1, 'held']);
});

for (const awaitingReply of [false, true]) {
  test(`תשובה מכתובת אחרת בזמן הבדיקה: החלטת המתנה ${awaitingReply} קובעת בדיקה חוזרת`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const { body } = await post(report());
    await applyTriageDecision(body.reportId, decision({ questions: ['איזה כונן?'] }), deps());
    const to = contactMails[0].replyTo;
    await ingestInboundReply({
      to, from: 'reporter@example.com', subject: 'Re', messageId: '<first@x>', text: 'כונן חיצוני', headers: {}, attachments: 0,
    }, { ...deps(), saveFile, deleteFile });
    const pending = await AppReport.findOne({ reportId: body.reportId }).lean();
    assert.equal(pending.triage.awaitingReply, false);
    await ingestInboundReply({
      to, from: 'other@example.com', subject: 'Re', messageId: '<during@x>', text: 'עוד פרט', headers: {}, attachments: 0,
    }, { ...deps({ now: new Date(pending.triage.requestedAt.getTime() + 1) }), saveFile, deleteFile });
    const result = await applyTriageDecision(body.reportId, decision({
      runs: 2, awaitingReply, ...(awaitingReply ? { questions: ['מתי?'] } : {}),
    }), deps());
    const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
    assert.equal(result.body.retriage, awaitingReply);
    assert.deepEqual([doc.triage.state, doc.triage.runs], awaitingReply ? ['pending', 3] : ['held', 2]);
    assert.equal(doc.contactLog.filter((c) => c.direction === 'in').at(-1).issueComment, 'held');
    assert.equal(gh.comments.length, 0);
  });
}

const foreign = (messageId, text) => ({
  to: contactMails.at(-1).replyTo, from: 'other@example.com', subject: 'Re', messageId, text, headers: {}, attachments: 0,
});

test('תשובה זרה: לא נחשפת לשירות אם הגיעה לפני השאלה האחרונה או כשאין שאלה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision({ questions: ['איפה?'] }), deps());
  const to = contactMails[0].replyTo;
  await AppReport.updateOne({ reportId: body.reportId }, { $push: { contactLog: { direction: 'in', message: 'לפני', sentAt: new Date(), issueComment: 'held', fromEmail: 'o@example.com' } } });
  await AppReport.updateOne({ reportId: body.reportId }, { $push: { contactLog: { direction: 'out', message: 'שאלה חדשה', sentAt: new Date() } } });
  let m = await getTriageMaterial(body.reportId);
  assert.deepEqual(m.contactLog.map((c) => c.message).includes('לפני'), false);
  await ingestInboundReply({ ...foreign('<after@x>', 'אחרי'), to }, { ...deps(), saveFile, deleteFile });
  m = await getTriageMaterial(body.reportId);
  assert.deepEqual(m.contactLog.filter((c) => c.direction === 'in').map((c) => c.message), ['אחרי']);
  // בלי שאלה כלל
  await AppReport.updateOne({ reportId: body.reportId }, { $set: { contactLog: [{ direction: 'in', message: 'יתומה', sentAt: new Date(), issueComment: 'held' }] } });
  m = await getTriageMaterial(body.reportId);
  assert.deepEqual(m.contactLog, []);
});

test('תשובות זרות בחומר: עד 3 אחרונות והודעה מקוצרת ל-2000 תווים', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision({ questions: ['איפה?'] }), deps());
  const base = Date.now() + 1000;
  const ins = [1, 2, 3, 4, 5].map((i) => ({
    direction: 'in', message: i === 5 ? 'x'.repeat(5000) : `זרה ${i}`, sentAt: new Date(base + i), issueComment: 'held',
  }));
  await AppReport.updateOne({ reportId: body.reportId }, { $push: { contactLog: { $each: ins } } });
  const m = await getTriageMaterial(body.reportId);
  const inbound = m.contactLog.filter((c) => c.direction === 'in');
  assert.deepEqual(inbound.slice(0, 2).map((c) => c.message), ['זרה 3', 'זרה 4']);
  assert.equal(inbound.length, 3);
  assert.equal(inbound[2].message.length, 2000);
});

test('תשובה זרה שנייה על אותה שאלה: נשמרת בלי בדיקה חוזרת (הראשונה מפעילה)', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision({
    verdict: 'ask_reporter', confidence: 'medium', questions: ['איפה?'], awaitingReply: true,
  }), deps());
  await ingestInboundReply(foreign('<f1@x>', 'ראשונה'), { ...deps(), saveFile, deleteFile });
  let doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.deepEqual([doc.triage.state, doc.triage.runs], ['pending', 2]);
  // הבדיקה החוזרת מחליטה להמשיך להמתין בלי לשלוח שאלה חדשה: ההחלטה נשמרת כ-held
  await AppReport.updateOne({ reportId: body.reportId }, { $set: { 'triage.state': 'held', 'triage.awaitingReply': true } });
  const dispatched = dispatches.length;
  await ingestInboundReply(foreign('<f2@x>', 'שנייה'), { ...deps(), saveFile, deleteFile });
  doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.deepEqual([doc.triage.state, doc.triage.runs, dispatches.length, doc.contactLog.at(-1).issueComment], ['held', 2, dispatched, 'held']);
});

test('תשובה זרה שנייה בזמן הבדיקה: answeredMeanwhile לא מפעיל בדיקה חוזרת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision({ questions: ['איזה כונן?'] }), deps());
  const to = contactMails[0].replyTo;
  await ingestInboundReply({
    to, from: 'reporter@example.com', subject: 'Re', messageId: '<r@x>', text: 'כונן', headers: {}, attachments: 0,
  }, { ...deps(), saveFile, deleteFile });
  const pending = await AppReport.findOne({ reportId: body.reportId }).lean();
  const at = pending.triage.requestedAt.getTime();
  // תשובה זרה ראשונה הגיעה לפני תחילת הבדיקה הנוכחית, ושנייה בזמנה
  await AppReport.updateOne({ reportId: body.reportId }, { $push: { contactLog: { direction: 'in', message: 'ראשונה', sentAt: new Date(at - 1), issueComment: 'held' } } });
  await ingestInboundReply({ ...foreign('<second@x>', 'שנייה'), to }, { ...deps({ now: new Date(at + 1) }), saveFile, deleteFile });
  const result = await applyTriageDecision(body.reportId, decision({ runs: 2, awaitingReply: true, questions: ['מתי?'] }), deps());
  assert.equal(result.body.retriage, false);
});

test('תשובה מכתובת אחרת: המתנה שבוטלה בזמן השמירה לא מפעילה בדיקה חוזרת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision({ questions: ['מתי?'], awaitingReply: true }), deps());
  const original = AppReport.updateOne;
  let intercepted = false;
  AppReport.updateOne = async function (filter, update, ...args) {
    if (!intercepted && update.$push?.contactLog?.issueComment === 'held') {
      intercepted = true;
      await requestRetriage(body.reportId, deps());
      await applyTriageDecision(body.reportId, decision({ runs: 2 }), deps());
    }
    return original.call(this, filter, update, ...args);
  };
  try {
    await ingestInboundReply({
      to: contactMails[0].replyTo, from: 'other@example.com', subject: 'Re', messageId: '<cancelled@x>', text: 'עוד פרט', headers: {}, attachments: 0,
    }, { ...deps(), saveFile, deleteFile });
  } finally {
    AppReport.updateOne = original;
  }
  const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.deepEqual([doc.triage.state, doc.triage.runs, doc.contactLog.at(-1).issueComment], ['held', 2, 'held']);
});

test('תשובה שהגיעה בזמן הבדיקה: hold מבקש בדיקה חוזרת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision({ verdict: 'ask_reporter', confidence: 'medium', questions: ['מתי?'], awaitingReply: true }), deps());
  const to = contactMails[0].replyTo;
  await ingestInboundReply({ to, from: 'reporter@example.com', subject: 'Re', messageId: '<1@x>', text: 'אתמול', headers: {}, attachments: 0 },
    { ...deps(), saveFile, deleteFile });
  // תשובה נוספת בזמן הבדיקה החוזרת
  await new Promise((r) => setTimeout(r, 5));
  await ingestInboundReply({ to, from: 'reporter@example.com', subject: 'Re', messageId: '<2@x>', text: 'ושוב היום', headers: {}, attachments: 0 },
    { ...deps(), saveFile, deleteFile });
  const r = await applyTriageDecision(body.reportId, decision({ verdict: 'no_info', runs: 2 }), deps());
  assert.equal(r.body.retriage, true);
  assert.equal((await getTriageStatus(body.reportId)).state, 'pending');
});

test('ולידציה, ונתיבי השירות: סוד חסר/שגוי, החלטה שגויה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  assert.equal((await applyTriageDecision(body.reportId, decision({ verdict: 'maybe' }), deps())).status, 422);
  assert.equal((await applyTriageDecision(body.reportId, decision({ action: 'open', linkIssue: 3 }), deps())).status, 422);
  assert.equal((await applyTriageDecision(body.reportId, decision({ awaitingReply: true }), deps())).status, 422);
  assert.equal((await applyTriageDecision('missing', decision(), deps())).status, 404);

  const req = (auth, payload) => new Request('http://localhost/api/app-reports/triage/x', {
    method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  const handlerDeps = { config, connectDB: async () => {}, fetchImpl, sendContactMail };
  assert.equal((await handleTriageDecisionPost(req('Bearer nope', decision()), body.reportId, handlerDeps)).status, 401);
  assert.equal((await handleTriageDecisionPost(req('Bearer triage-secret', decision()), body.reportId, { ...handlerDeps, config: { ...config, triageSecret: null } })).status, 503);
  const ok = await handleTriageDecisionPost(req('Bearer triage-secret', decision()), body.reportId, handlerDeps);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).state, 'held');
  const queue = await handleTriageQueueGet(new Request('http://localhost/api/app-reports/triage', { headers: { authorization: 'Bearer triage-secret' } }), handlerDeps);
  assert.deepEqual(await queue.json(), { items: [], late: [] });
});

test('תשובה בזמן ההמתנה ופתיחה ב-timeout: התשובה מתפרסמת, והדיווח מופיע לשירות כמאוחר', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision({ verdict: 'ask_reporter', confidence: 'medium', questions: ['מתי?'], awaitingReply: true }), deps());
  await ingestInboundReply({ to: contactMails[0].replyTo, from: 'reporter@example.com', subject: 'Re', messageId: '<t@x>', text: 'בבוקר', headers: {}, attachments: 0 },
    { ...deps(), saveFile, deleteFile });
  // השירות לא עונה על הבדיקה החוזרת
  await AppReport.updateOne({ reportId: body.reportId }, { $set: { 'triage.deadline': new Date(Date.now() - 1000) } });
  await sync(new Date());
  const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.triage.state, 'timeout');
  assert.equal(doc.contactLog.at(-1).issueComment, 'posted');
  assert.ok(gh.comments.some((c) => c.body.includes('בבוקר')));
  assert.deepEqual((await listTriageQueue()).late, [{ reportId: body.reportId, issueNumber: doc.issueNumber, issueRepo: 'Otzaria/otzaria', merged: false }]);
});

test('ממתינים לתשובה רק כשאפשר לשאול: בלי כתובת מענה, או כשהמייל נכשל — נפתח', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const ask = decision({ verdict: 'ask_reporter', confidence: 'medium', questions: ['מתי?'], awaitingReply: true });
  const a = await post(report());
  const r1 = await applyTriageDecision(a.body.reportId, ask, deps({ config: { ...config, replyDomain: null } }));
  assert.equal(r1.body.state, 'opened');
  assert.ok(r1.body.issueNumber);

  const b = await post(report({ signature: { exceptionType: 'AppHang', frames: ['app.so+0x30'] } }));
  const r2 = await applyTriageDecision(b.body.reportId, ask, deps({ sendContactMail: async () => ({ sent: false, reason: 'smtp' }) }));
  assert.equal(r2.body.state, 'opened');
  assert.ok(r2.body.issueNumber);
  assert.equal(r2.body.questionsSent, false);
});

test('דיווח שלא נפתח ומקושר לכפילות אינו בסיס לאיחוד: דיווח שהוחלט לפתוח נפתח', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const first = await post(report({ signature: { exceptionType: 'AppHang', frames: ['app.so+0x40'] } }), { config: { ...config, triageSecret: null } });
  gh.setState(first.body.issueNumber, 'closed', 'completed');
  // דיווח אחר עם חתימה חדשה, שהשירות קישר בטעות ל-issue הסגור
  const held = await post(report({ signature: { exceptionType: 'AppHang', frames: ['app.so+0x50'] } }));
  await applyTriageDecision(held.body.reportId, decision({ verdict: 'fixed', linkIssue: first.body.issueNumber }), deps());
  const next = await post(report({ description: 'שוב', signature: { exceptionType: 'AppHang', frames: ['app.so+0x50'] } }));
  const r = await applyTriageDecision(next.body.reportId, decision({ action: 'open', verdict: 'needs_human', confidence: 'medium' }), deps());
  assert.equal(r.body.merged, false, JSON.stringify(r));
  assert.notEqual(r.body.issueNumber, first.body.issueNumber);
});

test('מפתח ההערה: ברירת מחדל מפתח הספרייה; מפתח משלו גובר; off מכבה', () => {
  const base = { DICTA_LIBRARY_GITHUB_TOKEN: 'library', APP_REPORTS_TRIAGE_SECRET: 's' };
  assert.equal(getAppReportsConfig(base).triageDispatchToken, 'library');
  assert.equal(getAppReportsConfig({ ...base, APP_REPORTS_TRIAGE_DISPATCH_TOKEN: 'own' }).triageDispatchToken, 'own');
  assert.equal(getAppReportsConfig({ ...base, APP_REPORTS_TRIAGE_DISPATCH_TOKEN: 'off' }).triageDispatchToken, null);
});

test('חומר הבדיקה: שדות, התכתבות וקבצים דרך הנתיב — בלי מייל ובלי dump', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report({ description: 'נתקע בגלילה' }));
  const auth = (url) => new Request(url, { headers: { authorization: 'Bearer triage-secret' } });
  const hdeps = { config, connectDB: async () => {}, readFile: async (id) => files.get(String(id)) };
  const res = await handleTriageMaterialGet(auth('http://localhost/x'), body.reportId, hdeps);
  assert.equal(res.status, 200);
  const m = await res.json();
  assert.equal(m.description, 'נתקע בגלילה');
  assert.equal(m.canContact, true);
  assert.deepEqual(m.triage, { state: 'pending', runs: 1, lateDecidedAt: null, linkedIssue: null });
  assert.deepEqual(m.files, { errors: true, diagnostics: true, images: 0, minidump: false });
  assert.equal(JSON.stringify(m).includes('reporter@example.com'), false);

  const errors = await handleTriageFileGet(auth('http://localhost/x'), body.reportId, 'errors', hdeps);
  assert.equal(errors.status, 200);
  assert.equal(await errors.text(), '=== App hang');
  assert.equal((await handleTriageFileGet(auth('http://localhost/x'), body.reportId, 'minidump', hdeps)).status, 404);
  assert.equal((await handleTriageFileGet(new Request('http://localhost/x'), body.reportId, 'errors', hdeps)).status, 401);
  assert.equal((await handleTriageMaterialGet(auth('http://localhost/x'), 'missing', hdeps)).status, 404);

  // dump קיים: החומר אומר זאת, אבל הקובץ עצמו לא מוגש
  await AppReport.updateOne({ reportId: body.reportId }, { $set: { 'fileIds.minidump': { gridfsId: 'aaaaaaaaaaaaaaaaaaaaaaaa' } } });
  files.set('aaaaaaaaaaaaaaaaaaaaaaaa', Buffer.from('MDMP'));
  const withDump = await (await handleTriageMaterialGet(auth('http://localhost/x'), body.reportId, hdeps)).json();
  assert.equal(withDump.files.minidump, true);
  assert.equal((await handleTriageFileGet(auth('http://localhost/x'), body.reportId, 'minidump', hdeps)).status, 404);
  // התקציר מוגש רק כשה-dump קריא; 'MDMP' לבדו אינו dump
  assert.equal((await handleTriageFileGet(auth('http://localhost/x'), body.reportId, 'minidump-summary', hdeps)).status, 404);
  assert.equal((await handleTriageFileGet(new Request('http://localhost/x'), body.reportId, 'minidump-summary', hdeps)).status, 401);
});

test('החלטה מאוחרת על יוצר הכרטיס אינה סוגרת כרטיס שדיווח נוסף צורף אליו', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(report());
  await AppReport.updateOne({ reportId: a.body.reportId }, { $set: { 'triage.deadline': new Date(Date.now() - 1000) } });
  await sync(new Date());
  const issue = (await getTriageStatus(a.body.reportId)).issueNumber;
  const b = await post(report({ description: 'דיווח נוסף עם מידע מועיל' }));
  await applyTriageDecision(b.body.reportId, decision({ action: 'open', verdict: 'needs_human' }), deps());
  assert.equal((await getTriageStatus(b.body.reportId)).issueNumber, issue);
  // ההצטרפות והפענוח באותה תגובה
  const posts = gh.comments.filter((c) => c.issue === issue && c.body.includes(b.body.reportId));
  assert.equal(posts.length, 1);
  assert.match(posts[0].body, /דיווח נוסף עם אותה חתימה[\s\S]*<!-- app-report-triage -->/);
  await applyTriageDecision(a.body.reportId, decision(), deps());
  assert.equal(gh.issues.get(issue).state, 'open');
});

test('סגירה שנכשלה נבדקת שוב מול דיווחים שהצטרפו לפני ניסיון ה-cron', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(report());
  await AppReport.updateOne({ reportId: a.body.reportId }, { $set: { 'triage.deadline': new Date(Date.now() - 1000) } });
  await sync(new Date());
  const issue = (await getTriageStatus(a.body.reportId)).issueNumber;
  const failClose = (url, init = {}) => init.method === 'PATCH'
    ? Promise.resolve(new Response('{}', { status: 502 })) : fetchImpl(url, init);
  await applyTriageDecision(a.body.reportId, decision(), deps({ fetchImpl: failClose }));
  assert.equal((await AppReport.findOne({ reportId: a.body.reportId }).lean()).triage.followUp.status, 'pending');
  const b = await post(report({ description: 'הצטרף אחרי ההחלטה' }));
  await applyTriageDecision(b.body.reportId, decision({ action: 'open', verdict: 'needs_human' }), deps());
  await sync(new Date());
  assert.equal(gh.issues.get(issue).state, 'open');
  assert.equal((await AppReport.findOne({ reportId: a.body.reportId }).lean()).triage.followUp.status, 'done');
});

test('סבב החלטה: ניסיון חוזר מהסבב הקודם נדחה; החלטה עם runs עדכני מתקבלת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  const old = decision({ questions: ['מתי?'], awaitingReply: true });
  await applyTriageDecision(body.reportId, old, deps());
  await ingestInboundReply({ to: contactMails[0].replyTo, from: 'reporter@example.com', subject: 'Re', messageId: '<round@x>', text: 'מידע חדש', headers: {}, attachments: 0 }, { ...deps(), saveFile, deleteFile });
  for (const stale of [old, { ...old, runs: 1 }]) {
    const r = await applyTriageDecision(body.reportId, stale, deps());
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'stale_run');
  }
  assert.equal(contactMails.length, 1);
  assert.equal((await getTriageStatus(body.reportId)).state, 'pending');
  const current = await applyTriageDecision(body.reportId, decision({ action: 'open', runs: 2, verdict: 'needs_human' }), deps());
  assert.equal(current.status, 200);
  assert.ok(current.body.issueNumber);
  assert.equal((await applyTriageDecision(body.reportId, decision({ runs: 0 }), deps())).status, 422);
});

test('תנאי העדכון מונע מהחלטה שכבר קראה סבב ישן לדרוס סבב חדש', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  const original = AppReport.updateOne;
  let resume;
  let claimed;
  const paused = new Promise((resolve) => { claimed = resolve; });
  const release = new Promise((resolve) => { resume = resolve; });
  let intercepted = false;
  AppReport.updateOne = function (filter, ...args) {
    if (!intercepted && filter.reportId === body.reportId && filter['triage.state'] === 'pending') {
      intercepted = true;
      claimed();
      return release.then(() => original.call(this, filter, ...args));
    }
    return original.call(this, filter, ...args);
  };
  let slow;
  try {
    slow = applyTriageDecision(body.reportId, decision({ runs: 1 }), deps());
    await paused;
    await applyTriageDecision(body.reportId, decision({ runs: 1 }), deps());
    await requestRetriage(body.reportId, deps());
    resume();
    assert.equal((await slow).status, 409);
    assert.equal((await getTriageStatus(body.reportId)).state, 'pending');
    assert.equal((await AppReport.findOne({ reportId: body.reportId }).lean()).triage.runs, 2);
  } finally {
    resume();
    if (slow) await slow;
    AppReport.updateOne = original;
  }
});

test('כשל זמני ביצירת טוקן המענה פותח במקום להשאיר held בלי מייל', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  const original = AppReport.findOneAndUpdate;
  AppReport.findOneAndUpdate = function (filter, ...args) {
    if (filter.replyToken) throw new Error('כשל DB זמני ביצירת טוקן');
    return original.call(this, filter, ...args);
  };
  try {
    const r = await applyTriageDecision(body.reportId, decision({ questions: ['מתי?'], awaitingReply: true }), deps());
    assert.equal(r.status, 200);
    assert.equal(r.body.state, 'opened');
    assert.ok(r.body.issueNumber);
    assert.equal(r.body.questionsSent, false);
  } finally { AppReport.findOneAndUpdate = original; }
  assert.equal(contactMails.length, 0);
  const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.triage.questionsPending, false);
  assert.equal(doc.triage.awaitingReply, false);
});

test('משלוח שנקטע אחרי שמירת ההחלטה מתחדש ב-cron אחרי תפוגת הנעילה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await AppReport.updateOne({ reportId: body.reportId }, { $set: {
    issuePending: false, 'triage.state': 'held', 'triage.decidedAt': new Date(),
    'triage.questions': ['מתי?'], 'triage.awaitingReply': true, 'triage.questionsPending': true,
    'triage.questionsLeaseUntil': later(10 * 60 * 1000),
  } });
  await sync(new Date());
  assert.equal(contactMails.length, 0);
  await AppReport.updateOne({ reportId: body.reportId }, { $set: { 'triage.questionsLeaseUntil': new Date(Date.now() - 1000) } });
  await sync(new Date());
  assert.equal(contactMails.length, 1);
  const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.triage.state, 'held');
  assert.equal(doc.triage.questionsPending, false);
  assert.ok(doc.triage.questionsSentAt);
  await sync(new Date());
  assert.equal(contactMails.length, 1);
});

test('אחרי חמש בדיקות הדיווח יוצא מהתור ונפתח; hold נוסף אינו מתקבל', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision(), deps());
  await AppReport.updateOne({ reportId: body.reportId }, { $set: { 'triage.runs': 5 } });
  await requestRetriage(body.reportId, deps());
  assert.equal((await AppReport.findOne({ reportId: body.reportId }).lean()).triage.state, 'opened');
  assert.equal((await listTriageQueue()).items.length, 0);
  assert.equal((await applyTriageDecision(body.reportId, decision({ runs: 6 }), deps())).status, 409);
  await sync(new Date());
  assert.equal(gh.issues.size, 1);
});

test('החלטת open ופתיחה ידנית גוברות על צירוף שקט לכרטיס סגור', async (t) => {
  if (db.skip) return t.skip(db.skip);
  for (const manual of [false, true]) {
    const signature = { exceptionType: 'AppHang', frames: [manual ? 'app.so+0x91' : 'app.so+0x90'] };
    const first = await post(report({ signature }), { config: { ...config, triageSecret: null } });
    gh.setState(first.body.issueNumber, 'closed', 'completed');
    await sync(new Date());
    const next = await post(report({ signature, description: 'מידע שמחייב פתיחה' }));
    const opened = manual ? await forcePublishReport(next.body.reportId, deps())
      : await applyTriageDecision(next.body.reportId, decision({ action: 'open', verdict: 'needs_human' }), deps());
    assert.notEqual(opened.body.issueNumber, first.body.issueNumber);
    assert.equal(gh.issues.get(opened.body.issueNumber).state, 'open');
    assert.equal((await AppReport.findOne({ reportId: next.body.reportId }).lean()).suppressedAfterClose, false);
  }
});

test('פענוח בתגובה ה-101 אינו מוכפל בניסיון חוזר אחרי כשל שיוך', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await AppReport.updateOne({ reportId: body.reportId }, { $set: { 'triage.deadline': new Date(Date.now() - 1000) } });
  await sync(new Date());
  const issue = (await getTriageStatus(body.reportId)).issueNumber;
  for (let i = 0; i < 100; i++) gh.comments.push({ id: i + 1, issue, body: `תגובה ${i}`, created_at: new Date().toISOString() });
  const failAssign = (url, init = {}) => String(url).includes('/assignees')
    ? Promise.resolve(new Response('{}', { status: 502 })) : fetchImpl(url, init);
  await applyTriageDecision(body.reportId, decision({ action: 'open', verdict: 'needs_human' }), deps({ fetchImpl: failAssign }));
  assert.equal(gh.comments.length, 101);
  await sync(new Date());
  assert.equal(gh.comments.length, 101);
  assert.equal((await AppReport.findOne({ reportId: body.reportId }).lean()).triage.followUp.status, 'done');
});

test('חידוש משלוח שכבר נרשם בהיסטוריה אינו שולח את המייל שוב', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision({ questions: ['מתי?'], awaitingReply: true }), deps());
  await AppReport.updateOne({ reportId: body.reportId }, { $set: { 'triage.questionsPending': true } });
  await sync(new Date());
  assert.equal(contactMails.length, 1);
  assert.equal((await AppReport.findOne({ reportId: body.reportId }).lean()).contactLog.length, 1);
  await requestRetriage(body.reportId, deps());
  const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.triage.questionsPending, false);
  assert.equal(doc.triage.questionsSentAt, null);
  assert.equal(doc.triage.questionsLeaseUntil, null);
});

test('פתיחה מפורשת מצטרפת לכרטיס שנפתח מחדש ב-GitHub גם אם המטמון עדיין סגור', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const first = await post(report(), { config: { ...config, triageSecret: null } });
  gh.setState(first.body.issueNumber, 'closed', 'completed');
  await sync(new Date());
  gh.setState(first.body.issueNumber, 'open');
  const next = await post(report({ description: 'אחרי פתיחה מחדש' }));
  const r = await applyTriageDecision(next.body.reportId, decision({ action: 'open', verdict: 'needs_human' }), deps());
  assert.equal(r.body.issueNumber, first.body.issueNumber);
  assert.equal(gh.issues.size, 1);
  assert.equal(gh.issues.get(r.body.issueNumber).state, 'open');
});

test('משלוח שאלות שחודש ב-cron לדיווח שלא נפתח ומקושר לכפילות: בלי תגובה בכרטיס של הכפילות', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const orig = await post(report({ signature: { exceptionType: 'AppHang', frames: ['app.so+0xa0'] } }), { config: { ...config, triageSecret: null } });
  const { body } = await post(report());
  // ההחלטה נשמרה, אבל המשלוח נקטע לפני שהתחיל
  await applyTriageDecision(body.reportId, decision({ verdict: 'duplicate', linkIssue: orig.body.issueNumber }), deps({ sendContactMail: undefined }));
  await AppReport.updateOne({ reportId: body.reportId }, { $set: {
    'triage.questions': ['מתי?'], 'triage.questionsPending': true, 'triage.questionsLeaseUntil': null, 'triage.questionsSentAt': null,
  } });
  await sync(new Date());
  assert.equal(contactMails.length, 1);
  assert.equal(gh.comments.filter((c) => c.issue === orig.body.issueNumber).length, 0);
});

test('תגובת פענוח: תווי כיוון ותמונות מנוטרלים, וקישורים והפניות נשארים קריאים', () => {
  const body = triageComment('r1', {
    summary: 'א\u202eב @user ![x](https://evil.example/p.png) ראו [PR](https://github.com/o/r/pull/5) ו-#123 <!-- app-report-triage-report: r2 -->',
    verdict: 'fixed', confidence: 'high', note: 'ה\u2066ערה',
  });
  assert.doesNotMatch(body, /[\u202a-\u202e\u2066-\u2069]/);
  assert.doesNotMatch(body, /!\[/);
  assert.match(body, /@\u200buser/);
  assert.match(body, /\[PR\]\(https:\/\/github\.com\/o\/r\/pull\/5\) ו-#123/);
  assert.equal(body.split('<!-- app-report-triage-report:').length, 2);
});

test('דיווח ידני: נבדק רק עם APP_REPORTS_TRIAGE_MANUAL; open מוסיף את תגיות התחום, בלי שיוך', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const manual = { type: 'suggestion', trigger: 'manual', description: 'להוסיף מסנן בחיפוש', signature: null };
  const direct = await post(report(manual));
  assert.ok(direct.body.issueNumber);
  assert.equal(dispatches.length, 0);

  const withManual = { ...config, triageManual: true };
  // תיאור אחר: דיווח זהה בחלון השליחה החוזרת מוחזר כשליחה חוזרת של הראשון
  const { body } = await post(report({ ...manual, description: 'להוסיף מסנן לפי דור' }), { config: withManual });
  assert.equal(body.issueNumber, null);
  assert.equal(body.issuePending, true);
  assert.equal(dispatches.length, 1);
  const r = await applyTriageDecision(body.reportId, decision({
    action: 'open', verdict: 'needs_human', confidence: 'medium', labels: ['search', 'area:settings'],
  }), deps({ config: withManual }));
  assert.equal(r.status, 200);
  const issue = gh.issues.get(r.body.issueNumber);
  assert.deepEqual(issue.labels.filter((l) => ['search', 'area:settings'].includes(l)), ['search', 'area:settings']);
  assert.deepEqual(issue.assignees, []);
});

test('דיווח ידני עם התגית linker: משויך לאחראי על הקישורים', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const withManual = { ...config, triageManual: true, triageLabelAssignees: { linker: 'linker-owner' } };
  const { body } = await post(report({ type: 'suggestion', trigger: 'manual', description: 'חסר קישור למפרש', signature: null }), { config: withManual });
  const r = await applyTriageDecision(body.reportId, decision({
    action: 'open', verdict: 'needs_human', confidence: 'medium', labels: ['linker', 'area:reader'],
  }), deps({ config: withManual }));
  assert.equal(r.status, 200);
  const issue = gh.issues.get(r.body.issueNumber);
  assert.ok(issue.labels.includes('linker'));
  assert.deepEqual(issue.assignees, ['linker-owner']);
});

for (const [status, message] of [[403, 'API rate limit exceeded'], [422, 'Validation failed, or the endpoint has been spammed'], [429, 'Too many requests'], [502, 'Temporary failure']]) {
  test(`שיוך לתגית: כשל זמני ${status} מושלם ב-cron`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const cfg = { ...config, triageManual: true };
    const { body } = await post(report({ type: 'suggestion', trigger: 'manual', description: 'חסר קישור למפרש', signature: null }), { config: cfg });
    const failAssign = (url, init) => String(url).endsWith('/assignees')
      ? Promise.resolve(new Response(JSON.stringify({ message }), { status })) : fetchImpl(url, init);
    const r = await applyTriageDecision(body.reportId, decision({ action: 'open', verdict: 'needs_human', labels: ['linker'] }), deps({ config: cfg, fetchImpl: failAssign }));
    assert.equal((await AppReport.findOne({ reportId: body.reportId }).lean()).triage.followUp.status, 'pending');
    await runAppReportsSync(deps({ config: cfg, now: new Date() }));
    const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
    assert.equal(doc.triage.followUp.status, 'done');
    assert.equal(doc.triage.followUp.error, null);
    assert.deepEqual(gh.issues.get(r.body.issueNumber).assignees, ['Y-PLONI']);
    assert.ok(gh.issues.get(r.body.issueNumber).labels.includes('linker'));
  });
}

for (const [status, message] of [[422, 'Validation Failed'], [403, 'Resource not accessible by integration']]) {
  test(`אחראי לתגית שנדחה מפורשות (${status}) אינו חוסם את התגיות ואינו נשלח שוב`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const cfg = { ...config, triageManual: true };
    const { body } = await post(report({ type: 'suggestion', trigger: 'manual', description: 'חסר קישור למפרש', signature: null }), { config: cfg });
    let attempts = 0;
    const failAssign = (url, init) => {
      if (!String(url).endsWith('/assignees')) return fetchImpl(url, init);
      attempts += 1;
      return Promise.resolve(new Response(JSON.stringify({ message }), { status }));
    };
    const r = await applyTriageDecision(body.reportId, decision({ action: 'open', verdict: 'needs_human', labels: ['linker'] }), deps({ config: cfg, fetchImpl: failAssign }));
    assert.equal(r.status, 200);
    await runAppReportsSync(deps({ config: cfg, fetchImpl: failAssign, now: new Date() }));
    const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
    assert.ok(gh.issues.get(r.body.issueNumber).labels.includes('linker'));
    assert.equal(doc.triage.followUp.status, 'done');
    assert.match(doc.triage.followUp.error, new RegExp(`שיוך:.*${status}`));
    assert.equal(attempts, 1);
  });
}

test('decided: לא נפתח, מקושר להחלטה, ההסבר נשלח למדווח בלי מייל סגירה נוסף; תשובה מפעילה בדיקה חוזרת', async (t) => {
  if (db.skip) return t.skip(db.skip);
  // מדווח אחר: מייל הסגירה שלו על ההחלטה הקודמת לא שייך לבדיקה
  const prior = await post(report({ type: 'suggestion', trigger: 'manual', description: 'בקשה ישנה', signature: null, reporterEmail: 'prior@example.com' }),
    { config: { ...config, triageSecret: null } });
  assert.ok(prior.body.issueNumber, JSON.stringify(prior));
  gh.setState(prior.body.issueNumber, 'closed', 'not_planned');
  const { body } = await post(report());
  const r = await applyTriageDecision(body.reportId, decision({
    verdict: 'decided', linkIssue: prior.body.issueNumber, reporterMessage: 'הצוות כבר החליט לא לשנות זאת, כי השינוי מכוון.',
    questions: ['באיזה מסך זה מפריע לך?'],
  }), deps());
  assert.equal(r.body.state, 'held');
  assert.equal(r.body.questionsSent, true);
  assert.equal(contactMails.length, 1);
  assert.match(contactMails[0].message, /השינוי מכוון/);
  // הסבר ושאלות באותו מייל
  assert.match(contactMails[0].message, /באיזה מסך זה מפריע לך\?/);
  let doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.issueNumber, prior.body.issueNumber);
  assert.ok(doc.notifiedClosedAt);
  assert.equal(doc.contactLog.at(-1).message, contactMails[0].message);

  await sync(new Date());
  assert.equal(mails.filter((m) => m.to === 'reporter@example.com').length, 0);
  assert.equal(gh.comments.length, 0);

  const reply = await ingestInboundReply({
    to: contactMails[0].replyTo, from: 'reporter@example.com', subject: 'Re', messageId: '<d@x>', text: 'אבל אצלי זה מפריע בגלל X.', headers: {}, attachments: 0,
  }, { ...deps(), saveFile, deleteFile });
  assert.equal(reply.body.status, 'stored');
  doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.triage.state, 'pending');
  assert.equal(doc.triage.runs, 2);
});

test('החלטה מאוחרת: decided נסגר כ-not planned; open מוסיף תגיות', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const a = await post(report());
  const b = await post(report({ description: 'אחר', signature: { exceptionType: 'AppHang', frames: ['app.so+0x80'] } }));
  await AppReport.updateMany({ reportId: { $in: [a.body.reportId, b.body.reportId] } }, { $set: { 'triage.deadline': new Date(Date.now() - 1000) } });
  await sync(new Date());
  const aIssue = (await getTriageStatus(a.body.reportId)).issueNumber;
  const bIssue = (await getTriageStatus(b.body.reportId)).issueNumber;
  await applyTriageDecision(a.body.reportId, decision({ verdict: 'decided', linkIssue: 5 }), deps());
  assert.deepEqual([gh.issues.get(aIssue).state, gh.issues.get(aIssue).state_reason], ['closed', 'not_planned']);
  await applyTriageDecision(b.body.reportId, decision({ action: 'open', verdict: 'needs_human', labels: ['area:ui'] }), deps());
  assert.equal(gh.issues.get(bIssue).state, 'open');
  assert.ok(gh.issues.get(bIssue).labels.includes('area:ui'));
});

test('decided המקושר ל-issue פתוח: סנכרון רגיל שומר את הודעת ההסבר, ופתיחה מחדש אמיתית מאפשרת עדכון נוסף', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const prior = await post(report({ description: 'בקשה קודמת', reporterEmail: 'prior@example.com' }),
    { config: { ...config, triageSecret: null } });
  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision({
    verdict: 'decided', linkIssue: prior.body.issueNumber, reporterMessage: 'הצוות כבר דן בבקשה והחליט להשאיר את ההתנהגות.',
  }), deps());
  const explainedAt = (await AppReport.findOne({ reportId: body.reportId }).lean()).notifiedClosedAt;
  assert.ok(explainedAt);

  // המצב המקומי מתחיל ב-null, ואחר כך open. אף אחת מהקריאות אינה פתיחה מחדש אחרי סגירה.
  await sync(new Date());
  await sync(new Date());
  let doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.issueState, 'open');
  assert.deepEqual(doc.notifiedClosedAt, explainedAt);
  assert.equal(contactMails.length, 1);

  gh.setState(prior.body.issueNumber, 'closed', 'not_planned');
  await sync(new Date());
  assert.equal(mails.filter((m) => m.to === 'reporter@example.com').length, 0);
  assert.equal((await AppReport.findOne({ reportId: body.reportId }).lean()).issueState, 'closed');

  // סבב חדש באמת: closed → open → closed כן צריך לאפשר מייל סגירה נוסף, כמו לפני השינוי.
  gh.setState(prior.body.issueNumber, 'open');
  await sync(new Date());
  doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.notifiedClosedAt, null);
  gh.setState(prior.body.issueNumber, 'closed', 'completed');
  await sync(new Date());
  await sync(new Date());
  assert.equal(mails.filter((m) => m.to === 'reporter@example.com').length, 1);
  assert.equal(contactMails.length, 1);
});

test('כפילות בלי הסבר למדווח: open מאפס הודעת סגירה קודמת גם לפני בדיקת המצב הראשונה של הכפילות', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const prior = await post(report({ description: 'דיווח קודם' }), { config: { ...config, triageSecret: null } });
  gh.setState(prior.body.issueNumber, 'closed', 'completed');
  await sync(new Date());
  assert.equal(mails.length, 1);

  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision({ verdict: 'duplicate', linkIssue: prior.body.issueNumber }), deps());
  const linked = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(linked.issueState, null);
  assert.ok(linked.notifiedClosedAt);

  gh.setState(prior.body.issueNumber, 'open');
  await sync(new Date());
  assert.equal((await AppReport.findOne({ reportId: body.reportId }).lean()).notifiedClosedAt, null);
  gh.setState(prior.body.issueNumber, 'closed', 'completed');
  await sync(new Date());
  await sync(new Date());
  assert.equal(mails.length, 2);
});

test('ולידציה: תגיות והסבר למדווח', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  const bad = [
    [{ labels: ['bug'] }, 'labels'], [{ labels: ['area:a', 'area:b', 'area:c', 'area:d'] }, 'labels'],
    [{ action: 'open', verdict: 'needs_human', reporterMessage: 'x' }, 'reporterMessage'],
    [{ reporterMessage: 'x'.repeat(3001) }, 'reporterMessage'],
  ];
  for (const [over, field] of bad) {
    const r = await applyTriageDecision(body.reportId, decision(over), deps());
    assert.deepEqual([r.status, r.body.field], [422, field], JSON.stringify(over));
  }
});

test('הסבר בלי שאלות: מייל עדכון עם כתובת מענה', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  const r = await applyTriageDecision(body.reportId, decision({ verdict: 'external', reporterMessage: 'הבעיה נובעת מהמחשב.' }), deps());
  assert.equal(r.body.questionsSent, true);
  assert.deepEqual([contactMails.length, contactMails[0].subject], [1, `עדכון על הדיווח ששלחת: התוכנה לא הגיבה [${body.reportId}]`]);
  assert.match(contactMails[0].message, /הבעיה נובעת מהמחשב\./);
  assert.match(contactMails[0].replyTo, /^reply\+/);
});

for (const verdict of ['plugin_developer', 'needs_source']) {
  test(`${verdict}: לא נפתח ושולח הסבר; בהחלטה מאוחרת נסגר כ-not planned`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const { body } = await post(report());
    const r = await applyTriageDecision(body.reportId, decision({ verdict, reporterMessage: 'הסבר למדווח.' }), deps());
    assert.deepEqual([r.status, r.body.state, r.body.issueNumber, r.body.questionsSent], [200, 'held', null, true]);
    assert.equal(gh.issues.size, 0);

    const other = await post(report({ description: 'דיווח אחר' }));
    await AppReport.updateOne({ reportId: other.body.reportId }, { $set: { 'triage.deadline': new Date(Date.now() - 1000) } });
    await sync(new Date());
    const status = await getTriageStatus(other.body.reportId);
    const late = await applyTriageDecision(other.body.reportId, decision({ verdict }), deps());
    assert.equal(late.body.late, true);
    const issue = gh.issues.get(status.issueNumber);
    assert.deepEqual([issue.state, issue.state_reason], ['closed', 'not_planned']);
  });
}

for (const [verdict, failMail] of [
  ['fixed', async () => ({ sent: false, error: 'SMTP temporary failure' })],
  ['decided', async () => { throw new Error('SMTP connection lost'); }],
]) {
  test(`${verdict}: כשל זמני במייל ההסבר נשאר בתור ומשוחזר פעם אחת, בלי מייל סגירה נוסף`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const prior = await post(report({ description: 'דיווח קודם', reporterEmail: 'prior@example.com' }),
      { config: { ...config, triageSecret: null } });
    gh.setState(prior.body.issueNumber, 'closed', verdict === 'fixed' ? 'completed' : 'not_planned');
    const { body } = await post(report());
    const questions = verdict === 'fixed' ? ['יש מידע נוסף?'] : [];
    const r = await applyTriageDecision(body.reportId, decision({
      verdict, linkIssue: prior.body.issueNumber, reporterMessage: 'הסבר על החלטת הצוות.', questions,
    }), deps({ sendContactMail: failMail }));
    assert.equal(r.body.questionsSent, false);
    let doc = await AppReport.findOne({ reportId: body.reportId }).lean();
    assert.equal(doc.triage.state, 'held');
    assert.equal(doc.triage.questionsPending, true);
    assert.equal(doc.triage.questionsSentAt, null);
    assert.ok(doc.notifiedClosedAt);

    // כשל נוסף ב-cron אינו מוחק את המשלוח ואינו מאפשר מייל סגירה במקום ההסבר.
    await runAppReportsSync(deps({ sendContactMail: failMail, now: new Date() }));
    assert.equal(mails.filter((m) => m.to === 'reporter@example.com').length, 0);
    assert.equal((await AppReport.findOne({ reportId: body.reportId }).lean()).triage.questionsPending, true);
    await sync(new Date());
    await sync(new Date());
    doc = await AppReport.findOne({ reportId: body.reportId }).lean();
    assert.equal(doc.triage.questionsPending, false);
    assert.ok(doc.triage.questionsSentAt);
    assert.equal(doc.contactLog.length, 1);
    assert.equal(contactMails.length, 1);
    assert.match(contactMails[0].message, /הסבר על החלטת הצוות\./);
    if (questions.length) assert.match(contactMails[0].message, /יש מידע נוסף\?/);
    else assert.equal(contactMails[0].subject, `עדכון על הדיווח ששלחת: התוכנה לא הגיבה [${body.reportId}]`);
    assert.equal(mails.filter((m) => m.to === 'reporter@example.com').length, 0);
    assert.equal(gh.comments.length, 0);
  });
}

test('מייל הסבר שאי אפשר לשלוח או שנמענו נדחה אינו נשאר בתור לנצח', async (t) => {
  if (db.skip) return t.skip(db.skip);
  for (const mode of ['missing_email', 'unsubscribed', 'missing_reply_domain', 'recipient_rejected']) {
    const { body } = await post(report({ description: mode, ...(mode === 'missing_email' ? { reporterEmail: null } : {}) }));
    if (mode === 'unsubscribed') await AppReport.updateOne({ reportId: body.reportId }, { $set: { unsubscribed: true } });
    const d = deps({
      ...(mode === 'missing_reply_domain' ? { config: { ...config, replyDomain: null } } : {}),
      ...(mode === 'recipient_rejected' ? { sendContactMail: async () => ({ sent: false, reason: 'recipient_rejected' }) } : {}),
    });
    const r = await applyTriageDecision(body.reportId, decision({ reporterMessage: 'הסבר על ההחלטה.' }), d);
    assert.equal(r.body.questionsSent, false, mode);
    const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
    assert.equal(doc.triage.questionsPending, false, mode);
    assert.equal(doc.triage.state, 'held', mode);
  }
  await sync(new Date());
  assert.equal(contactMails.length, 0);
});

test('תשובת מדווח בזמן כשל במייל הסבר אינה מחזירה לתור מייל מסבב קודם', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const { body } = await post(report());
  await applyTriageDecision(body.reportId, decision({ reporterMessage: 'ההסבר הישן.' }), deps({
    sendContactMail: async () => {
      assert.equal(await requestRetriage(body.reportId, deps()), true);
      return { sent: false, error: 'SMTP failure after retriage' };
    },
  }));
  const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
  assert.equal(doc.triage.state, 'pending');
  assert.equal(doc.triage.runs, 2);
  assert.equal(doc.triage.questionsPending, false);
  assert.equal(doc.triage.questionsSentAt, null);
  assert.equal(doc.notifiedClosedAt, null);
  await sync(new Date());
  assert.equal(contactMails.length, 0);
});

for (const status of [0, 403, 422, 429, 502]) {
  test(`תגיות: כשל זמני ${status} נשאר בתור ומושלם ב-cron בלי פענוח כפול`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const { body } = await post(report());
    let attempts = 0;
    const failLabels = (url, init) => {
      if (String(url).endsWith('/labels')) {
        attempts += 1;
        if (!status) throw new Error('network unavailable');
        const message = status === 403 ? 'API rate limit exceeded'
          : status === 422 ? 'Validation failed, or the endpoint has been spammed' : 'Temporary failure';
        return Promise.resolve(new Response(JSON.stringify({ message }), { status }));
      }
      return fetchImpl(url, init);
    };
    const r = await applyTriageDecision(body.reportId, decision({
      action: 'open', verdict: 'needs_human', labels: ['search'], summary: '<details>פענוח נפרד',
    }), deps({ fetchImpl: failLabels }));
    let doc = await AppReport.findOne({ reportId: body.reportId }).lean();
    assert.equal(doc.triage.followUp.status, 'pending');
    assert.equal(attempts, 1);
    await sync(new Date());
    await sync(new Date());
    doc = await AppReport.findOne({ reportId: body.reportId }).lean();
    assert.equal(doc.triage.followUp.status, 'done');
    assert.equal(doc.triage.followUp.error, null);
    assert.deepEqual(gh.issues.get(r.body.issueNumber).labels, ['search']);
    const reportPost = gh.issues.get(r.body.issueNumber).body;
    const comments = gh.comments.filter((c) => c.body.includes('<!-- app-report-triage -->'));
    assert.equal(Number(reportPost.includes('<!-- app-report-triage -->')) + comments.length, 1);
  });
}

for (const [status, message] of [[422, 'Validation Failed'], [403, 'Resource not accessible by integration']]) {
  test(`תגית שנדחתה מפורשות (${status}) נרשמת כהערה ואינה נשלחת מחדש בכל cron`, async (t) => {
    if (db.skip) return t.skip(db.skip);
    const { body } = await post(report());
    let attempts = 0;
    const failLabels = (url, init) => {
      if (!String(url).endsWith('/labels')) return fetchImpl(url, init);
      attempts += 1;
      return Promise.resolve(new Response(JSON.stringify({ message }), { status }));
    };
    await applyTriageDecision(body.reportId, decision({ action: 'open', verdict: 'needs_human', labels: ['search'] }), deps({ fetchImpl: failLabels }));
    await runAppReportsSync(deps({ fetchImpl: failLabels, now: new Date() }));
    const doc = await AppReport.findOne({ reportId: body.reportId }).lean();
    assert.equal(doc.triage.followUp.status, 'done');
    assert.match(doc.triage.followUp.error, new RegExp(`תגיות:.*${status}`));
    assert.equal(attempts, 1);
  });
}


test('שני דיווחים עם אותה כותרת מקבלים נושאים נפרדים ותגובות נשמרות בדיווח המתאים', async (t) => {
  if (db.skip) return t.skip(db.skip);
  const ids = [];
  for (let i = 0; i < 2; i++) {
    const { body } = await post(report({ signature: { exceptionType: 'AppHang', frames: [`app.so+${i}`] } }));
    ids.push(body.reportId);
    const result = await applyTriageDecision(body.reportId, decision({
      verdict: 'ask_reporter', confidence: 'medium', questions: ['מה קרה?'], awaitingReply: true,
    }), deps());
    assert.equal(result.body.questionsSent, true);
  }
  assert.equal(contactMails.length, 2);
  assert.notEqual(contactMails[0].subject, contactMails[1].subject);
  assert.notEqual(contactMails[0].replyTo, contactMails[1].replyTo);
  for (const [i, id] of ids.entries()) {
    assert.equal(contactMails[i].subject, `שאלה קצרה על הדיווח ששלחת: התוכנה לא הגיבה [${id}]`);
    const reply = await ingestInboundReply({
      to: contactMails[i].replyTo, from: 'reporter@example.com', subject: `Re: ${contactMails[i].subject}`,
      messageId: `<unique-${i}@x>`, text: `פרטים של דיווח ${i}`, headers: {}, attachments: 0,
    }, { ...deps(), saveFile, deleteFile });
    assert.equal(reply.body.status, 'stored');
    const doc = await AppReport.findOne({ reportId: id }).lean();
    assert.equal(doc.contactLog.filter((entry) => entry.direction === 'in').length, 1);
    assert.equal(doc.contactLog.at(-1).message, `פרטים של דיווח ${i}`);
  }
});
