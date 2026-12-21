/**
 * הבדיקה האוטומטית של תקיעות וקריסות לפני פתיחת issue (docs/app-reports/TRIAGE.md): מי נבדק,
 * הערת השירות, ובדיקת ההחלטה שהוא מחזיר. בלי תלות ב-service.js, שמייבא מכאן.
 */
import AppReport from '../../models/AppReport.js';
import { GITHUB_BODY_LIMIT, buildLinkedReportComment, canAppendTriage, isCrashReport, isHangReport, sanitizeUserText } from './issue-text.js';
import { REDACTION_PLACEHOLDER_RE } from './redact.js';
import { resolveGithubToken } from '../github/botToken.js';
import { DEFAULT_PRODUCT, getProduct, isProductKey, originProductOf, productOf } from './products.js';
import { IssueMovedError } from './github.js';
import { locationFilter, relocateIfMoved, repoOf } from './transfer.js';
import { githubForRepo, locationOf } from './issue-location.js';

const DISPATCH_TIMEOUT_MS = 5000;
export const MAX_TRIAGE_RUNS = 5;

export const TRIAGE_VERDICTS = Object.freeze([
  'fixed', 'fix_pending', 'duplicate', 'external', 'no_info', 'ask_reporter', 'needs_human', 'needs_instrumentation',
  // יש החלטה מתועדת של הצוות (linkIssue הוא ה-issue שבו נכתבה)
  'decided',
  // דיווח ידני שלא נפתח: שייך למפתח של תוסף, או בקשת ספר בלי מקור המותר בהפצה
  'plugin_developer', 'needs_source',
]);
const CONFIDENCE = ['high', 'medium', 'low'];
const MAX_SUMMARY = 20000;
const MAX_QUESTIONS = 5;
const MAX_QUESTION = 500;
const MAX_LABELS = 3;
// תגיות תחום שהשירות מוסיף ל-issue שנפתח
const LABEL = /^(area:[a-z][a-z-]{1,30}|search|PDF|linker)$/;
const MAX_REPORTER_MESSAGE = 3000;

/** דיווחי אוצריא כשהשירות מוגדר: תקיעות וקריסות, ועם APP_REPORTS_TRIAGE_MANUAL גם דיווחים ידניים. */
export function needsTriage(report, config) {
  return Boolean(config?.triageSecret) && productOf(report) === DEFAULT_PRODUCT
    && (Boolean(config.triageManual) || isHangReport(report) || isCrashReport(report));
}

/** מצב "ממתין לבדיקה" חדש: הפרסום מחכה עד ההחלטה או עד deadline. */
export function pendingTriage(now, config, runs = 1) {
  return {
    state: 'pending', requestedAt: now, deadline: new Date(now.getTime() + config.triageWaitMs),
    decidedAt: null, runs, awaitingReply: false, questionsPending: false, questionsLeaseUntil: null, questionsSentAt: null,
    commentOnLink: false, followUp: null,
  };
}

/** מעיר את השירות מיד. כשל אינו מעכב דבר: השירות מושך את התור גם בעצמו. */
export async function dispatchTriage(reportId, { config, fetchImpl = fetch }) {
  if (!config?.triageDispatchToken) return { sent: false, reason: 'not_configured' };
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${config.triageDispatchRepo}/dispatches`, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${await resolveGithubToken(config.triageDispatchToken, config.triageDispatchRepo)}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'otzaria-app-reports',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ event_type: 'app-report', client_payload: { report: reportId } }),
      signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`App report ${reportId}: triage dispatch → ${res.status}`);
      return { sent: false, reason: `status_${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    console.error(`App report ${reportId}: triage dispatch failed:`, err?.message);
    return { sent: false, reason: 'network' };
  }
}

const fail = (field, error) => ({ ok: false, field, error });

export const TRIAGE_MARKER = '<!-- app-report-triage -->';
const BIDI_CONTROL_RE = /[\u202a-\u202e\u2066-\u2069]/g;
const reportMarker = (reportId) => `<!-- app-report-triage-report: ${reportId} -->`;
// תגובה בכפילות נכתבת בכל סבב: אחרי בדיקה חוזרת יש בה מידע חדש (למשל תשובת המדווח)
const linkMarker = (reportId, runs) => `<!-- app-report-triage-link: ${reportId}:${runs || 1} -->`;
const VERDICT_HE = {
  fixed: 'תוקן ב-dev', fix_pending: 'תיקון ב-PR פתוח', duplicate: 'כפול', external: 'סיבה חיצונית',
  no_info: 'אין מידע לפעול לפיו', ask_reporter: 'נדרש מידע מהמדווח', needs_human: 'דורש בדיקה',
  needs_instrumentation: 'צריך להוסיף מידע לדוחות', decided: 'הוחלט בעבר',
  plugin_developer: 'שייך למפתח התוסף', needs_source: 'בקשת ספר בלי מקור מותר בהפצה',
};
const CONFIDENCE_HE = { high: 'גבוהה', medium: 'בינונית', low: 'נמוכה' };

// <user>, <email>... כתג HTML גולמי נבלע בעיבוד Markdown של GitHub ("C:\Users\" בלי השם), ולכן כאן הם מוצגים כטקסט
const visiblePlaceholders = (text) => text.replace(REDACTION_PLACEHOLDER_RE, (m) => `&lt;${m.slice(1, -1)}&gt;`);

/** תגובת הפענוח ב-issue. בלי תיוג משתמשים, בלי מידע אישי ובלי סימונים שמתחזים למרקרים. */
export function triageComment(reportId, t) {
  // הפענוח נגזר גם מטקסט המדווח: בלי תווי כיוון שמסתירים טקסט (והם מוסרים לפני ההשמטה, כדי שלא יסתירו מייל
  // או טלפון ממנה), בלי מידע אישי (אותה השמטה כמו בשאר הטקסטים הציבוריים), ובלי תמונות שנטענות מבחוץ.
  // קישורים והפניות #123 נשארים בכוונה: הפענוח הוא Markdown שמפנה ל-PR-ים ול-issues.
  const summary = visiblePlaceholders(sanitizeUserText(String(t.summary || '').replace(BIDI_CONTROL_RE, '')))
    .replace(/!\[/g, '!\u200b[');
  const note = t.note ? visiblePlaceholders(sanitizeUserText(String(t.note).replace(BIDI_CONTROL_RE, ''))).replace(/<|>/g, '').replace(/!\[/g, '!\u200b[') : '';
  const footer = [`בדיקה אוטומטית · ${t.commentOnLink ? 'מידע חדש מדיווח נוסף · ' : ''}${VERDICT_HE[t.verdict] || t.verdict} · ודאות ${CONFIDENCE_HE[t.confidence] || t.confidence}`,
    note].filter(Boolean).join(' · ');
  const markers = t.commentOnLink ? `${reportMarker(reportId)}\n${linkMarker(reportId, t.runs)}` : reportMarker(reportId);
  return `${TRIAGE_MARKER}\n${summary}\n\n---\n<sub>${footer}</sub>\n\n${markers}`;
}

/** הבעלים המקורי נשאר merged=false גם אחרי שדיווחים אחרים צורפו לכרטיס שלו. */
export async function isSharedTriageIssue(doc) {
  return doc.triage?.state === 'forced' || Boolean(doc.mergedIntoExisting)
    || Boolean(await AppReport.exists({
      ...locationFilter(repoOf(doc), doc.issueNumber), reportId: { $ne: doc.reportId },
    }));
}

// רק דחייה מפורשת של ולידציה/הרשאה היא סופית; הגבלת קצב והעברה נשארות בתור.
function rejectedGithubWrite(err) {
  const message = String(err?.message || err);
  return (err?.status === 422 && !/abuse|spam|rate.?limit/i.test(message))
    || (err?.status === 403 && /resource not accessible|permission|not permitted/i.test(message));
}

/**
 * ההמשך ב-GitHub אחרי החלטה על דיווח שיש לו issue: תגובת פענוח (פעם אחת), שיוך או סגירה.
 * נקרא מיד אחרי ההחלטה, וה-cron משלים מה שנכשל.
 * @returns {Promise<'done'|'failed'|'skipped'>}
 */
export async function runTriageFollowUp(reportId, github, deps) {
  const now = new Date();
  const doc = await AppReport.findOneAndUpdate(
    {
      reportId, issueNumber: { $ne: null },
      $or: [{ 'triage.followUp.status': 'pending' }, { 'triage.followUp.status': 'running', 'triage.followUp.attemptAt': { $lt: new Date(now.getTime() - 10 * 60 * 1000) } }],
    },
    { $set: { 'triage.followUp.status': 'running', 'triage.followUp.attemptAt': now } },
    { returnDocument: 'after' },
  ).lean();
  if (!doc) return 'skipped';
  const f = doc.triage.followUp;
  // ה-issue במיקומו הנוכחי: אותו מספר בריפו אחר (או בריפו של מוצר, כשה-issue הועבר אל מחוץ לו) הוא issue אחר
  const loc = locationOf(doc);
  const client = github?.repo?.toLowerCase() === loc.repo.toLowerCase() ? github : githubForRepo(deps, loc.repo);
  try {
    if (!client) throw new Error('GitHub client unavailable');
    const comments = f.summaryPosted ? [] : await client.listComments(loc.number);
    const marker = doc.triage.commentOnLink ? linkMarker(reportId, doc.triage.runs) : reportMarker(reportId);
    if (!f.summaryPosted && !comments.some((c) => c.body.includes(marker))) {
      const decoded = triageComment(reportId, doc.triage);
      // צירוף בלי פתיחה: הדיווח עצמו לא פורסם ב-issue. מפרסמים אותו פעם אחת, עם הפענוח כשאפשר
      const reportText = doc.triage.commentOnLink && !comments.some((c) => c.body.includes(`<!-- app-report: ${reportId} -->`))
        ? buildLinkedReportComment(doc) : null;
      if (reportText && canAppendTriage(doc, { withTitle: true }) && reportText.length + decoded.length + 2 <= GITHUB_BODY_LIMIT) {
        await client.createComment(loc.number, `${reportText}\n\n${decoded}`);
      } else {
        if (reportText) await client.createComment(loc.number, reportText);
        await client.createComment(loc.number, decoded);
      }
    }
    // האחראי הכללי רק לתקיעות וקריסות; אחראי לתגית גם בדיווח ידני
    const assignees = f.assign ? [
      ...(isHangReport(doc) || isCrashReport(doc) ? [deps.config.triageAssignee] : []),
      ...(f.labels || []).map((l) => deps.config.triageLabelAssignees?.[l]).filter(Boolean),
    ] : [];
    let assignmentError = null;
    if (assignees.length) await client.addAssignees(loc.number, [...new Set(assignees)]).catch((err) => {
      if (!rejectedGithubWrite(err)) throw err;
      assignmentError = `שיוך: ${String(err?.message || err).slice(0, 200)}`;
    });
    // דחייה מפורשת של שם/הרשאה היא סופית. כשל זמני או 301 חייבים להגיע למסלול ההשלמה וההעברה.
    let labelError = null;
    if (f.labels?.length) await client.addLabels(loc.number, f.labels).catch((err) => {
      const message = String(err?.message || err);
      if (!rejectedGithubWrite(err)) throw err;
      labelError = `תגיות: ${message.slice(0, 200)}`;
    });
    // בודקים שוב בזמן הביצוע: דיווח נוסף יכול להצטרף בין ההחלטה לניסיון החוזר ב-cron.
    let notClosed = null;
    if (f.close && !await isSharedTriageIssue(doc)) {
      if (f.close === 'duplicate' && f.duplicateOf) {
        // מספר הכפילות נקבע בריפו שבו נקבע (duplicateOfRepo), לא בהכרח בריפו שבו ה-issue נמצא עכשיו.
        // סגירה ככפילות אינה מקשרת לכפילות ממאגר אחר (github.js), ולכן אחרי העברה לא סוגרים: ההחלטה נשמרת
        // בדיווח ובתגובה ב-issue, והסגירה נשארת למתחזק. ניסיון חוזר לא יועיל, ולכן ההמשך מסומן כהושלם עם הערה.
        const duplicateRepo = f.duplicateOfRepo || loc.repo;
        if (duplicateRepo.toLowerCase() !== loc.repo.toLowerCase()) {
          notClosed = `הכפילות ${duplicateRepo}#${f.duplicateOf} בריפו אחר מה-issue (${loc.repo}): לא נסגר`;
        } else {
          try {
            await client.closeAsDuplicate(loc.number, f.duplicateOf);
          } catch (err) {
            // הכפילות עצמה הועברה לריפו אחר: אותה הסיבה
            if (!(err instanceof IssueMovedError) || err.from?.number !== f.duplicateOf || err.from.number === loc.number) throw err;
            notClosed = `הכפילות ${duplicateRepo}#${f.duplicateOf} הועברה אל ${err.moved.repo}#${err.moved.number}: לא נסגר`;
          }
        }
      } else if (f.close === 'completed' || f.close === 'not_planned') await client.closeIssue(loc.number, f.close);
    }
    await AppReport.updateOne({ reportId }, { $set: { 'triage.followUp.status': 'done', 'triage.followUp.error': [notClosed, assignmentError, labelError].filter(Boolean).join('; ') || null } });
    return 'done';
  } catch (err) {
    console.error(`App report ${reportId}: triage follow-up failed:`, err?.message);
    await AppReport.updateOne({ reportId }, { $set: { 'triage.followUp.status': 'pending', 'triage.followUp.error': String(err?.message || err).slice(0, 500) } });
    // ה-issue הועבר ועוד לא נקלט (או הועבר שוב): מעבירים את הדיווחים ומנסים פעם אחת במיקום החדש. הכתיבה שנכשלה לא בוצעה.
    if (err?.status === 301 && client && !deps.relocationRetried) {
      const moved = await relocateIfMoved(client, loc, { now, source: 'triage' }).catch(() => null);
      if (moved) return runTriageFollowUp(reportId, null, { ...deps, relocationRetried: true });
    }
    return 'failed';
  }
}

/**
 * ההחלטה של השירות. open = לפתוח (או לצרף ל-issue פתוח עם אותה חתימה); hold = לא לפתוח.
 * @returns {{ok:true, value:{action:string, verdict:string, confidence:string, summary:string, questions:string[], linkIssue:number|null, commentOnLink:boolean, awaitingReply:boolean}}|{ok:false, field:string, error:string}}
 */
export function validateTriageDecision(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('body', 'object expected');
  const { action, verdict, confidence, summary, questions = [], linkIssue = null, commentOnLink = false, awaitingReply = false, note = '', runs = null,
    labels = [], reporterMessage = '' } = raw;
  if (runs !== null && !(Number.isSafeInteger(runs) && runs > 0)) return fail('runs', 'positive integer');
  if (action !== 'open' && action !== 'hold') return fail('action', 'open|hold');
  if (!TRIAGE_VERDICTS.includes(verdict)) return fail('verdict', 'unknown');
  if (!CONFIDENCE.includes(confidence)) return fail('confidence', 'high|medium|low');
  if (typeof summary !== 'string' || !summary.trim() || summary.length > MAX_SUMMARY) return fail('summary', `1..${MAX_SUMMARY} chars`);
  if (!Array.isArray(questions) || questions.length > MAX_QUESTIONS
    || !questions.every((q) => typeof q === 'string' && q.trim() && q.length <= MAX_QUESTION)) {
    return fail('questions', `up to ${MAX_QUESTIONS} strings of 1..${MAX_QUESTION} chars`);
  }
  if (linkIssue !== null && !(Number.isSafeInteger(linkIssue) && linkIssue > 0)) return fail('linkIssue', 'positive integer');
  if (typeof commentOnLink !== 'boolean') return fail('commentOnLink', 'boolean');
  if (commentOnLink && (linkIssue === null || awaitingReply === true)) return fail('commentOnLink', 'requires linkIssue, without awaitingReply');
  if (typeof awaitingReply !== 'boolean') return fail('awaitingReply', 'boolean');
  if (typeof note !== 'string' || note.length > 500) return fail('note', 'up to 500 chars');
  if (action === 'open' && (linkIssue !== null || awaitingReply)) return fail('action', 'linkIssue/awaitingReply only with hold');
  if (awaitingReply && !questions.length) return fail('awaitingReply', 'requires questions');
  if (!Array.isArray(labels) || labels.length > MAX_LABELS || !labels.every((l) => typeof l === 'string' && LABEL.test(l))) {
    return fail('labels', `up to ${MAX_LABELS} area labels`);
  }
  if (typeof reporterMessage !== 'string' || reporterMessage.length > MAX_REPORTER_MESSAGE) return fail('reporterMessage', `up to ${MAX_REPORTER_MESSAGE} chars`);
  if (reporterMessage.trim() && (action !== 'hold' || awaitingReply)) return fail('reporterMessage', 'only with hold, without awaitingReply');
  return {
    ok: true,
    value: {
      action, verdict, confidence, summary: summary.trim(), questions: questions.map((q) => q.trim()), linkIssue, commentOnLink, awaitingReply,
      note: note.trim(), runs, labels: [...new Set(labels)], reporterMessage: reporterMessage.trim(),
    },
  };
}

const MAX_SUBJECT_TITLE = 80;

/**
 * נושא עם כותרת הדיווח: נושא זהה לכמה דיווחים מאחד אותם בשרשור אחד ב-Gmail,
 * ותשובה בשרשור הולכת לכתובת המענה של המייל האחרון — של דיווח אחר.
 * מזהה הדיווח נשמר בשלמותו גם כשכותרות זהות או מתקצרות לאותו טקסט.
 */
export function reportMailSubject(base, title, reportId = '') {
  const clean = String(title ?? '').replace(/\s+/g, ' ').trim();
  const suffix = reportId ? ` [${reportId}]` : '';
  // contactLog ונושאי תשובות נכנסות מוגבלים ל-200 תווים; מזהי לקוחות יכולים להגיע ל-100.
  const titleLimit = Math.min(MAX_SUBJECT_TITLE, Math.max(0, 200 - base.length - 2 - suffix.length));
  const short = clean.length > titleLimit ? (titleLimit ? `${clean.slice(0, titleLimit - 1).trimEnd()}…` : '') : clean;
  const subject = short ? `${base}: ${short}` : base;
  return `${subject}${suffix}`;
}

/** מייל השאלות למדווח, בלשון פשוטה; note: הסבר על דיווח שלא נפתח, לפני השאלות. */
export function triageQuestionsMail(questions, note = '', title = '', reportId = '') {
  return {
    subject: reportMailSubject('שאלה קצרה על הדיווח ששלחת', title, reportId),
    message: [
      'שלום,',
      ...(note ? [note] : []),
      'תודה על הדיווח. כדי שנוכל לטפל בבעיה, נשמח לתשובה על השאלות הבאות:',
      ...questions.map((q, i) => `${i + 1}. ${q}`),
      'אפשר פשוט להשיב למייל הזה.',
    ].join('\n\n'),
  };
}

/** הסבר למדווח למה הדיווח לא נפתח (מהשירות, בלשון פשוטה); תשובה מפעילה בדיקה חוזרת. */
export function triageMessageMail(message, title = '', reportId = '') {
  return { subject: reportMailSubject('עדכון על הדיווח ששלחת', title, reportId), message: ['שלום,', message].join('\n\n') };
}

// קישור לכפילות שנשמר בדיווח שלא נפתח; בבדיקה חוזרת הוא מתבטל, וההחלטה החדשה קובעת מחדש
// (המוצר מוחזר ל-unlinkedFields: הוא השתנה אם הכפילות הועברה לריפו של מוצר אחר)
export const UNLINKED = Object.freeze({
  issueNumber: null, issueUrl: null, issueState: null, issueStateReason: null, issueClosedAt: null,
  mergedIntoExisting: false, suppressedAfterClose: false, notifiedClosedAt: null,
  // מיקום ה-issue הקודם (transfer.js): issue חדש או שיוך חדש הם תמיד בריפו של המוצר
  issueRepo: null, issueNodeId: null, issueLocationStatus: null, issueLocationError: null,
});

/**
 * ניתוק מ-issue (בדיקה חוזרת, פתיחה בכל זאת, שאלות שלא נשלחו): המיקום מתאפס, והמוצר חוזר למוצר ששלח את הדיווח.
 * `product` עוקב אחרי הריפו של ה-issue המקושר (transfer.js); בלי החזרה, issue חדש היה נפתח בריפו שאליו הועברה הכפילות.
 * ההיסטוריה (locationHistory) נשארת.
 */
export function unlinkedFields(doc) {
  const origin = doc?.locationHistory?.[0]?.product;
  return isProductKey(origin) ? { ...UNLINKED, product: origin } : UNLINKED;
}

/**
 * בדיקה חוזרת של דיווח שלא נפתח (המדווח השיב). ממתין שוב לפרסום, כך שגם אם השירות לא יענה — ייפתח.
 * @returns {Promise<boolean>} האם הבקשה נרשמה
 */
/**
 * תשובות מכתובת אחרת (`issueComment: 'held'`) שהגיעו אחרי השאלה האחרונה ששלחנו (`out`), לפי סדר ההתכתבות.
 * `beforeDate`: רק שאלות שנשלחו עד המועד הזה נחשבות "השאלה האחרונה" (לבדיקה שכבר רצה, שהשאלה החדשה שלה לא נחשבת).
 * בלי שאלה כלל: כל התשובות הזרות (`lastOut: -1`).
 */
export function heldRepliesAfterLastQuestion(contactLog, beforeDate = null) {
  const log = contactLog || [];
  let lastOut = -1;
  log.forEach((c, i) => {
    if ((c.direction || 'out') === 'out' && (!beforeDate || !c.sentAt || new Date(c.sentAt) <= new Date(beforeDate))) lastOut = i;
  });
  return { lastOut, held: log.slice(lastOut + 1).filter((c) => c.direction === 'in' && c.issueComment === 'held') };
}

// Keep the prior link's identity before retriage clears the live issue location.
// Legacy transferred records with no remaining location are ambiguous: never guess.
export function priorLinkedIssueRepo(doc) {
  if (!doc.triage?.linkedIssue) return null;
  if (doc.triage.linkedIssueRepo) return doc.triage.linkedIssueRepo;
  if (doc.triage.state === 'held' && doc.issueNumber === doc.triage.linkedIssue) return repoOf(doc);
  return !doc.locationHistory?.length ? getProduct(originProductOf(doc)).repo : null;
}

export async function requestRetriage(reportId, deps, { requireAwaitingReply = false } = {}) {
  const now = deps.now || new Date();
  const filter = { reportId, 'triage.state': 'held', ...(requireAwaitingReply ? { 'triage.awaitingReply': true } : {}) };
  const doc = await AppReport.findOne(filter).select('triage product locationHistory issueNumber issueRepo').lean();
  if (!doc) return false;
  const runs = (doc.triage.runs || 0) + 1;
  const next = { ...pendingTriage(now, deps.config, runs), linkedIssueRepo: priorLinkedIssueRepo(doc) };
  // המדווח השיב שוב ושוב: לא בודקים בלי סוף — נפתח ב-cron הבא
  if (runs > MAX_TRIAGE_RUNS) Object.assign(next, { state: 'opened', deadline: now, decidedAt: now, followUp: null });
  const upd = await AppReport.updateOne(
    { ...filter, 'triage.decidedAt': doc.triage.decidedAt },
    { $set: { ...unlinkedFields(doc), issuePending: true, issueError: null, triage: { ...doc.triage, ...next } } },
  );
  if (!upd.modifiedCount) return false;
  if (runs <= MAX_TRIAGE_RUNS) dispatchTriage(reportId, deps);
  return true;
}
