/**
 * הלשוניות של אזור המפתחים ומי רואה כל אחת — לוגיקה טהורה (נבדקת ב-sections.test.mjs).
 *
 * audience:
 *   member    — כל משתמש מחובר. כל /library/developers דורש התחברות (protected-routes.js), כמו שאר
 *               /library/**: התוכן הסטטי (קטלוג, מילון, מסלול הצטרפות) אינו סודי, אבל ההתחברות
 *               שומרת על מוסכמת "/library/** פרטי ו-no-store", ובהמשך גם מונעת שימוש אנונימי
 *               בטוקן ה-GitHub של האתר. ההרשמה לאתר פתוחה לכל מי שרוצה לתרום.
 *   developer — מפתח או מנהל כללי בלבד (hasAppReportsAccess): התורים הפנימיים.
 */
import { libraryTitle } from '../pageTitle.js'
import { hasAppReportsAccess } from '../roles.js'

export const DEVHUB_BASE = '/library/developers'

/** @type {ReadonlyArray<{id:string, href:string, label:string, shortLabel?:string, icon:string, audience:'member'|'developer', requires?:'actions'|'take'|'rules'|'transfer'}>} */
export const DEVHUB_SECTIONS = Object.freeze([
  { id: 'overview', href: DEVHUB_BASE, label: 'מסלול הצטרפות', shortLabel: 'הצטרפות', icon: 'school', audience: 'member' },
  { id: 'hub', href: `${DEVHUB_BASE}/hub`, label: 'מרכז העבודה', shortLabel: 'מרכז', icon: 'dashboard', audience: 'member' },
  { id: 'mine', href: `${DEVHUB_BASE}/mine`, label: 'המשימות שלי', shortLabel: 'משימות שלי', icon: 'person', audience: 'member' },
  { id: 'account', href: `${DEVHUB_BASE}/account`, label: 'חשבון וחיבור GitHub', shortLabel: 'חשבון GitHub', icon: 'link', audience: 'member' },
  { id: 'mine-prs', href: `${DEVHUB_BASE}/mine/prs`, label: 'ה-PRs שלי', shortLabel: 'PRs שלי', icon: 'call_merge', audience: 'member' },
  { id: 'free-tasks', href: `${DEVHUB_BASE}/free-tasks`, label: 'משימות פנויות', shortLabel: 'פנויות', icon: 'volunteer_activism', audience: 'member', requires: 'take' },
  { id: 'repos', href: `${DEVHUB_BASE}/repos`, label: 'קטלוג המאגרים', shortLabel: 'מאגרים', icon: 'account_tree', audience: 'member' },
  { id: 'tasks', href: `${DEVHUB_BASE}/tasks`, label: 'משימות פתוחות', shortLabel: 'משימות', icon: 'task_alt', audience: 'member' },
  { id: 'issues', href: `${DEVHUB_BASE}/issues`, label: 'כל האיסויים', shortLabel: 'איסויים', icon: 'list_alt', audience: 'member' },
  { id: 'prs', href: `${DEVHUB_BASE}/prs`, label: 'כל ה-PR', shortLabel: 'PR', icon: 'merge', audience: 'member' },
  { id: 'reviews', href: `${DEVHUB_BASE}/reviews`, label: 'תור הסקירה', shortLabel: 'סקירה', icon: 'rate_review', audience: 'member' },
  { id: 'maintainer', href: `${DEVHUB_BASE}/maintainer`, label: 'תצוגת מתחזק', shortLabel: 'מתחזק', icon: 'manage_accounts', audience: 'member' },
  { id: 'glossary', href: `${DEVHUB_BASE}/glossary`, label: 'מילון מונחים', shortLabel: 'מילון', icon: 'label', audience: 'member' },
  { id: 'reports', href: `${DEVHUB_BASE}/reports`, label: 'דיווחי תוכנה', icon: 'bug_report', audience: 'developer' },
  { id: 'triage', href: `${DEVHUB_BASE}/queues/triage`, label: 'דיווחים לטיפול', shortLabel: 'דיווחים', icon: 'bug_report', audience: 'developer' },
  { id: 'transfer', href: `${DEVHUB_BASE}/queues/transfer`, label: 'תור העברות', shortLabel: 'העברות', icon: 'swap_horiz', audience: 'developer' },
  { id: 'resolved', href: `${DEVHUB_BASE}/queues/resolved`, label: 'אימות פתרונות', shortLabel: 'אימות', icon: 'fact_check', audience: 'developer' },
  { id: 'logs', href: `${DEVHUB_BASE}/queues/logs`, label: 'לוגים ואבחון', shortLabel: 'לוגים', icon: 'terminal', audience: 'developer' },
  { id: 'actions', href: `${DEVHUB_BASE}/actions`, label: 'פעולות', shortLabel: 'פעולות', icon: 'edit', audience: 'developer', requires: 'actions' },
  { id: 'rules', href: `${DEVHUB_BASE}/rules`, label: 'כללי הקצאה', shortLabel: 'כללים', icon: 'rule', audience: 'developer', requires: 'rules' },
  { id: 'queue-config', href: `${DEVHUB_BASE}/queue-config`, label: 'תורי אחריות', shortLabel: 'תורים', icon: 'inbox', audience: 'developer', requires: 'rules' },
  { id: 'transfer-tools', href: `${DEVHUB_BASE}/transfer`, label: 'העברה ושכפול', shortLabel: 'העברה', icon: 'swap_horiz', audience: 'developer', requires: 'transfer' },
])

/** כותרת הלשונית בדפדפן של דף באזור — אותו שם כמו בלשוניות. מזהה לא מוכר — שגיאה (לא כותרת ריקה) */
export function devhubPageTitle(id) {
  const section = DEVHUB_SECTIONS.find((s) => s.id === id)
  if (!section) throw new Error(`devhubPageTitle: אין לשונית "${id}"`)
  return libraryTitle(section.label, 'אזור המפתחים')
}

/** האם הצופה רשאי לראות לשונית מסוג audience */
export function canSeeAudience(user, audience) {
  if (!user) return false
  return audience === 'member' ? true : hasAppReportsAccess(user)
}

/**
 * הלשוניות שהצופה רואה, לפי הסדר. requires — לשונית שמאחורי מתג שרת, ומוצגת רק כשהוא דלוק:
 *   actions — חבילת הפעולות (DEVELOPER_HUB_ACTIONS_ENABLED);  take — DEVELOPER_HUB_AUTOMATION_TAKE (משימות פנויות);
 *   rules — DEVELOPER_HUB_AUTOMATION_RULES (כללי הקצאה);  transfer — DEVELOPER_HUB_TRANSFER_ENABLED (העברה ושכפול). בלי המתג — הלשונית לא מוצגת והדף עצמו מחזיר 404.
 * @param {{ actionsEnabled?: boolean, takeEnabled?: boolean, rulesEnabled?: boolean, transferEnabled?: boolean }} [opts]
 */
export function devhubTabs(user, { actionsEnabled = false, takeEnabled = false, rulesEnabled = false, transferEnabled = false } = {}) {
  const on = { actions: actionsEnabled, take: takeEnabled, rules: rulesEnabled, transfer: transferEnabled }
  return DEVHUB_SECTIONS.filter((s) => canSeeAudience(user, s.audience) && (!s.requires || on[s.requires]))
}

/** הלשונית הפעילה לפי הכתובת: ההתאמה הארוכה ביותר (כך ש-/repos לא נבלע ב-/) */
export function activeSectionId(pathname, sections = DEVHUB_SECTIONS) {
  const path = String(pathname || '').replace(/\/+$/, '')
  let best = null
  for (const s of sections) {
    if ((path === s.href || path.startsWith(s.href + '/')) && (!best || s.href.length > best.href.length)) best = s
  }
  return best?.id ?? null
}

/** ההסבר במסך "אין הרשאה" של התורים הפנימיים */
export const DEVELOPER_ONLY_TEXT = 'המסך פתוח למפתחים ולמנהל כללי. אם אתה אמור לראות אותו, פנה למנהל האתר.'


// One primary navigation row and one contextual sub-navigation row. All existing
// routes and role/feature filtering remain unchanged.
export const DEVHUB_GROUPS = Object.freeze([
  { id: 'work', label: 'עבודה', icon: 'dashboard', ids: ['hub', 'issues', 'prs', 'free-tasks'] },
  { id: 'personal', label: 'העבודה שלי', icon: 'person', ids: ['mine', 'mine-prs', 'account'] },
  { id: 'review', label: 'סקירה וטיפול', icon: 'rate_review', ids: ['reviews', 'reports', 'maintainer', 'triage', 'resolved'] },
  { id: 'management', label: 'כלי ניהול', icon: 'settings', ids: ['transfer-tools', 'actions', 'transfer', 'rules', 'queue-config', 'logs'] },
  { id: 'guide', label: 'מידע והצטרפות', icon: 'school', ids: ['overview', 'repos', 'tasks', 'glossary'] },
])
export function groupDevhubSections(tabs) {
  const byId = new Map(tabs.map((tab) => [tab.id, tab]))
  return DEVHUB_GROUPS.map((g) => ({ ...g, children: g.ids.map((id) => byId.get(id)).filter(Boolean) }))
    .filter((g) => g.children.length).map((g) => ({ ...g, href: g.children[0].href }))
}
