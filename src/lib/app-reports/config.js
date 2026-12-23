/**
 * הגדרות דיווחי התוכנה. היעדים קבועים בקוד (products.js); בלי טוקן הדיווחים נשמרים כ-issuePending וה-cron ינסה שוב.
 */
import { PRODUCTS, DEFAULT_PRODUCT } from './products.js';
import { getGithubToken } from '../github/botToken.js';
import { updateReplyDomain } from '../update-notifications/topics.js';

export const DEFAULT_REPO = PRODUCTS[DEFAULT_PRODUCT].repo;
export const PUBLIC_SITE_URL = 'https://otzaria.org';

function dispatchToken(env) {
  const own = (env.APP_REPORTS_TRIAGE_DISPATCH_TOKEN || '').trim();
  if (own.toLowerCase() === 'off') return null;
  return own || getGithubToken(env);
}

function positiveMinutes(raw, fallback) {
  const n = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function labelAssignees(raw) {
  // שם התגית יכול להכיל נקודתיים (area:reader), ולכן המשתמש הוא מה שאחרי הנקודתיים האחרונות
  const pairs = String(raw).split(',').filter((p) => p.includes(':'))
    .map((p) => [p.slice(0, p.lastIndexOf(':')).trim(), p.slice(p.lastIndexOf(':') + 1).trim()]);
  return Object.fromEntries(pairs.filter(([label, user]) => label && user));
}

export function getAppReportsConfig(env = process.env) {
  const inboundSecret = (env.APP_REPORTS_INBOUND_SECRET || '').trim() || null;
  return {
    // הטוקן של כל כתיבות האתר (github/botToken.js); לבוט יש issues על הריפו של כל מוצר.
    githubToken: getGithubToken(env),
    // ריפו אוצריא, לתאימות; הריפו של כל מוצר — getProduct(key).repo
    repo: DEFAULT_REPO,
    webhookSecret: (env.APP_REPORTS_WEBHOOK_SECRET || '').trim() || null,
    unsubscribeSecret: env.NEXTAUTH_SECRET || null,
    siteUrl: (env.NEXTAUTH_URL || PUBLIC_SITE_URL).replace(/\/+$/, ''),
    // תשובות במייל: הדומיין שה-Email Worker של Cloudflare מקבל עבורו (למשל reply.otzaria.org),
    // והסוד שה-Worker שולח ל-/api/app-reports/inbound-email. בלי שניהם — המענה חוזר ל-SMTP_REPLY_TO.
    replyDomain: inboundSecret ? updateReplyDomain(env) : null,
    inboundSecret,
    // בדיקה אוטומטית של תקיעות וקריסות לפני הפתיחה (docs/app-reports/TRIAGE.md). בלי הסוד — נפתחות מיד כמו קודם.
    triageSecret: (env.APP_REPORTS_TRIAGE_SECRET || '').trim() || null,
    // repository_dispatch שמעיר את השירות מיד: כברירת מחדל הטוקן של האתר (יש לו הרשאה על מאגר השירות).
    // off — בלי הערה, והשירות מושך את התור בעצמו (למשל cron על שרת האתר).
    triageDispatchToken: dispatchToken(env),
    triageDispatchRepo: (env.APP_REPORTS_TRIAGE_DISPATCH_REPO || '').trim() || 'Otzaria/app-report-triage',
    // דיווחים ידניים (תקלה, הצעה) עוברים גם הם בדיקה לפני פתיחה
    triageManual: /^(1|true|on)$/i.test((env.APP_REPORTS_TRIAGE_MANUAL || '').trim()),
    triageWaitMs: positiveMinutes(env.APP_REPORTS_TRIAGE_WAIT_MINUTES, 60) * 60 * 1000,
    // מי משויך ל-issue שהבדיקה פתחה (דורש הרשאת triage לבוט במאגר)
    triageAssignee: (env.APP_REPORTS_TRIAGE_ASSIGNEE || '').trim() || 'palmoni5',
    // אחראי לפי תגית, גם בדיווח ידני: "תגית:משתמש,..." (ברירת מחדל: קישורים ל-Y-PLONI)
    triageLabelAssignees: labelAssignees(env.APP_REPORTS_TRIAGE_LABEL_ASSIGNEES ?? 'linker:Y-PLONI'),
    // דיווח חדש עם חתימה של issue שהועבר לריפו שאינו של מוצר: 1/true — מצטרף ל-issue הפתוח שם (דורש הרשאת כתיבה של
    // הטוקן באותו ריפו); כבוי (ברירת מחדל) — נפתח issue חדש באוצריא, כמו שהיה. ראו transferred-signature.js.
    attachToTransferredIssues: ['1', 'true'].includes((env.APP_REPORTS_ATTACH_TO_TRANSFERRED || '').trim().toLowerCase()),
  };
}
