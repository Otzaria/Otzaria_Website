/**
 * טעינת מסך "משימות פנויות" (§32) בשרת: כל ה-issues הפתוחים במאגרים שהצופה רשאי לראות (אותו loadHubScreen של "כל האיסויים",
 * כולל ההרשאה לפני הכול), בקשות claim ממתינות מה-store, ותורי הניתוב (תווית route:<queue>) — ומהם המודל של FreeTasksView.
 * בקשות claim הן אישיות-לפריט ולא מכילות מאגר שהצופה לא רואה: הן נצמדות רק לפריטים שכבר סוננו להרשאה.
 * נבדק בלי רשת (loadScreen ו-store מוזרקים).
 */
import { loadHubScreen } from '../hub/loader.js'
import { buildFreeTasksModel } from './freeTasks.js'

/** בקשות take ממתינות לפי nodeId: { [nodeId]: [{ by, at }] } */
export async function pendingClaimsByNode(store) {
  const rows = await store.list('claims', { limit: 1000 })
  const out = {}
  for (const r of rows) {
    const v = r.value
    if (v?.status !== 'pending' || v.kind !== 'take' || !v.nodeId) continue
    ;(out[v.nodeId] ??= []).push({ by: v.claimant, at: v.createdAt })
  }
  return out
}

/**
 * תורי הניתוב: { [queue]: { he, owners:[login] } } מקובץ ההגדרות (רשימה ריקה כשלא הוגדר דבר — אז אחראי הניתוב משוער ממתחזקי המאגר).
 * ערכים לא תקינים נזרקים; לא ממציאים תור ולא בעלים.
 */
export function normalizeQueues(raw) {
  const out = {}
  for (const [name, q] of Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {})) {
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name) || !q || typeof q !== 'object') continue
    const he = typeof q.he === 'string' && q.he.trim() ? q.he.trim().slice(0, 60) : name
    const owners = (Array.isArray(q.owners) ? q.owners : []).filter((o) => typeof o === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(o))
    out[name] = { he, owners }
  }
  return out
}

/**
 * @param {{ github: object, access: object, org: string, catalogRepos: object[], store: any, viewerLogin: string|null, queues?: object,
 *   loadScreen?: typeof loadHubScreen }} deps
 */
export async function loadFreeTasks({ github, access, org, catalogRepos, store, viewerLogin, queues = {}, loadScreen = loadHubScreen }) {
  const data = await loadScreen({ github, access, org, catalogRepos, kind: 'issues', searchParams: '' })
  let pendingClaims = {}
  let claimsFailed = false
  try {
    pendingClaims = await pendingClaimsByNode(store)
  } catch {
    claimsFailed = true // בלי בקשות ממתינות המסך עדיין שימושי; מדווחים ולא נבלעים
  }
  const model = buildFreeTasksModel(data.items, { queues: normalizeQueues(queues), pendingClaims, viewerLogin })
  return { model, partial: data.partial, reasons: data.reasons, fetchedAt: data.fetchedAt, claimsFailed }
}
