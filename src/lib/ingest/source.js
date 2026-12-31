/**
 * שדה "מקור" של פריט: מי יצר אותו. ארבעה ערכים בלבד: human / automation / agent / unknown.
 * עותק של implementation/project/source-classify.mjs (מאגר הביקורת) עם שתי הרחבות: (1) "unknown" כשאין מחבר (חשבון שנמחק,
 * ghost). מקור לא ידוע לעולם אינו נחשב אוטומציה ולעולם אינו מוחרג; הוא נקלט ומסומן. (2) התווית auto-report קובעת אוטומציה
 * לפני כל כלל אחר: זה דיווח שנשלח בלי פעולה של אדם (app-reports, trigger=auto_crash), גם אם הטוקן שפתח אותו שייך לאדם, וגם אם
 * בלוג המצורף יש טקסט שנראה כחתימת סוכן. לכן הפילטר `-מקור:אוטומציה` מסתיר את כולם.
 *
 * כללים (לפי הסדר): דיווח אוטומטי (auto-report) ← סוכן (login של אפליקציית סוכן, ענף codex/claude/..., תווית, חתימה בגוף) ← אוטומציה (Bot, [bot],
 * חשבון שירות, ענף dependabot/renovate...) ← אדם. חריג: דיווח שאדם כתב ובוט רק העביר (from-app / from-forum) הוא אדם.
 * הפונקציה לא שומרת כלום מהגוף: הגוף משמש לסיווג בלבד ונזרק.
 */

export const SOURCE_KEYS = Object.freeze(['human', 'automation', 'agent', 'unknown'])
/** שמות האפשרויות בשדה "מקור" של ה-Project. "לא ידוע" אינה קיימת בלוח היום (3 אפשרויות); ראו README, אישור owner. */
export const SOURCE_OPTION_NAMES = Object.freeze({ human: 'אדם', automation: 'אוטומציה', agent: 'סוכן', unknown: 'לא ידוע' })

const AGENT_LOGINS = /^(copilot|copilot-swe-agent(\[bot\])?|chatgpt-codex-connector(\[bot\])?|codex(\[bot\])?|claude(\[bot\])?|anthropic-claude(\[bot\])?|cursor(\[bot\])?|cursor-agent(\[bot\])?|devin-ai-integration(\[bot\])?|google-labs-jules(\[bot\])?)$/i
const AUTOMATION_LOGINS = /^(github-actions|dependabot|renovate|otzaria-bot|OtzariaBot|otzaria-dev|Bot-Issues|menase-laazor|web-flow)$/i
const AGENT_BRANCH = /^(codex|claude|copilot|cursor|devin|jules)[/-]/i
const AUTOMATION_BRANCH = /^(dependabot|renovate)\/|^release-please--|^create-pull-request\/|^gh-readonly-queue\//i
const AGENT_BODY = /Generated with \[Claude Code\]|Co-Authored-By: Claude|chatgpt\.com\/codex|Codex Task|copilot-swe-agent|Created by Cursor|cursor\.com\/agents|devin\.ai\/sessions/i
const AGENT_LABELS = new Set(['codex', 'ai-agent', 'ai-generated'])
const RELAY_LABELS = new Set(['from-app', 'from-forum'])
const AUTO_REPORT_LABEL = 'auto-report'

/**
 * @param {{author?:{login?:string,type?:string}|null, headRef?:string, labels?:string[], body?:string}} x
 * @returns {{key:'human'|'automation'|'agent'|'unknown', reason:string}}
 */
export function classifySource(x = {}) {
  const login = x.author?.login ?? ''
  const type = x.author?.type ?? ''
  const ref = x.headRef ?? ''
  const labels = (x.labels ?? []).map((l) => String(l).toLowerCase())
  const r = (key, reason) => ({ key, reason })
  if (labels.includes(AUTO_REPORT_LABEL)) return r('automation', 'auto-report label')
  if (AGENT_LOGINS.test(login)) return r('agent', `agent app author ${login}`)
  if (AGENT_BRANCH.test(ref)) return r('agent', `agent branch ${ref.split(/[/-]/)[0]}`)
  if (labels.some((l) => AGENT_LABELS.has(l))) return r('agent', 'agent label')
  if (x.body && AGENT_BODY.test(x.body)) return r('agent', 'agent trailer in body')
  const botAuthor = type === 'Bot' || /\[bot\]$/i.test(login) || AUTOMATION_LOGINS.test(login)
  if (botAuthor && labels.some((l) => RELAY_LABELS.has(l))) return r('human', `user report relayed by ${login}`)
  if (type === 'Bot' || /\[bot\]$/i.test(login)) return r('automation', `bot author ${login}`)
  if (AUTOMATION_LOGINS.test(login)) return r('automation', `service account ${login}`)
  if (AUTOMATION_BRANCH.test(ref)) return r('automation', `bot branch ${ref}`)
  if (!login || login.toLowerCase() === 'ghost') return r('unknown', 'no author (deleted account)')
  return r('human', 'human author')
}
