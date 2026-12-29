/**
 * לוגיקת דיווחי התוכנה בלי תלות ב-Next: קליטה, פרסום ל-GitHub, סנכרון מצב, יצירת קשר.
 * תלויות חיצוניות (קבצים, מייל, GitHub) מוזרקות כדי שהבדיקות ירוצו מול Mongo אמיתי.
 */
import crypto from 'node:crypto';
import AppReport from '../../models/AppReport.js';
import FileStorage from '../../models/FileStorage.js';
import Upload from '../../models/Upload.js';
import { validateAppReport, IMAGE_TYPES } from './validation.js';
import { computeContentHash, computeResendHash, computeSignatureHash } from './hashes.js';
import { buildIssueTitle, buildIssueBody, buildMergeComment, issueLabels, canAppendTriage, GITHUB_BODY_LIMIT } from './issue-text.js';
import { createGithubClient, issueHtmlUrl } from './github.js';
import { handleIssueStateChange, trustedIssueClosedAt } from './state-change.js';
import { cleanupClosedReportPayloads } from './retention.js';
import { isShortRunnerHangSignature, planPublication } from './merge.js';
import { verifyUnsubscribeToken } from './unsubscribe.js';
import { suggestEmailDomain } from '../emailTypo.js';
import { normalizeEmailInput, storedEmailPattern } from '../validation-utils.js';
import {
  buildReplyAddress, validateInboundPayload, isAutoReply, inboundMessageBody, buildInboundComment, buildOutboundComment,
} from './inbound.js';
import { PRODUCT_KEYS, getProduct, isProductKey, issueFilter, originProductFilter, productFilter, productOf } from './products.js';
import { handleIssueFetchError, relocateIfMoved, repoOf, locationFilter } from './transfer.js';
import { githubForRepo, locationOf, writeToIssue } from './issue-location.js';
import { needsTriage, pendingTriage, dispatchTriage, heldRepliesAfterLastQuestion, requestRetriage, runTriageFollowUp, triageComment } from './triage.js';
import { deliverTriageQuestions, ensureReplyToken } from './triage-questions.js';
import { findOpenTransferredIssue, UNREACHABLE_STATUSES } from './transferred-signature.js';
export { ensureReplyToken };
export { hasAppReportsAccess } from '../roles.js';
import { isAdmin } from '../roles.js';

const LEASE_MS = 2 * 60 * 1000;
export const RESEND_WINDOW_MS = 60 * 60 * 1000;
export const PENDING_BATCH = 20;
export const STATE_BATCH = 30;
export const INBOUND_BATCH = 20;

/** לקוח GitHub לריפו של המוצר; deps.githubFor מחליף אותו (בדיקות). null כשאין טוקן. */
export function githubFor(deps, product) {
  // בלי ברירת מחדל: קורא ששכח מוצר היה מגיב על issue באותו מספר בריפו של אוצריא
  if (!isProductKey(product)) throw new Error(`githubFor: unknown product ${product}`);
  if (deps.githubFor) return deps.githubFor(product);
  if (!deps.config?.githubToken) return null;
  return createGithubClient({ token: deps.config.githubToken, repo: getProduct(product).repo, fetchImpl: deps.fetchImpl });
}

const replyFor = (doc, extra = {}) => ({
  success: true,
  reportId: doc.reportId,
  issueNumber: doc.issueNumber ?? null,
  issueUrl: doc.issueUrl ?? null,
  duplicate: false,
  merged: Boolean(doc.mergedIntoExisting),
  issuePending: Boolean(doc.issuePending),
  ...extra,
});

export const IMAGE_TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;
const newImageToken = () => crypto.randomBytes(24).toString('base64url');

async function deleteSavedFiles(gridfsIds, deleteFile) {
  for (const gridfsId of gridfsIds) {
    try {
      await deleteFile(String(gridfsId));
    } catch (cleanupError) {
      console.error('App report: attachment cleanup failed:', gridfsId, cleanupError?.message);
    }
  }
}

/** שומר ב-GridFS ומחזיר גם את מזהי מה שנשמר, כדי שאפשר יהיה לנקות אחרי כשל. */
function trackingSaver(saveFile) {
  const saved = [];
  const save = async (...args) => {
    const result = await saveFile(...args);
    saved.push(result.gridfsId);
    return result;
  };
  return { save, saved };
}

async function storeAttachments(report, value, saveFile) {
  const fileIds = { diagnostics: null, errors: null, minidump: null, images: [] };
  if (value.diagnostics) {
    const buf = Buffer.from(JSON.stringify(value.diagnostics, null, value.schema === 1 ? 2 : undefined), 'utf8');
    const saved = await saveFile(buf, `app-report-${report.reportId}-diagnostics.json`, 'application/json', { appReportId: report.reportId });
    fileIds.diagnostics = { gridfsId: saved.gridfsId, size: buf.length };
  }
  if (value.errorLog) {
    const buf = Buffer.from(value.errorLog, 'utf8');
    const saved = await saveFile(buf, `app-report-${report.reportId}-errors.txt`, 'text/plain; charset=utf-8', { appReportId: report.reportId });
    fileIds.errors = { gridfsId: saved.gridfsId, size: buf.length };
  }
  if (value.minidump) {
    const { buffer } = value.minidump;
    const saved = await saveFile(buffer, `app-report-${report.reportId}-minidump.dmp`, 'application/octet-stream', { appReportId: report.reportId });
    fileIds.minidump = { gridfsId: saved.gridfsId, size: buffer.length, fileName: value.minidump.fileName };
  }
  for (const [i, image] of (value.images || []).entries()) {
    const ext = IMAGE_TYPES[image.mimeType].ext;
    const saved = await saveFile(image.buffer, `app-report-${report.reportId}-image-${i + 1}.${ext}`, image.mimeType, { appReportId: report.reportId });
    fileIds.images.push({
      gridfsId: saved.gridfsId, size: image.buffer.length, mimeType: image.mimeType, fileName: image.fileName,
      publicToken: newImageToken(),
    });
  }
  return fileIds;
}

const FILE_REF_PATHS = ['fileIds.diagnostics.gridfsId', 'fileIds.errors.gridfsId', 'fileIds.minidump.gridfsId', 'fileIds.images.gridfsId', 'contactLog.images.gridfsId'];

/** קבצים זמניים בלבד: תוצאת insert לא ודאית או שיתוף קיים מחייבים בדיקת הפניות לפני מחיקה. */
async function discardStagedFiles(gridfsIds, deleteFile) {
  for (const gridfsId of gridfsIds) {
    try {
      if (await AppReport.exists({ $or: FILE_REF_PATHS.map((path) => ({ [path]: gridfsId })) })) continue;
      const files = await FileStorage.find({ gridfsId }).select('_id').lean();
      if (files.length && await Upload.exists({ fileStorageId: { $in: files.map((file) => file._id) }, isDeleted: { $ne: true } })) continue;
      await deleteFile(String(gridfsId));
    } catch (err) {
      // גם כשל בבדיקת הבעלות הוא סיבה לשמור: ייתכן שה-insert הצליח ורק תשובתו אבדה.
      console.error('App report: staged attachment retained after cleanup failure:', gridfsId, err?.message);
    }
  }
}

function duplicateReply(before, doc) {
  // reportId identifies one contract version as well as one payload. In particular,
  // a legacy retry must not bypass schema 2's attachment identity guarantees.
  const beforeSchema = before.schema ?? 1;
  if (beforeSchema !== doc.schema || before.contentHash !== doc.contentHash
    || (doc.schema === 2 && before.resendHash !== doc.resendHash)) {
    return { status: 409, body: { error: 'reportId conflict' } };
  }
  return { status: 200, body: replyFor(before, { duplicate: true }) };
}

/** רק גרסה 2: כל רשומה כזאת מוכנסת יחד עם כל הפניות הקבצים, אחרי שמירת הבתים. */
async function findCompleteReceipt(doc, deps) {
  const before = await AppReport.findOne({ reportId: doc.reportId }).lean();
  if (before) return duplicateReply(before, doc);
  const resent = await AppReport.findOne({
    ...originProductFilter(doc.product), schema: 2, resendHash: doc.resendHash,
    createdAt: { $gte: new Date((deps.now || new Date()).getTime() - RESEND_WINDOW_MS) },
  }).sort({ createdAt: 1 }).lean();
  return resent ? { status: 200, body: replyFor(resent, { reportId: doc.reportId, duplicate: true }) } : null;
}

async function ingestCompleteReport(value, doc, deps) {
  const tracker = trackingSaver(deps.saveFile);
  try {
    const fileIds = await storeAttachments(doc, value, tracker.save);
    // בקשה מקבילה יכולה לסיים בזמן ההעלאה. הבדיקה החוזרת מצמצמת כפילויות
    // בין מזהים שונים; האינדקס הייחודי על reportId מכריע מרוץ של אותה זהות.
    const receipt = await findCompleteReceipt(doc, deps);
    if (receipt) {
      await discardStagedFiles(tracker.saved, deps.deleteFile);
      return receipt;
    }
    const before = await AppReport.findOneAndUpdate(
      { reportId: doc.reportId },
      { $setOnInsert: { ...doc, fileIds } },
      { upsert: true, returnDocument: 'before' },
    ).lean();
    if (before) {
      await discardStagedFiles(tracker.saved, deps.deleteFile);
      return duplicateReply(before, doc);
    }
  } catch (err) {
    console.error('App report: complete report storage failed:', err?.message);
    await discardStagedFiles(tracker.saved, deps.deleteFile);
    return { status: 500, body: { error: 'Failed to save complete report' } };
  }
  // רשומת cron נוצרת רק אחרי שמירת כל הצרופות, באותה כתיבה של fileIds.
  const published = await publishOrRequestTriage(doc.reportId, deps);
  if (!published) return { status: 500, body: { error: 'Report disappeared before publishing' } };
  return { status: 200, body: replyFor(published) };
}

// תקרת ההמתנה של התוכנה לפרסום ה-issue. בדרך כלל הוא מסתיים תוך שנייה והמספר חוזר בתשובה;
// כש-GitHub או המסד איטיים התשובה חוזרת עם issuePending והפרסום ממשיך ברקע (נעילת ה-lease שלו נשמרת).
const PUBLISH_WAIT_MS = 4000;
const STILL_PUBLISHING = Symbol('still-publishing');

/** פרסום מיד, או — לדיווח שממתין לבדיקה — הערת השירות. */
async function publishOrRequestTriage(reportId, deps) {
  const publishing = publishReport(reportId, deps).then((doc) => {
    // בלי await: התוכנה לא ממתינה ל-GitHub. כשל נרשם בלוג, והשירות מושך את התור גם בעצמו
    if (doc?.triage?.state === 'pending' && doc.issuePending) dispatchTriage(reportId, deps);
    return doc;
  });
  let timer;
  const waited = new Promise((resolve) => { timer = setTimeout(() => resolve(STILL_PUBLISHING), deps.publishWaitMs ?? PUBLISH_WAIT_MS); });
  try {
    const result = await Promise.race([publishing, waited]);
    if (result !== STILL_PUBLISHING) return result;
  } finally {
    clearTimeout(timer);
  }
  publishing.catch((err) => console.error('App report: background publish failed:', err?.message));
  // הדיווח והצרופות כבר נשמרו לפני הפרסום. קריאה נוספת למסד אחרי התקרה
  // עלולה להיתקע בעצמה או להפוך קליטה מוצלחת ל-500; מחזירים אישור שמרני בלי להמתין לה.
  return { reportId, issuePending: true };
}

/** תשובות שחיכו לבדיקה (issueComment: triage) → pending, כשהדיווח כבר לא ממתין ולא "לא נפתח". */
export function releaseTriageReplies(reportId) {
  return AppReport.findOneAndUpdate(
    { reportId, 'triage.state': { $nin: ['pending', 'held'] } },
    { $set: { 'contactLog.$[r].issueComment': 'pending' } },
    { arrayFilters: [{ 'r.issueComment': 'triage' }], returnDocument: 'after' },
  ).lean().then((doc) => doc || AppReport.findOne({ reportId }).lean());
}

// ממתין לבדיקה האוטומטית — לא מתפרסם עד ההחלטה, או עד שעבר ה-deadline (השירות לא ענה)
const triageAllowsPublish = (now) => ({ $or: [{ 'triage.state': { $ne: 'pending' } }, { 'triage.deadline': { $lte: now } }] });

/**
 * קליטת דיווח מאומת. מחזיר {status, body}.
 * @param {unknown} raw
 * @param {{saveFile:Function, deleteFile:Function, config:object, githubFor?:Function, fetchImpl?:Function}} deps
 */
export async function ingestAppReport(raw, deps) {
  const v = await validateAppReport(raw);
  if (!v.ok) return { status: v.status, body: { error: v.error, field: v.field } };
  const value = v.value;
  const contentHash = computeContentHash(value);
  const signatureHash = computeSignatureHash(value.signature);
  const resendHash = computeResendHash(contentHash, value);

  const doc = {
    reportId: value.reportId, schema: value.schema, product: value.product, type: value.type, trigger: value.trigger, title: value.title,
    description: value.description, stepsToReproduce: value.stepsToReproduce, reporterEmail: value.reporterEmail || null,
    appVersion: value.appVersion, platform: value.platform, osVersion: value.osVersion, arch: value.arch,
    libraryVersion: value.libraryVersion, signature: value.signature, sentryEventId: value.sentryEventId, clientCreatedAt: value.clientCreatedAt,
    contentHash, signatureHash, resendHash, issuePending: true,
  };
  // תקיעה או קריסה: הפרסום ממתין להחלטת הבדיקה האוטומטית (או ל-deadline, אם השירות לא ענה)
  if (needsTriage(doc, deps.config)) doc.triage = pendingTriage(deps.now || new Date(), deps.config);

  if (value.schema === 2) {
    const receipt = await findCompleteReceipt(doc, deps);
    return receipt || ingestCompleteReport(value, doc, deps);
  }

  // אותו דיווח שנשלח שוב בלחיצה נוספת מקבל reportId חדש; מפנים לדיווח הקודם במקום תגובה נוספת
  const resent = !(await AppReport.exists({ reportId: value.reportId })) && await AppReport.findOne({
    ...originProductFilter(value.product), resendHash,
    createdAt: { $gte: new Date((deps.now || new Date()).getTime() - RESEND_WINDOW_MS) },
  }).sort({ createdAt: 1 }).lean();
  if (resent) return { status: 200, body: replyFor(resent, { reportId: value.reportId, duplicate: true }) };

  const before = await AppReport.findOneAndUpdate(
    { reportId: value.reportId },
    { $setOnInsert: doc },
    { upsert: true, returnDocument: 'before' },
  ).lean();

  if (before) {
    return duplicateReply(before, doc);
  }

  const tracker = trackingSaver(deps.saveFile);
  try {
    const fileIds = await storeAttachments(doc, value, tracker.save);
    if (fileIds.diagnostics || fileIds.errors || fileIds.minidump || fileIds.images.length) await AppReport.updateOne({ reportId: value.reportId }, { $set: { fileIds } });
  } catch (err) {
    // בלי הקבצים הדיווח חסר ערך; מוחקים כדי שהלקוח ישלח שוב (5xx = תור וניסיון חוזר)
    console.error('App report: attachment storage failed:', err?.message);
    const removed = await AppReport.deleteOne({ reportId: value.reportId, issueNumber: null });
    // מנקים רק אחרי מחיקת הדיווח: ייתכן שהעדכון נשמר למרות השגיאה וה-cron כבר פרסם אותו.
    // אחרת כל ניסיון חוזר של דיווח שנמחק משאיר עותק יתום של הקבצים שנשמרו לפני הכשל.
    if (removed.deletedCount) await deleteSavedFiles(tracker.saved, deps.deleteFile);
    return { status: 500, body: { error: 'Failed to store attachments' } };
  }

  const published = await publishOrRequestTriage(value.reportId, deps);
  // הדיווח נמחק במקביל בין השמירה לפרסום — 5xx כדי שהלקוח ישלח שוב (כמו בכשל הקבצים)
  if (!published) return { status: 500, body: { error: 'Report disappeared before publishing' } };
  return { status: 200, body: replyFor(published) };
}

/**
 * יצירת issue, תגובה על issue פתוח עם אותה חתימה, או צירוף שקט ל-issue שנסגר. כשל משאיר issuePending ל-cron.
 * @returns {Promise<object>} מסמך הדיווח העדכני
 */
export async function publishReport(reportId, deps) {
  const now = deps.now || new Date();
  const current = () => AppReport.findOne({ reportId }).lean();
  const target = await AppReport.findOne({ reportId }).select('product').lean();
  if (!target) return null;
  // ה-issue, האיחוד לפי חתימה והסימון כסגור — כולם בתוך המוצר של הדיווח בלבד
  const product = productOf(target);
  const scope = productFilter(product);
  const github = githubFor(deps, product);
  if (!github) return current();

  // הנעילה נמדדת בשעון אמיתי: ריצת cron ארוכה מחזיקה now ישן, ונעילה שחושבה ממנו כבר פגה
  const leaseNow = new Date();
  const leased = await AppReport.findOneAndUpdate(
    { reportId, issuePending: true, $and: [{ $or: [{ issueLeaseUntil: null }, { issueLeaseUntil: { $lt: leaseNow } }] }, triageAllowsPublish(leaseNow)] },
    { $set: { issueLeaseUntil: new Date(leaseNow.getTime() + LEASE_MS), issueAttemptAt: leaseNow } },
    { returnDocument: 'after' },
  ).lean();
  if (!leased) return current();

  let plan = null;
  try {
    const shortRunnerHang = isShortRunnerHangSignature(leased.signature);
    const sameSignature = { ...scope, signatureHash: leased.signatureHash, reportId: { $ne: reportId } };
    // כשאפשר לאחד, ממתינים לדיווח עם אותה חתימה שכבר מפרסם issue.
    const racing = leased.signatureHash && !shortRunnerHang
      ? await AppReport.exists({ ...sameSignature, issuePending: true, issueLeaseUntil: { $gt: leaseNow } })
      : null;

    let related = [];
    if (leased.signatureHash) {
      const query = AppReport.find({ ...sameSignature, issueRepo: null, issueNumber: { $ne: null }, 'triage.state': { $ne: 'held' } });
      if (shortRunnerHang) query.where({ issueState: 'closed' }).sort({ createdAt: -1 }).limit(1);
      related = await query.select('issueNumber issueState issueStateReason issueUrl appVersion createdAt').lean();
    }
    plan = planPublication(related, leased.appVersion, leased.signature);
    if (plan.action === 'suppress') {
      // מצב סגור ב-DB אינו מבטיח שה-issue עדיין קיים או שלא נפתח מחדש.
      let issue;
      try {
        issue = await github.getIssue(plan.issueNumber);
      } catch (err) {
        if (err?.status !== 404 && err?.status !== 410) throw err;
      }
      if (!issue || (issue.state === 'closed' && !issue.state_reason)) {
        await AppReport.updateMany(issueFilter(product, plan.issueNumber), {
          $set: { issueState: 'closed', issueStateReason: null, issueClosedAt: null, issueCheckedAt: now },
        });
        plan = { action: 'create', previousIssueNumber: plan.issueNumber };
      } else if (issue.state !== 'closed') {
        await handleIssueStateChange(issue, { ...deps, product, now });
        plan = { action: 'comment', issueNumber: plan.issueNumber, issueUrl: issue.url || plan.issueUrl };
      } else {
        plan = { ...plan, issueStateReason: issue.state_reason, issueClosedAt: trustedIssueClosedAt(issue), issueUrl: issue.url || plan.issueUrl };
      }
    }
    // אחרי אימות המצב ב-GitHub: פתיחה מפורשת גוברת על צירוף שקט לכרטיס שבאמת סגור.
    if (plan.action === 'suppress' && ['opened', 'forced'].includes(leased.triage?.state)) {
      plan = { action: 'create', previousIssueNumber: plan.issueNumber };
    }
    // דגל (כבוי כברירת מחדל): ה-issue עם אותה חתימה הועבר לריפו שאינו של מוצר ועדיין פתוח שם — מצטרפים אליו.
    // בלי הדגל, או בלי issue פתוח נגיש שם, נפתח issue חדש כרגיל (ההתאמה למעלה מסננת issueRepo: null בכוונה).
    let attach = null;
    if (plan.action === 'create' && deps.config?.attachToTransferredIssues && leased.signatureHash && !shortRunnerHang) {
      attach = await findOpenTransferredIssue(sameSignature, deps);
    }
    if (racing && plan.action === 'create' && !attach) {
      return await AppReport.findOneAndUpdate({ reportId }, { $set: { issueLeaseUntil: null } }, { returnDocument: 'after' }).lean();
    }

    // פענוח של החלטת open נכתב באותו פוסט עם הדיווח; השיוך נשאר להמשך
    const decoded = leased.triage?.state === 'opened' && leased.triage.followUp?.status === 'pending' && leased.triage.summary
      && canAppendTriage(leased, { isMerge: plan.action === 'comment' })
      ? triageComment(reportId, leased.triage) : null;
    // מעבר למגבלת הגוף של GitHub הפענוח נשאר לתגובה נפרדת, אחרת הפרסום ייכשל תמיד
    let summaryPosted = false;
    const withDecode = (text) => {
      if (!decoded || text.length + decoded.length + 2 > GITHUB_BODY_LIMIT) return text;
      summaryPosted = true;
      return `${text}\n\n${decoded}`;
    };
    let set = null;
    if (attach) {
      try {
        await attach.client.createComment(attach.number, withDecode(buildMergeComment(leased)));
        set = {
          issueRepo: attach.repo, issueNumber: attach.number, issueUrl: attach.url || issueHtmlUrl(attach.repo, attach.number),
          issueNodeId: attach.nodeId, issueState: 'open', issueClosedAt: null, mergedIntoExisting: true,
        };
      } catch (err) {
        // הריפו או ה-issue אינם נגישים לכתיבה: לא מצרפים ולא תוקעים את הדיווח, ופותחים issue חדש
        if (!UNREACHABLE_STATUSES.includes(err?.status)) throw err;
        // The transferred target let us bypass the competing publisher above. If writing there
        // fails, keep the same wait rule as the normal create path instead of opening a duplicate.
        if (racing) {
          return await AppReport.findOneAndUpdate({ reportId }, { $set: { issueLeaseUntil: null } }, { returnDocument: 'after' }).lean();
        }
        summaryPosted = false;
        plan = { action: 'create', previousIssueNumber: null };
      }
    }
    if (set) {
      // צורף ל-issue שהועבר
    } else if (plan.action === 'comment') {
      await github.createComment(plan.issueNumber, withDecode(buildMergeComment(leased)));
      set = {
        issueNumber: plan.issueNumber, issueUrl: plan.issueUrl || issueHtmlUrl(github.repo, plan.issueNumber),
        issueState: 'open', issueClosedAt: null, mergedIntoExisting: true,
      };
    } else if (plan.action === 'suppress') {
      // מייל הסגירה יישלח בבדיקת המצב הבאה של ה-issue — אלא אם הכתובת כבר קיבלה אותו עליו
      const alreadyNotified = leased.reporterEmail && await AppReport.exists({
        ...issueFilter(product, plan.issueNumber), reporterEmail: storedEmailPattern(leased.reporterEmail), notifiedClosedAt: { $ne: null },
      });
      set = {
        issueNumber: plan.issueNumber, issueUrl: plan.issueUrl || issueHtmlUrl(github.repo, plan.issueNumber),
        issueState: 'closed', issueStateReason: plan.issueStateReason, mergedIntoExisting: true, suppressedAfterClose: true,
        issueClosedAt: plan.issueClosedAt,
        ...(alreadyNotified ? { notifiedClosedAt: now } : {}),
      };
    } else {
      const { previousIssueNumber } = plan;
      const created = await github.createIssue({
        title: buildIssueTitle(leased),
        body: withDecode(buildIssueBody(leased, { previousIssueNumber })),
        labels: issueLabels(leased),
      });
      set = {
        issueNumber: created.number, issueUrl: created.url || issueHtmlUrl(github.repo, created.number),
        issueState: created.state === 'closed' ? 'closed' : 'open', issueClosedAt: trustedIssueClosedAt(created), mergedIntoExisting: false, previousIssueNumber,
        issueNodeId: created.nodeId ?? null,
      };
    }
    // השירות לא החליט עד ה-deadline: נפתח כרגיל, ותשובה מאוחרת שלו תטפל ב-issue עצמו
    if (leased.triage?.state === 'pending') Object.assign(set, { 'triage.state': 'timeout', 'triage.decidedAt': now });
    if (summaryPosted) set['triage.followUp.summaryPosted'] = true;
    await AppReport.updateOne(
      { reportId },
      { $set: { ...set, issuePending: false, issueLeaseUntil: null, issueError: null, issueCheckedAt: now } },
    );
    // תשובות המדווח שחיכו לבדיקה מתפרסמות ב-issue שנפתח (כאן או ב-cron)
    return await releaseTriageReplies(reportId);
  } catch (err) {
    console.error('App report: GitHub publish failed:', err?.message);
    // ה-issue שאליו תוכנן הצירוף הועבר (ה-webhook עוד לא הגיע): מעבירים את הדיווחים שלו ומתחילים מחדש פעם אחת.
    // הדיווחים שהועברו כבר אינם באותו מוצר/מספר, ולכן התכנון החדש לא יכתוב ל-issue שגוי.
    if (err?.status === 301 && plan && plan.action !== 'create' && !deps.relocationRetried) {
      const moved = await relocateIfMoved(github, { repo: github.repo, number: plan.issueNumber }, { now, source: 'publish' })
        .catch((e) => { console.error('App report: relocation after 301 failed:', e?.message); return null; });
      if (moved) {
        await AppReport.updateOne({ reportId }, { $set: { issueLeaseUntil: null } });
        return publishReport(reportId, { ...deps, relocationRetried: true });
      }
    }
    // ה-issue נמחק או ננעל: בלי סימונו כסגור כל דיווח נוסף עם אותה חתימה יישאר ממתין לנצח
    if (plan?.action === 'comment' && (err?.status === 404 || err?.status === 410 || (err?.status === 403 && /locked/i.test(String(err?.message))))) {
      await AppReport.updateMany(issueFilter(product, plan.issueNumber), { $set: { issueState: 'closed', issueStateReason: null, issueClosedAt: null } });
    }
    return AppReport.findOneAndUpdate(
      { reportId },
      { $set: { issueLeaseUntil: null, issueError: String(err?.message || err).slice(0, 500) } },
      { returnDocument: 'after' },
    ).lean();
  }
}

/**
 * ריצת ה-cron: קודם דיווחים ממתינים, אחר כך בדיקת מצב ה-issues (הישנים ביותר שנבדקו קודם).
 * כל מוצר בנפרד, עם הלקוח לריפו שלו ותקרות משלו — מוצר אחד עמוס לא יחסום את השני.
 * @param {{sendClosedMail:Function, config:object, githubFor?:Function, fetchImpl?:Function, now?:Date}} deps
 */
export async function runAppReportsSync(deps) {
  const now = deps.now || new Date();
  const clients = new Map(PRODUCT_KEYS.map((key) => [key, githubFor(deps, key)]));
  const summary = {
    githubConfigured: [...clients.values()].some(Boolean),
    pending: { attempted: 0, published: 0 },
    states: { checked: 0, closed: 0, notified: 0, failed: 0, errors: 0 },
    inbound: { reports: 0, posted: 0, errors: 0 },
  };
  const d = { ...deps, githubFor: (key) => clients.get(key) ?? null, now };
  for (const [product, github] of clients) {
    if (github) await syncProduct(product, github, d, summary);
  }
  summary.cleanup = await cleanupClosedReportPayloads(d);
  return summary;
}

async function syncProduct(product, github, d, summary) {
  const { now } = d;
  const scope = productFilter(product);
  // ההחלטה והמשלוח נשמרים יחד: גם קריסה לפני SMTP אינה משאירה held בלי שאלות לנצח.
  const questions = await AppReport.find({ ...scope, 'triage.questionsPending': true,
    $or: [{ 'triage.questionsLeaseUntil': null }, { 'triage.questionsLeaseUntil': { $lt: new Date() } }],
  }).select('reportId').sort({ 'triage.decidedAt': 1 }).limit(INBOUND_BATCH).lean();
  for (const { reportId } of questions) {
    const mail = await deliverTriageQuestions(reportId, d);
    // ההעברה עשויה להתרחש אחרי טעינת התור ולפני תפיסת משלוח השאלות.
    // הריפו והמספר חייבים להגיע מאותו snapshot של הדיווח.
    if (mail.sent && mail.issueNumber) {
      await writeToIssue(d, { repo: mail.repo, number: mail.issueNumber }, (gh, number) => gh.createComment(number, buildOutboundComment({ reportId, subject: mail.subject, message: mail.message })), { source: 'triage-question' })
        .catch((err) => console.error(`App report ${reportId}: triage contact comment failed:`, err?.message));
    }
  }
  const pending = await AppReport.find({
    ...scope, issuePending: true, $and: [{ $or: [{ issueLeaseUntil: null }, { issueLeaseUntil: { $lt: now } }] }, triageAllowsPublish(now)],
  })
    // לפי מועד הניסיון האחרון: דיווח שנכשל תמיד (כותרת פסולה, issue חסום) לא יחסום את התור
    .select('reportId').sort({ issueAttemptAt: 1, createdAt: 1 }).limit(PENDING_BATCH).lean();
  for (const p of pending) {
    summary.pending.attempted += 1;
    const r = await publishReport(p.reportId, d);
    if (r && !r.issuePending) summary.pending.published += 1;
  }

  // פענוח, שיוך או סגירה של הבדיקה האוטומטית שעוד לא בוצעו (ה-issue נפתח מאוחר יותר, או ש-GitHub נכשל)
  const followUps = await AppReport.find({ ...scope, issueNumber: { $ne: null }, 'triage.followUp.status': { $in: ['pending', 'running'] } })
    .select('reportId').limit(INBOUND_BATCH).lean();
  for (const { reportId } of followUps) await runTriageFollowUp(reportId, github, d);

  // תשובות במייל שעוד לא פורסמו ב-issue (ה-issue נוצר מאוחר יותר, או ש-GitHub נכשל בקליטה)
  const withReplies = await AppReport.find({
    ...scope,
    issueNumber: { $ne: null },
    contactLog: { $elemMatch: { direction: 'in', issueComment: 'pending' } },
  }).select('reportId').sort({ lastInboundAt: 1 }).limit(INBOUND_BATCH).lean();
  for (const { reportId } of withReplies) {
    summary.inbound.reports += 1;
    const r = await postInboundComments(reportId, d);
    summary.inbound.posted += r.posted;
    summary.inbound.errors += r.errors;
  }

  const issues = await AppReport.aggregate([
    { $match: { ...scope, issueRepo: null, issueNumber: { $ne: null } } },
    { $group: { _id: '$issueNumber', checkedAt: { $min: '$issueCheckedAt' } } },
    { $sort: { checkedAt: 1, _id: 1 } },
    { $limit: STATE_BATCH },
  ]);
  for (const { _id: number } of issues) await syncIssueState({ repo: getProduct(product).repo, number }, product, github, d, summary);

  // issue שהועבר לריפו שאינו של מוצר: אותו מסלול, מול הריפו שלו. בלי זה לא היה נשלח מייל סגירה,
  // והצרופות לא היו נמחקות לעולם (ההעברה "מוציאה" את הדיווח מהסנכרון).
  const relocated = await AppReport.aggregate([
    { $match: { ...scope, issueRepo: { $ne: null }, issueNumber: { $ne: null } } },
    { $group: { _id: { repo: '$issueRepo', number: '$issueNumber' }, checkedAt: { $min: '$issueCheckedAt' } } },
    { $sort: { checkedAt: 1, '_id.number': 1 } },
    { $limit: STATE_BATCH },
  ]);
  for (const { _id: loc } of relocated) {
    const client = githubForRepo(d, loc.repo);
    if (client) await syncIssueState(loc, product, client, d, summary);
  }
}

/** קריאת מצב issue אחד במיקומו ועדכון הדיווחים שלו (מייל סגירה, מצב). לעולם אינו זורק. */
async function syncIssueState(loc, product, github, d, summary) {
  try {
    const issue = await github.getIssue(loc.number);
    const r = await handleIssueStateChange(issue, { ...d, product, repo: loc.repo, github });
    summary.states.checked += 1;
    if (r.transition === 'closed') summary.states.closed += 1;
    summary.states.notified += r.notified;
    summary.states.failed += r.failed;
  } catch (err) {
    summary.states.errors += 1;
    console.error(`App report sync: ${loc.repo} issue #${loc.number} failed:`, err?.message);
    // issue שהועבר עובר למיקום החדש; issue שלא נמצא (404/410) מסומן needs-reconcile — לעולם לא "נסגר",
    // כדי שלא יישלח מייל סגירה ולא יימחקו הצרופות. issueCheckedAt מתעדכן, כך שלא יחסום את התור.
    await handleIssueFetchError(err, loc, { now: d.now, source: 'sync' })
      .catch((e) => console.error(`App report sync: ${loc.repo} issue #${loc.number} relocation failed:`, e?.message));
  }
}

/** המייל חשוף למנהל כללי בלבד. */
export function serializeReport(doc, role) {
  if (!doc) return null;
  // replyToken הוא הרשאה לכתוב לדיווח (מי שמחזיק בו יכול לשלוח "תשובה") — לא יוצא מהשרת
  const { reporterEmail, issueLeaseUntil, contentHash, resendHash, replyToken, payloadCleanup, __v, ...rest } = doc;
  return {
    ...rest,
    ...(payloadCleanup ? { payloadCleanup: {
      purgedAt: payloadCleanup.purgedAt, closedAt: payloadCleanup.closedAt,
      removedFiles: payloadCleanup.removedFiles, removedBytes: payloadCleanup.removedBytes,
      sharedFiles: payloadCleanup.sharedFiles, missingFiles: payloadCleanup.missingFiles,
      kinds: payloadCleanup.kinds,
    } } : {}),
    product: productOf(doc),
    _id: String(doc._id),
    hasEmail: Boolean(reporterEmail),
    // רק הדומיין המוצע — הכתובת עצמה חשופה למנהל כללי בלבד
    emailDomainSuggestion: reporterEmail ? suggestEmailDomain(reporterEmail) : null,
    ...(isAdmin(role) ? { reporterEmail: reporterEmail || null } : {}),
    fileIds: undefined,
    files: {
      diagnostics: doc.fileIds?.diagnostics ? { size: doc.fileIds.diagnostics.size } : null,
      errors: doc.fileIds?.errors ? { size: doc.fileIds.errors.size } : null,
      minidump: doc.fileIds?.minidump ? { size: doc.fileIds.minidump.size, fileName: doc.fileIds.minidump.fileName || '' } : null,
      images: (doc.fileIds?.images || []).map(({ size, mimeType, fileName }) => ({ size, mimeType, fileName })),
    },
    contactLog: (doc.contactLog || []).map(({ fromEmail, images, ...c }) => ({
      ...c,
      ...(images?.length ? { images: images.map(({ size, mimeType, fileName }) => ({ size, mimeType, fileName })) } : {}),
      direction: c.direction || 'out',
      byUserId: c.byUserId ? String(c.byUserId) : null,
      ...(isAdmin(role) && fromEmail ? { fromEmail } : {}),
    })),
  };
}

export const LIST_FILTERS = Object.freeze({
  product: PRODUCT_KEYS,
  type: ['bug', 'crash', 'performance', 'suggestion'],
  trigger: ['manual', 'crash_prompt', 'auto_crash'],
  issueState: ['open', 'closed', 'pending', 'triage', 'held'],
});

export async function listReports({ product, type, trigger, issueState, page = 1, limit = 50 }, role) {
  const q = LIST_FILTERS.product.includes(product) ? productFilter(product) : {};
  if (LIST_FILTERS.type.includes(type)) q.type = type;
  if (LIST_FILTERS.trigger.includes(trigger)) q.trigger = trigger;
  if (issueState === 'pending') Object.assign(q, { issuePending: true, ...triageAllowsPublish(new Date()) });
  else if (issueState === 'triage') Object.assign(q, { 'triage.state': 'pending', 'triage.deadline': { $gt: new Date() } });
  else if (issueState === 'held') q['triage.state'] = 'held';
  // דיווח שלא נפתח ומקושר לכפילות אינו "בכרטיס" הזה
  else if (LIST_FILTERS.issueState.includes(issueState)) Object.assign(q, { issueState, 'triage.state': { $ne: 'held' } });
  const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
  const size = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 50));
  const [items, total] = await Promise.all([
    AppReport.find(q).select('-contactLog -signature').sort({ createdAt: -1 }).skip((pageNum - 1) * size).limit(size).lean(),
    AppReport.countDocuments(q),
  ]);
  return { reports: items.map((d) => serializeReport(d, role)), total, page: pageNum, limit: size };
}

export async function getReportDetail(reportId, role) {
  const doc = await AppReport.findOne({ reportId }).lean();
  if (!doc) return null;
  const related = doc.issueNumber
    ? await AppReport.find({ ...(doc.issueRepo ? { issueRepo: doc.issueRepo, issueNumber: doc.issueNumber } : issueFilter(productOf(doc), doc.issueNumber)), reportId: { $ne: reportId } })
      .select('reportId title type trigger appVersion platform createdAt').sort({ createdAt: -1 }).limit(200).lean()
    : [];
  return {
    report: serializeReport(doc, role),
    related: related.map((r) => ({ ...r, _id: String(r._id) })),
  };
}

export const FILE_KINDS = Object.freeze({
  diagnostics: { filename: 'diagnostics.json', contentType: 'application/json; charset=utf-8' },
  errors: { filename: 'errors.txt', contentType: 'text/plain; charset=utf-8' },
  // באתר בלבד: לא מקושר מה-issue ואין לו טוקן ציבורי
  minidump: { filename: 'crash.dmp', contentType: 'application/octet-stream' },
});

/** @returns {Promise<{buffer:Buffer, filename:string, contentType:string}|null>} */
export async function loadReportFile(reportId, kind, readFile) {
  const meta = FILE_KINDS[kind];
  if (!meta) return null;
  const doc = await AppReport.findOne({ reportId }).select('fileIds').lean();
  const ref = doc?.fileIds?.[kind];
  if (!ref?.gridfsId) return null;
  return { buffer: await readFile(String(ref.gridfsId)), ...meta };
}

/**
 * צילום מסך לפי מיקומו בדיווח (מ-0).
 * @returns {Promise<{buffer:Buffer, filename:string, contentType:string}|null>}
 */
export async function loadReportImage(reportId, index, readFile) {
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0) return null;
  const doc = await AppReport.findOne({ reportId }).select('fileIds.images').lean();
  const ref = doc?.fileIds?.images?.[i];
  if (!ref?.gridfsId || !IMAGE_TYPES[ref.mimeType]) return null;
  return {
    buffer: await readFile(String(ref.gridfsId)),
    filename: `image-${i + 1}.${IMAGE_TYPES[ref.mimeType].ext}`,
    contentType: ref.mimeType,
  };
}

/**
 * תמונה מתשובת מדווח במייל, לפי מיקום התשובה בהיסטוריה ומיקום התמונה בה (מ-0).
 * @returns {Promise<{buffer:Buffer, filename:string, contentType:string}|null>}
 */
export async function loadContactImage(reportId, entryIndex, index, readFile) {
  const e = Number(entryIndex);
  const i = Number(index);
  if (!Number.isInteger(e) || e < 0 || !Number.isInteger(i) || i < 0) return null;
  const doc = await AppReport.findOne({ reportId }).select('contactLog.images').lean();
  const ref = doc?.contactLog?.[e]?.images?.[i];
  if (!ref?.gridfsId || !IMAGE_TYPES[ref.mimeType]) return null;
  return {
    buffer: await readFile(String(ref.gridfsId)),
    filename: `reply-${e + 1}-image-${i + 1}.${IMAGE_TYPES[ref.mimeType].ext}`,
    contentType: ref.mimeType,
  };
}

/**
 * צילום מסך (מהדיווח או מתשובה במייל) לפי הטוקן הציבורי שלו, לקישור שמוטמע ב-issue.
 * @returns {Promise<{buffer:Buffer, contentType:string}|null>}
 */
export async function loadPublicImage(token, readFile) {
  if (typeof token !== 'string' || !IMAGE_TOKEN_RE.test(token)) return null;
  const doc = await AppReport.findOne({ $or: [{ 'fileIds.images.publicToken': token }, { 'contactLog.images.publicToken': token }] })
    .select('fileIds.images contactLog.images').lean();
  const all = [...(doc?.fileIds?.images || []), ...(doc?.contactLog || []).flatMap((c) => c.images || [])];
  const ref = all.find((img) => img.publicToken === token);
  if (!ref?.gridfsId || !IMAGE_TYPES[ref.mimeType]) return null;
  return { buffer: await readFile(String(ref.gridfsId)), contentType: ref.mimeType };
}

/**
 * @param {{reportId:string, subject:unknown, message:unknown, user:{id:string, name:string}}} input
 * @param {{sendContactMail:Function, config:object}} deps
 */
export async function contactReporter({ reportId, subject, message, user, expectedLocation = null }, deps) {
  const s = typeof subject === 'string' ? subject.trim() : '';
  const m = typeof message === 'string' ? message.trim() : '';
  if (!s || s.length > 200) return { status: 422, body: { error: 'subject: 1..200 chars', field: 'subject' } };
  if (!m || m.length > 5000) return { status: 422, body: { error: 'message: 1..5000 chars', field: 'message' } };

  const filter = expectedLocation ? { ...locationFilter(expectedLocation.repo, expectedLocation.number), reportId, issueNodeId: expectedLocation.nodeId, unsubscribed: { $ne: true } } : { reportId, unsubscribed: { $ne: true } };
  const doc = await AppReport.findOne(filter).select('reportId product title description stepsToReproduce reporterEmail replyToken issueNumber issueUrl issueRepo issueNodeId').lean();
  if (!doc) return { status: 404, body: { error: 'Report not found' } };
  if (!doc.reporterEmail) return { status: 422, body: { error: 'Reporter left no email', field: 'reporterEmail' } };

  const replyDomain = deps.config?.replyDomain;
  const replyTo = replyDomain ? buildReplyAddress(doc.replyToken || await ensureReplyToken(reportId), replyDomain) : null;
  const result = await deps.sendContactMail({
    to: normalizeEmailInput(doc.reporterEmail), subject: s, message: m, reportTitle: doc.title, reportDescription: doc.description, reportSteps: doc.stepsToReproduce, issueUrl: doc.issueUrl || null, replyTo, product: productOf(doc),
  });
  if (!result?.sent) {
    const suggestion = suggestEmailDomain(doc.reporterEmail);
    const hint = suggestion ? ` כנראה יש שגיאת הקלדה בכתובת (אולי התכוון ל-@${suggestion}?)` : '';
    if (result?.reason === 'recipient_rejected') {
      return { status: 422, body: { error: `שרת הדואר דחה את כתובת המייל של המדווח.${hint}`, field: 'reporterEmail' } };
    }
    return { status: 502, body: { error: `שליחת המייל נכשלה.${hint}` } };
  }

  const entry = { direction: 'out', byUserId: user.id || null, byName: user.name || '', subject: s, message: m, sentAt: deps.now || new Date() };
  await AppReport.updateOne({ reportId }, { $push: { contactLog: entry } });
  // המייל כבר נשלח — כשל ב-GitHub לא מכשיל את הפנייה
  // ה-issue במיקומו הנוכחי, גם אם הועבר לריפו אחר
  if (doc.issueNumber && githubForRepo(deps, repoOf(doc))) {
    await writeToIssue(deps, locationOf(doc), (github, number) => github.createComment(number, buildOutboundComment({ reportId, subject: s, message: m })), { source: 'contact' })
      .catch((err) => console.error(`App report ${reportId}: contact comment failed:`, err?.message));
  }
  return { status: 200, body: { success: true, entry: { ...entry, byUserId: entry.byUserId ? String(entry.byUserId) : null } } };
}

/**
 * תשובת מדווח שהגיעה מה-Email Worker. מחזיר {status, body}.
 * 404 = טוקן לא מוכר (ה-Worker מעביר אז את המייל לתיבה רגילה); כפילות לפי Message-ID מחזירה 200.
 * @param {unknown} raw
 * @param {{saveFile:Function, deleteFile:Function, config:object, githubFor?:Function, fetchImpl?:Function, now?:Date}} deps
 */
export async function ingestInboundReply(raw, deps) {
  const v = validateInboundPayload(raw);
  if (!v.ok) return { status: 422, body: { error: v.error, field: v.field } };
  const { token, from, subject, messageId, text, html, headers, attachments, images } = v.value;

  const doc = await AppReport.findOne({ replyToken: token }).select('reportId reporterEmail issueNumber triage').lean();
  if (!doc) return { status: 404, body: { error: 'unknown_token' } };
  if (isAutoReply(headers)) return { status: 200, body: { ok: true, status: 'ignored_auto', reportId: doc.reportId } };

  const now = deps.now || new Date();
  // כתובת אחרת מזו שבדיווח: נשמר לצוות, אבל לא מתפרסם ב-issue הציבורי בלי בדיקה
  const fromReporter = Boolean(from && doc.reporterEmail && from === normalizeEmailInput(doc.reporterEmail).toLowerCase());
  // דיווח שלא נפתח (או שעוד בבדיקה): התשובה עוברת לבדיקה, ומתפרסמת רק אם ה-issue ייפתח
  const forTriage = ['pending', 'held'].includes(doc.triage?.state);
  const duplicate = { status: 200, body: { ok: true, status: 'duplicate', reportId: doc.reportId } };
  // ה-Worker שולח שוב אחרי כל כשל: בודקים כפילות לפני שמירת התמונות
  if (messageId && images.length && await AppReport.exists({ reportId: doc.reportId, 'contactLog.messageId': messageId })) return duplicate;

  const tracker = trackingSaver(deps.saveFile);
  const imageRefs = [];
  try {
    for (const [i, image] of images.entries()) {
      const ext = IMAGE_TYPES[image.mimeType].ext;
      const saved = await tracker.save(image.buffer, `app-report-${doc.reportId}-reply-image-${i + 1}.${ext}`, image.mimeType, { appReportId: doc.reportId });
      imageRefs.push({
        gridfsId: saved.gridfsId, size: image.buffer.length, mimeType: image.mimeType, fileName: image.fileName,
        ...(fromReporter ? { publicToken: newImageToken() } : {}),
      });
    }
  } catch (err) {
    console.error('Inbound reply: image storage failed:', err?.message);
    await deleteSavedFiles(tracker.saved, deps.deleteFile);
    return { status: 500, body: { error: 'Failed to store attachments' } };
  }

  const entry = {
    direction: 'in', byName: '', subject, message: inboundMessageBody({ text, html }), sentAt: now,
    fromEmail: from || null, messageId, attachments, issueComment: fromReporter ? (forTriage ? 'triage' : 'pending') : 'held',
    ...(imageRefs.length ? { images: imageRefs } : {}),
  };
  const filter = { reportId: doc.reportId, ...(messageId ? { 'contactLog.messageId': { $ne: messageId } } : {}) };
  let upd;
  try {
    upd = await AppReport.updateOne(filter, {
      $push: { contactLog: entry },
      $set: { lastInboundAt: now, ...(imageRefs.length ? { 'payloadCleanup.purgedAt': null } : {}) },
    });
  } catch (error) {
    if (tracker.saved.length) {
      try {
        // The write may have committed before its acknowledgement was lost. Check
        // our own file IDs: a concurrent delivery may have stored the same Message-ID.
        const referenced = await AppReport.exists({
          reportId: doc.reportId, 'contactLog.images.gridfsId': { $in: tracker.saved },
        }).read('primary');
        if (!referenced) await deleteSavedFiles(tracker.saved, deps.deleteFile);
      } catch (reconcileError) {
        // If Mongo is still unavailable, preserve potentially referenced images.
        console.error('Inbound reply: could not verify image references after update failure:', reconcileError?.message);
      }
    }
    throw error;
  }
  if (!upd.modifiedCount) {
    // שני משלוחים של אותו מייל במקביל: רק אחד נשמר, והתמונות של השני נמחקות
    await deleteSavedFiles(tracker.saved, deps.deleteFile);
    return duplicate;
  }

  // תשובה מכתובת אחרת (המדווח ענה מחשבון אחר) מעוררת בדיקה רק כששאלנו וממתינים לתשובה, ולא מתפרסמת
  if (forTriage && (fromReporter || doc.triage?.awaitingReply)) {
    // המצב אולי השתנה בזמן השמירה (החלטה, פתיחה): קובעים לפי מה שיש עכשיו.
    // בדיקה שעוד רצה לא ראתה את התשובה; אם תחליט לא לפתוח — applyTriageDecision יבקש בדיקה חוזרת.
    const now2 = await AppReport.findOne({ reportId: doc.reportId }).select('triage issueNumber contactLog').lean();
    // תשובה זרה מפעילה בדיקה רק אם היא הראשונה מאז השאלה האחרונה; הבאות נשמרות בלי להפעיל
    const firstHeld = fromReporter ? null : heldRepliesAfterLastQuestion(now2?.contactLog).held[0];
    const firstForeign = Boolean(firstHeld) && (messageId ? firstHeld.messageId === messageId : new Date(firstHeld.sentAt).getTime() === now.getTime());
    if (now2?.triage?.state === 'held') {
      if (fromReporter || firstForeign) await requestRetriage(doc.reportId, deps, { requireAwaitingReply: !fromReporter });
    } else if (fromReporter && now2?.triage?.state !== 'pending' && now2?.issueNumber) {
      await releaseTriageReplies(doc.reportId);
      await postInboundComments(doc.reportId, deps).catch((err) => console.error('Inbound reply comment failed:', err?.message));
    }
  } else if (fromReporter && doc.issueNumber) {
    // GitHub לא זמין? התשובה כבר שמורה, וה-cron יפרסם אותה
    await postInboundComments(doc.reportId, deps).catch((err) => console.error('Inbound reply comment failed:', err?.message));
  }
  return { status: 200, body: { ok: true, status: 'stored', reportId: doc.reportId } };
}

/** מפרסם ב-issue את התשובות הממתינות של דיווח אחד. כל תשובה נתפסת (posting) לפני הפרסום, כדי שלא תתפרסם פעמיים. */
export async function postInboundComments(reportId, deps) {
  const result = { posted: 0, errors: 0 };
  const doc = await AppReport.findOne({ reportId }).select('reportId product issueNumber issueRepo contactLog').lean();
  // ה-issue במיקומו הנוכחי (ריפו + מספר): אותו מספר בריפו אחר הוא issue אחר
  if (!doc?.issueNumber || !githubForRepo(deps, repoOf(doc))) return result;
  for (const [i, c] of (doc.contactLog || []).entries()) {
    if (c.direction !== 'in' || c.issueComment !== 'pending') continue;
    const key = `contactLog.${i}`;
    const claimed = await AppReport.updateOne(
      { reportId, [`${key}.issueComment`]: 'pending' },
      { $set: { [`${key}.issueComment`]: 'posting' } },
    );
    if (!claimed.modifiedCount) continue;
    try {
      const text = buildInboundComment({ reportId, message: c.message, attachments: c.attachments, images: c.images || [] });
      const { url } = await writeToIssue(deps, locationOf(doc), (github, number) => github.createComment(number, text), { source: 'inbound' });
      await AppReport.updateOne({ reportId }, { $set: { [`${key}.issueComment`]: 'posted', [`${key}.issueCommentUrl`]: url } });
      result.posted += 1;
    } catch (err) {
      result.errors += 1;
      console.error(`App report ${reportId}: reply comment failed:`, err?.message);
      await AppReport.updateOne({ reportId }, { $set: { [`${key}.issueComment`]: 'pending' } });
    }
  }
  return result;
}

/** הסרה חלה על כל הדיווחים של אותה כתובת. */
export async function unsubscribeByToken(token, config) {
  const reportId = verifyUnsubscribeToken(token, config.unsubscribeSecret);
  if (!reportId) return { ok: false, reason: 'invalid_token' };
  const doc = await AppReport.findOne({ reportId }).select('reporterEmail').lean();
  if (!doc) return { ok: false, reason: 'not_found' };
  if (doc.reporterEmail) await AppReport.updateMany({ reporterEmail: storedEmailPattern(doc.reporterEmail) }, { $set: { unsubscribed: true } });
  else await AppReport.updateOne({ reportId }, { $set: { unsubscribed: true } });
  return { ok: true };
}
