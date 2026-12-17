/**
 * טקסט ה-issue הציבורי ב-GitHub. לעולם לא נכנסים לכאן מייל, אבחון או תוכן הלוג.
 */
import { redactPersonalData, REDACTION_PLACEHOLDER_RE } from './redact.js';
import { PUBLIC_SITE_URL } from './config.js';

export const TYPE_LABELS_HE = Object.freeze({ bug: 'תקלה', crash: 'קריסה', performance: 'ביצועים', suggestion: 'הצעה' });
export const TRIGGER_LABELS_HE = Object.freeze({ manual: 'ידני', crash_prompt: 'אחרי קריסה', auto_crash: 'אוטומטי' });

const MAX_TITLE_CHARS = 250;
export const GITHUB_BODY_LIMIT = 65536;

export const reportPageUrl = (reportId) => `${PUBLIC_SITE_URL}/library/admin/app-reports/${encodeURIComponent(reportId)}`;

// auto-report: נשלח בלי פעולה של המשתמש (auto_crash). התווית קיימת בריפו — טוקן בלי triage לא יוצר תוויות חדשות.
export const issueLabels = (report) => [
  'from-app', report.type, `platform:${report.platform}`,
  ...(report.trigger === 'auto_crash' ? ['auto-report'] : []),
];

// טקסט משתמש: בלי מייל, נתיב עם שם משתמש, טלפון, שם מחשב, IP או טוקן,
// בלי תיוג משתמשי GitHub ובלי סימונים שמתחזים למרקרים שלנו
export function sanitizeUserText(text, options) {
  return redactPersonalData(text, options)
    .replace(/<!--/g, '&lt;!--')
    .replace(/-->/g, '--&gt;')
    .replace(/@(?=[A-Za-z0-9])/g, '@​');
}

/**
 * HTML או גדר קוד בטקסט המדווח עלולים להשאיר הקשר פתוח שיבלע פענוח שמצורף בסוף.
 * משאירים אותם כפי שנשלחו ומפרסמים את הפענוח בנפרד, גם כשהתחביר נראה מאוזן:
 * הפרדה בטוחה של Markdown שרירותי מחייבת פענוח מלא, ולא ניחוש של תג סוגר.
 * החתימה אינה נבדקת כאן: codeBlock כבר תוחם אותה בגדר ארוכה מתוכן החתימה.
 * הסימונים שההשמטה משאירה (<user>, <phone>...) הם תג בודד שאינו פותח הקשר, ולכן אינם נספרים.
 */
export function canAppendTriage(report, { isMerge = false, withTitle = false } = {}) {
  return ['description', 'appVersion', 'libraryVersion', 'osVersion', 'arch', ...(isMerge ? [] : ['stepsToReproduce']), ...(withTitle ? ['title'] : [])]
    .every((field) => !/<|`{3}|~{3}/.test(sanitizeUserText(report[field]).replace(REDACTION_PLACEHOLDER_RE, '')));
}

const tableCell = (text, options) => sanitizeUserText(text, options).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

function codeBlock(lines) {
  const content = lines.join('\n');
  const longest = Math.max(0, ...(content.match(/`+/g) || []).map((m) => m.length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}\n${content}\n${fence}`;
}

// דיווח ביצועים שלא נשלח ידנית — תקיעת ממשק (Windows "לא מגיב", ANR באנדרואיד)
export function isHangReport(report) {
  return report.type === 'performance' && report.trigger !== 'manual';
}

export function isCrashReport(report) {
  return report.type === 'crash' || (report.trigger !== 'manual' && !isHangReport(report));
}

export function triggerLabel(report) {
  if (report.trigger === 'crash_prompt' && isHangReport(report)) return 'אחרי תקיעה';
  return TRIGGER_LABELS_HE[report.trigger] || report.trigger;
}

function titlePrefix(report) {
  if (isHangReport(report)) return '[תקיעה]';
  return isCrashReport(report) ? '[קריסה]' : '[דיווח מהתוכנה]';
}

export function buildIssueTitle(report) {
  const prefix = titlePrefix(report);
  const title = `${prefix} ${sanitizeUserText(report.title).replace(/\s+/g, ' ').trim()}`;
  // GitHub דוחה כותרת ארוכה מ-256 תווים, והניקוי מאריך את הטקסט (מייל, @, <!--)
  return [...title].length > MAX_TITLE_CHARS ? `${[...title].slice(0, MAX_TITLE_CHARS - 1).join('')}…` : title;
}

export function buildMarkers(report) {
  const lines = [`<!-- app-report: ${report.reportId} -->`];
  if (report.signatureHash) lines.push(`<!-- app-signature: ${report.signatureHash} -->`);
  lines.push(`<!-- app-labels: ${issueLabels(report).join(', ')} -->`);
  return lines.join('\n');
}

/** שורת גרסת הספרייה, רק כשהיא ידועה: דיווחים ישנים בלעדיה לא מקבלים שורה ריקה. */
function libraryVersionRows(report) {
  return report.libraryVersion ? [`| גרסת ספרייה | ${tableCell(report.libraryVersion, { versionField: true })} |`] : [];
}

function osCell(report) {
  const extra = [tableCell(report.osVersion, { versionField: true }), report.arch ? `(${tableCell(report.arch)})` : ''].filter(Boolean).join(' ');
  const platform = tableCell(report.platform);
  return extra ? `${platform} ${extra}` : platform;
}

export const publicImageUrl = (token) => `${PUBLIC_SITE_URL}/api/app-reports/images/${encodeURIComponent(token)}`;

// ה-API של GitHub אינו מקבל קבצים, ולכן התמונות מוטמעות מקישור ציבורי באתר.
function imagesSection(report) {
  const images = (report.fileIds?.images || []).filter((img) => img.publicToken);
  if (!images.length) return null;
  return ['### צילומי מסך', ...images.map((img, i) => `![צילום מסך ${i + 1}](${publicImageUrl(img.publicToken)})`)].join('\n\n');
}

/** @param {{previousIssueNumber?: number|null}} [opts] */
export function buildIssueBody(report, { previousIssueNumber = null } = {}) {
  const parts = [];
  parts.push('### תיאור');
  parts.push(report.description ? sanitizeUserText(report.description) : '_(ללא תיאור)_');
  if (report.stepsToReproduce) {
    parts.push('### שלבים לשחזור');
    parts.push(sanitizeUserText(report.stepsToReproduce));
  }
  parts.push([
    '| פרט | ערך |',
    '|---|---|',
    `| סוג | ${TYPE_LABELS_HE[report.type] || report.type} |`,
    `| גרסה | ${tableCell(report.appVersion, { versionField: true })} |`,
    ...libraryVersionRows(report),
    `| מערכת הפעלה | ${osCell(report)} |`,
    `| מקור | ${triggerLabel(report)} |`,
  ].join('\n'));
  if (report.signature?.exceptionType) {
    parts.push('### חתימה');
    parts.push(codeBlock([report.signature.exceptionType, ...(report.signature.frames || [])].map(sanitizeUserText)));
  }
  const images = imagesSection(report);
  if (images) parts.push(images);
  if (previousIssueNumber) parts.push(`קודם: #${previousIssueNumber}`);
  parts.push(`[הדוח המלא והקבצים (למפתחים)](${reportPageUrl(report.reportId)})`);
  parts.push(buildMarkers(report));
  return parts.join('\n\n');
}

export function buildMergeComment(report) {
  const parts = [];
  parts.push('**דיווח נוסף עם אותה חתימה**');
  parts.push([
    '| פרט | ערך |',
    '|---|---|',
    `| גרסה | ${tableCell(report.appVersion, { versionField: true })} |`,
    ...libraryVersionRows(report),
    `| מערכת הפעלה | ${osCell(report)} |`,
    `| מקור | ${triggerLabel(report)} |`,
  ].join('\n'));
  if (report.description) parts.push(sanitizeUserText(report.description));
  const images = imagesSection(report);
  if (images) parts.push(images);
  parts.push(`[הדוח המלא והקבצים (למפתחים)](${reportPageUrl(report.reportId)})`);
  parts.push(`<!-- app-report: ${report.reportId} -->`);
  return parts.join('\n\n');
}

/** דיווח שהבדיקה צירפה ל-issue קיים בלי לפתוח: הדיווח עצמו, לפני הפענוח, כדי שהמתחזק יראה מה נכתב. */
export function buildLinkedReportComment(report) {
  const parts = ['**דיווח נוסף שצורף לכרטיס הזה**'];
  if (report.title) parts.push(`**${sanitizeUserText(report.title).replace(/\s+/g, ' ').trim()}**`);
  parts.push(report.description ? sanitizeUserText(report.description) : '_(ללא תיאור)_');
  if (report.stepsToReproduce) {
    parts.push('### שלבים לשחזור');
    parts.push(sanitizeUserText(report.stepsToReproduce));
  }
  parts.push([
    '| פרט | ערך |',
    '|---|---|',
    `| סוג | ${TYPE_LABELS_HE[report.type] || report.type} |`,
    `| גרסה | ${tableCell(report.appVersion, { versionField: true })} |`,
    ...libraryVersionRows(report),
    `| מערכת הפעלה | ${osCell(report)} |`,
    `| מקור | ${triggerLabel(report)} |`,
  ].join('\n'));
  const images = imagesSection(report);
  if (images) parts.push(images);
  parts.push(`[הדוח המלא והקבצים (למפתחים)](${reportPageUrl(report.reportId)})`);
  parts.push(`<!-- app-report: ${report.reportId} -->`);
  return parts.join('\n\n');
}
