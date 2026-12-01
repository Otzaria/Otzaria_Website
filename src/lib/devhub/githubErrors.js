/**
 * שגיאות GitHub באזור המפתחים: מה עובר מהשרת לתצוגה (רק סוג השגיאה וזמן האיפוס — לא ההודעה הגולמית,
 * שעלולה לכלול נתיבים) והניסוח בעברית לכל סוג. טהור — נבדק ב-github.robustness.test.mjs.
 *
 * kind:
 *   rate-limit  — הגענו למגבלת הבקשות של GitHub (ראשית או משנית); resetAt — מתי אפשר לנסות שוב
 *   unavailable — GitHub לא ענה (timeout, רשת) או החזיר 5xx, גם אחרי ניסיון חוזר
 *   auth        — הטוקן של השרת לא תקין או שאין לו הרשאה (401)
 *   error       — כל השאר
 */
const KINDS = new Set(['rate-limit', 'unavailable', 'auth', 'error'])

/** הצורה הבטוחה להעברה לרכיב: {kind, resetAt, timeout} */
export function githubErrorInfo(error) {
  const kind = KINDS.has(error?.kind) ? error.kind : 'error'
  return { kind, resetAt: Number.isFinite(error?.resetAt) ? error.resetAt : null, timeout: Boolean(error?.timeout) }
}

const timeText = (ms) => new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jerusalem' }).format(new Date(ms))

/** {title, description} בעברית; section — שם הלשונית (לא חובה) */
export function describeGithubError(info, section = '') {
  const prefix = section ? `${section}: ` : ''
  switch (info?.kind) {
    case 'rate-limit':
      return {
        title: `${prefix}הגענו למגבלת הבקשות של GitHub`,
        description: info.resetAt
          ? `GitHub מגביל את מספר הבקשות לשעה. אפשר לנסות שוב בשעה ${timeText(info.resetAt)} (שעון ישראל). בינתיים כל הנתונים זמינים ישירות ב-GitHub.`
          : 'GitHub מגביל את מספר הבקשות לשעה. נסו שוב בעוד כמה דקות. בינתיים כל הנתונים זמינים ישירות ב-GitHub.',
      }
    case 'unavailable':
      return {
        title: `${prefix}GitHub אינו זמין כרגע`,
        description: info.timeout
          ? 'GitHub לא ענה בזמן (ניסינו פעמיים). נסו שוב בעוד דקה.'
          : 'GitHub החזיר שגיאת שרת (ניסינו פעמיים). נסו שוב בעוד דקה.',
      }
    case 'auth':
      return {
        title: `${prefix}החיבור ל-GitHub נדחה`,
        description: 'הטוקן של השרת (GITHUB_DEVHUB_TOKEN) אינו תקין או שפג תוקפו. יש לפנות למנהל האתר.',
      }
    default:
      return { title: `${prefix}הטעינה מ-GitHub נכשלה`, description: 'נסו שוב בעוד דקה.' }
  }
}
