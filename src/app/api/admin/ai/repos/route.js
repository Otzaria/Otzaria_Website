/**
 * מאגרי הארגון ב-GitHub — לרשימת ההיתר של המאגרים הפרטיים (מנהל כללי בלבד).
 * GET ?refresh=1 → { configured, repos: [{ name, private, archived, description, allowed }], missing }
 * ציבוריים מותרים תמיד; missing — שמות ברשימת ההיתר שכבר לא נמצאים בארגון (נמחקו, שונה שמם, או שלבוט אין גישה).
 * refresh=1 — בלי המטמון בזיכרון (10 דקות).
 */
import { requireAiAdmin, aiJson, aiError } from '@/lib/ai/access'
import { getAiSettings } from '@/lib/ai/settings'
import { listOrgRepos, githubConfigured } from '@/lib/ai/githubApi'
import { isRepoAllowed } from '@/lib/ai/githubEdits'

export const dynamic = 'force-dynamic'

export async function GET(request) {
  const gate = await requireAiAdmin()
  if (!gate.ok) return gate.response
  if (!githubConfigured()) return aiJson({ configured: false, repos: [], missing: [] })
  try {
    const force = new URL(request.url).searchParams.get('refresh') === '1'
    const [settings, all] = await Promise.all([getAiSettings(), listOrgRepos({ force })])
    const allowlist = settings?.privateRepoAllowlist || []
    const repos = all
      .map((r) => ({ name: r.name, private: r.private, archived: r.archived, description: r.description, allowed: isRepoAllowed(r, allowlist) }))
      .sort((a, b) => Number(b.private) - Number(a.private) || a.name.localeCompare(b.name))
    const known = new Set(all.map((r) => r.name.toLowerCase()))
    return aiJson({ configured: true, repos, missing: allowlist.filter((n) => !known.has(String(n).toLowerCase())) })
  } catch (err) {
    console.error('AI admin repos failed:', err?.message)
    return aiError(502, 'לא הצלחנו לקבל את רשימת המאגרים מ-GitHub. נסו שוב בעוד רגע.')
  }
}
