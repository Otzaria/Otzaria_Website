/**
 * מה שהאתר עושה עם החלטת הבדיקה האוטומטית: התור לשירות, החלת ההחלטה, ו"פתח בכל זאת" מהניהול.
 */
import AppReport from '../../models/AppReport.js';
import { storedEmailPattern } from '../validation-utils.js';
import { issueHtmlUrl } from './github.js';
import { buildOutboundComment } from './inbound.js';
import { getProduct, issueFilter, originProductOf } from './products.js';
import { summarizeMinidump } from './minidump-summary.js';
import { loadReportFile, loadReportImage, publishReport } from './service.js';
import { MAX_TRIAGE_RUNS, isSharedTriageIssue, heldRepliesAfterLastQuestion, priorLinkedIssueRepo, requestRetriage, runTriageFollowUp, unlinkedFields, validateTriageDecision } from './triage.js';
import { githubForRepo, writeToIssue } from './issue-location.js';
import { repoOf } from './transfer.js';

import { canAskTriageReporter, deliverTriageQuestions } from './triage-questions.js';

export const TRIAGE_QUEUE_LIMIT = 50;
const LATE_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

/** הדיווחים שממתינים לבדיקה, מהוותיק לחדש. */
export async function listTriageQueue(now = new Date()) {
  const items = await AppReport.find({ 'triage.state': 'pending', 'triage.runs': { $lte: MAX_TRIAGE_RUNS } })
    .select('reportId triage.requestedAt triage.deadline triage.runs')
    .sort({ 'triage.requestedAt': 1 }).limit(TRIAGE_QUEUE_LIMIT).lean();
  // נפתחו בלי החלטה (השירות לא ענה בזמן, או ידנית): ההחלטה שתגיע תוסיף פענוח ל-issue
  const late = await AppReport.find({
    'triage.state': { $in: ['timeout', 'forced'] }, 'triage.lateDecidedAt': null,
    'triage.decidedAt': { $gte: new Date(now.getTime() - LATE_WINDOW_MS) }, issueNumber: { $ne: null },
  }).select('reportId product issueNumber issueRepo mergedIntoExisting').sort({ 'triage.decidedAt': 1 }).limit(TRIAGE_QUEUE_LIMIT).lean();
  return {
    items: items.map((d) => ({
      reportId: d.reportId, requestedAt: d.triage.requestedAt, deadline: d.triage.deadline, runs: d.triage.runs || 1,
    })),
    // issueRepo: מספר issue בלי ריפו אינו מזהה (אחרי Transfer issue הוא issue אחר בריפו אחר)
    late: late.map((d) => ({ reportId: d.reportId, issueNumber: d.issueNumber, issueRepo: repoOf(d), merged: Boolean(d.mergedIntoExisting) })),
  };
}

function statusOf(doc) {
  return {
    reportId: doc.reportId,
    state: doc.triage?.state ?? null,
    issuePending: Boolean(doc.issuePending),
    issueNumber: doc.triage?.state === 'held' ? null : doc.issueNumber ?? null,
    issueRepo: doc.triage?.state === 'held' || !doc.issueNumber ? null : repoOf(doc),
    issueUrl: doc.triage?.state === 'held' ? null : doc.issueUrl ?? null,
    merged: Boolean(doc.mergedIntoExisting),
  };
}

const MAX_HELD_REPLIES = 3;
const MAX_HELD_REPLY_CHARS = 2000;

/** ההתכתבות כפי שהיא נחשפת לשירות: תשובות זרות (held) רק אחרי השאלה האחרונה, עד 3 אחרונות. */
function exposedContactLog(contactLog) {
  const log = contactLog || [];
  const { lastOut, held } = heldRepliesAfterLastQuestion(log);
  const keep = new Set(lastOut < 0 ? [] : held.slice(-MAX_HELD_REPLIES));
  return log.filter((c) => !(c.direction === 'in' && c.issueComment === 'held') || keep.has(c));
}

/**
 * חומר הבדיקה של דיווח אחד: השדות, ההתכתבות עם המדווח (תשובות רק מכתובתו) ורשימת הקבצים.
 * בלי כתובת המייל: רק אם אפשר לפנות אליו. השירות לא ניגש למסד הנתונים.
 */
export async function getTriageMaterial(reportId) {
  const doc = await AppReport.findOne({ reportId }).lean();
  if (!doc) return null;
  const t = doc.triage || {};
  return {
    // המוצר ששלח את הדיווח, גם אם ה-issue שלו הועבר מאז לריפו של מוצר אחר
    reportId: doc.reportId, product: originProductOf(doc), type: doc.type, trigger: doc.trigger, title: doc.title,
    description: doc.description || '', stepsToReproduce: doc.stepsToReproduce || '', appVersion: doc.appVersion,
    platform: doc.platform, osVersion: doc.osVersion, arch: doc.arch, libraryVersion: doc.libraryVersion || '',
    signature: doc.signature || null,
    createdAt: doc.createdAt, canContact: Boolean(doc.reporterEmail && !doc.unsubscribed),
    // בבדיקה חוזרת: ה-issue שהסבב הקודם צירף אליו, כדי שירידה בוודאות לא תפתח issue כפול
    triage: { state: t.state ?? null, runs: t.runs || 1, lateDecidedAt: t.lateDecidedAt ?? null, linkedIssue: priorLinkedIssueRepo(doc) === getProduct(originProductOf(doc)).repo ? t.linkedIssue ?? null : null },
    issueNumber: t.state === 'held' ? null : doc.issueNumber ?? null,
    issueRepo: t.state === 'held' || !doc.issueNumber ? null : repoOf(doc),
    // fromReporter: false = תשובה מכתובת אחרת; השירות רואה אותה, אבל היא לא מתפרסמת
    // תשובות זרות נחשפות רק אם הגיעו אחרי השאלה האחרונה (בלי שאלה: אף אחת), עד 3 אחרונות ובקיצור
    contactLog: exposedContactLog(doc.contactLog).map((c) => ({
      direction: c.direction || 'out', sentAt: c.sentAt, subject: c.subject || '',
      message: c.issueComment === 'held' ? (c.message || '').slice(0, MAX_HELD_REPLY_CHARS) : c.message || '',
      ...(c.direction === 'in' ? { fromReporter: c.issueComment !== 'held' } : {}),
    })),
    files: {
      errors: Boolean(doc.fileIds?.errors?.gridfsId),
      diagnostics: Boolean(doc.fileIds?.diagnostics?.gridfsId),
      images: (doc.fileIds?.images || []).length,
      // רק אם קיים: ה-dump עצמו לא מוגש לשירות
      minidump: Boolean(doc.fileIds?.minidump?.gridfsId),
    },
  };
}

/** קובץ לבדיקה: errors | diagnostics | image-<n> (מ-0) | minidump-summary. ה-dump עצמו (זיכרון התהליך) לא מוגש. */
export async function loadTriageFile(reportId, kind, readFile) {
  if (kind === 'errors' || kind === 'diagnostics') return loadReportFile(reportId, kind, readFile);
  if (kind === 'minidump-summary') {
    // ה-dump עצמו (זיכרון התהליך) לא יוצא מהאתר; השירות מקבל רק את התקציר.
    const dump = await loadReportFile(reportId, 'minidump', readFile);
    const summary = dump && summarizeMinidump(dump.buffer);
    return summary && { buffer: Buffer.from(JSON.stringify(summary)), filename: 'minidump-summary.json', contentType: 'application/json; charset=utf-8' };
  }
  const m = /^image-(\d{1,2})$/.exec(String(kind));
  return m ? loadReportImage(reportId, Number(m[1]), readFile) : null;
}

/** מצב הדיווח מבחינת השירות: issue שנפתח (גם בלי החלטתו, אחרי deadline) או "לא נפתח". */
export async function getTriageStatus(reportId) {
  const doc = await AppReport.findOne({ reportId }).select('reportId product triage issuePending issueNumber issueRepo issueUrl mergedIntoExisting').lean();
  return doc ? statusOf(doc) : null;
}

/**
 * מחיל החלטה אחת של השירות. מחזיר {status, body}.
 * 409 = הדיווח כבר לא ממתין (נפתח אחרי deadline, נפתח ידנית או הוחלט) — השירות מטפל אז ב-issue עצמו.
 * @param {{config:object, sendContactMail?:Function, githubFor?:Function, fetchImpl?:Function, now?:Date}} deps
 */
export async function applyTriageDecision(reportId, raw, deps) {
  const v = validateTriageDecision(raw);
  if (!v.ok) return { status: 422, body: { error: v.error, field: v.field } };
  const d = v.value;
  const now = deps.now || new Date();

  const doc = await AppReport.findOne({ reportId }).lean();
  if (!doc) return { status: 404, body: { error: 'Report not found' } };
  const runs = doc.triage?.runs || 1;
  // לקוח ישן מותר רק בסבב הראשון. בסבב חוזר חייבים להחזיר את runs מחומר הבדיקה.
  if ((d.runs === null && runs > 1) || (d.runs !== null && d.runs !== runs)) {
    return { status: 409, body: { error: 'stale_run', ...statusOf(doc) } };
  }
  if (runs > MAX_TRIAGE_RUNS) return { status: 409, body: { error: 'max_runs', ...statusOf(doc) } };
  if (['timeout', 'forced'].includes(doc.triage?.state) && doc.issueNumber && !doc.triage.lateDecidedAt) {
    return applyLateDecision(doc, d, deps);
  }
  if (doc.triage?.state !== 'pending' || !doc.issuePending) {
    return { status: 409, body: { error: 'not_pending', ...statusOf(doc) } };
  }
  // ממתינים לתשובה רק כשאפשר באמת לשאול ולקבל תשובה; אחרת — בספק פותחים
  if (d.awaitingReply && !canAskTriageReporter(doc, deps)) Object.assign(d, { action: 'open', awaitingReply: false });

  // הכפילות נקבעה בריפו של המוצר ששלח את הדיווח (חומר הבדיקה מוסר אותו), ו-unlinkedFields מחזיר אליו את product.
  // לכן גם הקישור והבדיקה אם המדווח כבר קיבל מייל סגירה נעשים לפיו, לא לפי product שעוקב אחרי issue שהועבר.
  const origin = originProductOf(doc);
  const decided = {
    ...doc.triage, state: d.action === 'open' ? 'opened' : 'held', decidedAt: now, verdict: d.verdict, confidence: d.confidence,
    summary: d.summary, questions: d.questions.length ? d.questions : undefined, awaitingReply: d.awaitingReply,
    linkedIssue: d.linkIssue, linkedIssueRepo: d.linkIssue ? getProduct(origin).repo : null, commentOnLink: d.commentOnLink, questionsSentAt: null, note: d.note,
    // הסבר למדווח נשלח במסלול של השאלות, רק כשהדיווח לא נפתח
    reporterMessage: d.action === 'hold' && d.reporterMessage ? d.reporterMessage : undefined,
    questionsPending: Boolean(d.questions.length || (d.action === 'hold' && d.reporterMessage)), questionsLeaseUntil: null,
    // נפתח: פענוח, שיוך ותגיות ב-issue, אחרי הפרסום. לא נפתח עם מידע חדש: הפענוח בכפילות
    followUp: d.action === 'open' ? { ...OPEN_FOLLOW_UP, labels: d.labels.length ? d.labels : undefined }
      : d.commentOnLink ? LINK_FOLLOW_UP : null,
  };
  // ה-cron אולי כבר התחיל לפרסם (deadline עבר): לא נוגעים בדיווח שבנעילה
  const claim = { reportId, 'triage.state': 'pending', 'triage.runs': doc.triage.runs, 'triage.requestedAt': doc.triage.requestedAt, issuePending: true, $or: [{ issueLeaseUntil: null }, { issueLeaseUntil: { $lt: new Date() } }] };

  if (d.action === 'open') {
    const claimed = await AppReport.updateOne(claim, { $set: { triage: decided } });
    if (!claimed.modifiedCount) return { status: 409, body: { error: 'not_pending', ...statusOf(await AppReport.findOne({ reportId }).lean()) } };
    const published = await publishReport(reportId, deps);
    await followUp(published, deps);
    const mail = await deliverTriageQuestions(reportId, deps);
    await commentQuestions(published, mail, deps);
    return { status: 200, body: { ok: true, ...statusOf(published), questionsSent: mail.sent } };
  }

  const link = d.linkIssue
    ? {
      issueNumber: d.linkIssue, issueUrl: issueHtmlUrl(getProduct(origin).repo, d.linkIssue), mergedIntoExisting: true,
      // בדיקת המצב הבאה (null קודם בתור) מעדכנת את מצב הכפילות ושולחת מייל סגירה אם היא סגורה
      issueCheckedAt: null,
    }
    : {};
  // המדווח כבר קיבל מייל סגירה על הכפילות הזו (מדיווח אחר): לא שולחים שוב
  const notified = d.linkIssue && doc.reporterEmail && await AppReport.exists({
    ...issueFilter(origin, d.linkIssue), reporterEmail: storedEmailPattern(doc.reporterEmail), notifiedClosedAt: { $ne: null },
  });
  // ההסבר למדווח אומר כבר שהבעיה תוקנה או הוחלטה: בלי מייל סגירה נוסף על ה-issue המקושר.
  // נשמר עם ההחלטה, לפני שה-cron יכול לבדוק את הכפילות; המייל עצמו מושלם ב-cron אם נכשל
  const explained = Boolean(d.reporterMessage && ['fixed', 'decided'].includes(d.verdict) && canAskTriageReporter(doc, deps));
  const claimed = await AppReport.updateOne(claim, {
    $set: { ...unlinkedFields(doc), ...link, ...(notified || explained ? { notifiedClosedAt: now } : {}), issuePending: false, issueError: null, triage: decided },
  });
  if (!claimed.modifiedCount) return { status: 409, body: { error: 'not_pending', ...statusOf(await AppReport.findOne({ reportId }).lean()) } };
  if (d.commentOnLink) await followUp(await AppReport.findOne({ reportId }).lean(), deps);
  const mail = await deliverTriageQuestions(reportId, deps);
  if (d.awaitingReply && !mail.sent) {
    // לא הצלחנו לשאול: אין ממה להמתין, ולכן נפתח
    const published = await publishReport(reportId, deps);
    await followUp(published, deps);
    return { status: 200, body: { ok: true, ...statusOf(published), questionsSent: false } };
  }
  // המדווח השיב בזמן שהבדיקה רצה (קריאה טרייה, אחרי ההחלטה): בודקים שוב עם התשובה
  const fresh = await AppReport.findOne({ reportId }).select('contactLog').lean();
  // תשובה זרה נחשבת רק אם היא הראשונה מאז השאלה שקדמה לבדיקה הזו (השאלה שנשלחה עכשיו לא נחשבת)
  const firstHeld = heldRepliesAfterLastQuestion(fresh?.contactLog, doc.triage.requestedAt).held[0];
  const answeredMeanwhile = (fresh?.contactLog || []).some((c) => c.direction === 'in'
    && (c.issueComment === 'triage' || (d.awaitingReply && c.issueComment === 'held' && c === firstHeld))
    && c.sentAt && doc.triage.requestedAt && new Date(c.sentAt) > new Date(doc.triage.requestedAt));
  const retriage = answeredMeanwhile && await requestRetriage(reportId, deps);
  return { status: 200, body: { ok: true, ...statusOf(await AppReport.findOne({ reportId }).lean()), questionsSent: mail.sent, retriage } };
}

const OPEN_FOLLOW_UP = Object.freeze({ status: 'pending', assign: true, close: null, duplicateOf: null });
const LINK_FOLLOW_UP = Object.freeze({ status: 'pending', assign: false, close: null, duplicateOf: null });

/** הפענוח, השיוך והסגירה ב-GitHub — כשיש כבר issue; אחרת ה-cron ישלים אחרי שייפתח. */
async function followUp(doc, deps) {
  if (!doc?.issueNumber || doc.triage?.followUp?.status !== 'pending') return;
  // הלקוח נבחר לפי המיקום הנוכחי של ה-issue (גם ריפו שאינו של מוצר)
  const github = githubForRepo(deps, repoOf(doc));
  if (github) await runTriageFollowUp(doc.reportId, github, deps);
}

async function commentQuestions(doc, mail, deps) {
  if (!mail.sent || !mail.issueNumber || !doc || !githubForRepo(deps, mail.repo)) return;
  const text = buildOutboundComment({ reportId: doc.reportId, subject: mail.subject, message: mail.message });
  await writeToIssue(deps, { repo: mail.repo, number: mail.issueNumber }, (github, number) => github.createComment(number, text), { source: 'triage-question' })
    .catch((err) => console.error(`App report ${doc.reportId}: triage contact comment failed:`, err?.message));
}

// סגירה לפי ההחלטה, כשהדיווח כבר נפתח בלי החלטה. fix_pending — נשאר פתוח עד שה-PR ימוזג.
const LATE_CLOSE = {
  fixed: 'completed', external: 'not_planned', no_info: 'not_planned', decided: 'not_planned', duplicate: 'duplicate',
  plugin_developer: 'not_planned', needs_source: 'not_planned',
};

/**
 * החלטה על דיווח שכבר נפתח (השירות לא ענה בזמן, או נפתח ידנית): פענוח ב-issue, ושיוך או סגירה.
 * issue שנפתח ידנית, או משותף לדיווחים אחרים — פענוח בלבד.
 */
async function applyLateDecision(doc, d, deps) {
  const now = deps.now || new Date();
  const shared = await isSharedTriageIssue(doc);
  const close = shared || d.action === 'open' ? null : LATE_CLOSE[d.verdict] || null;
  const plan = {
    status: 'pending',
    assign: !shared && d.action === 'open',
    close: close === 'duplicate' && !d.linkIssue ? null : close,
    duplicateOf: close === 'duplicate' ? d.linkIssue : null,
    // מספר הכפילות מתייחס לריפו שבו ה-issue נמצא עכשיו; אם ה-issue יועבר לפני הביצוע, הריפו הזה נשמר
    duplicateOfRepo: close === 'duplicate' ? repoOf(doc) : null,
    labels: !shared && d.action === 'open' && d.labels.length ? d.labels : undefined,
  };
  const claimed = await AppReport.updateOne(
    { reportId: doc.reportId, 'triage.state': doc.triage.state, 'triage.runs': doc.triage.runs, 'triage.lateDecidedAt': null },
    { $set: {
      'triage.lateDecidedAt': now, 'triage.verdict': d.verdict, 'triage.confidence': d.confidence, 'triage.summary': d.summary,
      'triage.note': d.note, 'triage.questions': d.questions.length ? d.questions : undefined, 'triage.followUp': plan,
      'triage.commentOnLink': false,
      'triage.questionsPending': d.action === 'open' && Boolean(d.questions.length), 'triage.questionsLeaseUntil': null,
    } },
  );
  if (!claimed.modifiedCount) return { status: 409, body: { error: 'not_pending', ...statusOf(await AppReport.findOne({ reportId: doc.reportId }).lean()) } };
  const current = await AppReport.findOne({ reportId: doc.reportId }).lean();
  await followUp(current, deps);
  const mail = d.action === 'open' ? await deliverTriageQuestions(doc.reportId, deps) : { sent: false };
  await commentQuestions(current, mail, deps);
  return { status: 200, body: { ok: true, ...statusOf(await AppReport.findOne({ reportId: doc.reportId }).lean()), late: true, questionsSent: mail.sent } };
}

/** "פתח בכל זאת" מדף הדיווח: דיווח שלא נפתח, או שעוד ממתין לבדיקה. */
export async function forcePublishReport(reportId, deps) {
  const now = deps.now || new Date();
  const doc = await AppReport.findOne({ reportId }).select('triage product locationHistory').lean();
  if (!doc) return { status: 404, body: { error: 'Report not found' } };
  if (!['held', 'pending'].includes(doc.triage?.state)) return { status: 409, body: { error: 'not_held' } };
  const upd = await AppReport.updateOne(
    { reportId, 'triage.state': doc.triage.state, $or: [{ issueLeaseUntil: null }, { issueLeaseUntil: { $lt: now } }] },
    { $set: {
      ...unlinkedFields(doc), issuePending: true, issueError: null, 'triage.state': 'forced', 'triage.decidedAt': now, 'triage.awaitingReply': false,
      'triage.commentOnLink': false, 'triage.followUp': null,
    } },
  );
  if (!upd.modifiedCount) return { status: 409, body: { error: 'not_held' } };
  const published = await publishReport(reportId, deps);
  return { status: 200, body: { ok: true, ...statusOf(published) } };
}
