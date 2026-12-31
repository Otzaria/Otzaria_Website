/**
 * הגדרות מערכת ה-AI — מנהל כללי בלבד.
 * GET → { settings } (בלי סודות: רק מקור ורמז של כל מפתח).
 * PUT → עדכון חלקי של מודלים, ברירת מחדל, כלים, מכסות ברירת מחדל, תקרה חודשית, הוראות נוספות ומאגרים פרטיים.
 *   expectedUpdatedAt (אופציונלי) — עדכון מותנה; 409 כשמנהל אחר שמר בינתיים. כל שינוי נרשם ביומן לפי תחום.
 * הבדיקה עצמה — src/lib/ai/adminSettings.js (טהור, עם טסטים).
 */
import { requireAiAdmin, aiJson, aiError } from '@/lib/ai/access'
import { getAiSettings } from '@/lib/ai/settings'
import { listOrgRepos, githubConfigured } from '@/lib/ai/githubApi'
import { logAiAction } from '@/lib/ai/audit'
import { validateSettingsPatch, checkPrivateRepos } from '@/lib/ai/adminSettings'
import { adminSettingsView, applySettingsUpdate } from '@/lib/ai/adminStore'

export const dynamic = 'force-dynamic'

export async function GET() {
  const gate = await requireAiAdmin()
  if (!gate.ok) return gate.response
  try {
    return aiJson({ settings: adminSettingsView(await getAiSettings()) })
  } catch (err) {
    console.error('AI admin settings GET failed:', err?.message)
    return aiError(500, 'לא הצלחנו לטעון את ההגדרות')
  }
}

/** השמות החדשים ברשימת ההיתר מול רשימת המאגרים של הארגון; מאגר שלא נמצא — ניסיון נוסף בלי מטמון */
async function resolveAllowlist(allowlist) {
  if (!allowlist.newNames.length) return { ok: true, names: allowlist.names }
  if (!githubConfigured()) return { ok: false, status: 409, error: 'אין חיבור ל-GitHub בשרת, ולכן אי אפשר לאשר מאגרים חדשים כרגע (אפשר רק להסיר).' }
  let repos
  try {
    repos = await listOrgRepos()
    const known = new Set(repos.map((r) => r.name.toLowerCase()))
    if (allowlist.newNames.some((n) => !known.has(n.toLowerCase()))) repos = await listOrgRepos({ force: true })
  } catch (err) {
    console.error('AI admin settings: listOrgRepos failed:', err?.message)
    return { ok: false, status: 502, error: 'לא הצלחנו לקבל את רשימת המאגרים מ-GitHub. נסו שוב בעוד רגע.' }
  }
  return checkPrivateRepos(allowlist.names, allowlist.newNames, repos)
}

export async function PUT(request) {
  const gate = await requireAiAdmin()
  if (!gate.ok) return gate.response
  const body = await request.json().catch(() => undefined)
  try {
    const settings = await getAiSettings()
    const v = validateSettingsPatch(body, settings)
    if (!v.ok) return aiError(v.status, v.error)

    const update = { ...v.update }
    let reposAudit = null
    if (v.allowlist) {
      const r = await resolveAllowlist(v.allowlist)
      if (!r.ok) return aiError(r.status, r.error)
      update.privateRepoAllowlist = r.names
      const fresh = new Set(v.allowlist.newNames.map((n) => n.toLowerCase()))
      reposAudit = { added: r.names.filter((n) => fresh.has(n.toLowerCase())), removed: v.allowlist.removed }
    }

    const res = await applySettingsUpdate(update, v.expectedUpdatedAt)
    if (res.conflict) return aiError(409, 'ההגדרות שונו בינתיים (כנראה על ידי מנהל אחר). רעננו את המסך ונסו שוב.', { code: 'conflict' })

    if (v.audit.models) await logAiAction(gate.user, 'settings.models', { details: v.audit.models })
    if (v.audit.general) await logAiAction(gate.user, 'settings.general', { details: v.audit.general })
    if (reposAudit && (reposAudit.added.length || reposAudit.removed.length)) await logAiAction(gate.user, 'settings.repos', { details: reposAudit })

    return aiJson({ settings: adminSettingsView(res.settings) })
  } catch (err) {
    console.error('AI admin settings PUT failed:', err?.message)
    return aiError(500, 'לא הצלחנו לשמור את ההגדרות')
  }
}
