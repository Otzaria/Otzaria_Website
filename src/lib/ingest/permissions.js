/**
 * מודל ההרשאות של שירות הקליטה (הנחות לפני יצירת ה-GitHub App; שום אפליקציה לא נוצרה).
 *
 * 1. מינימום הרשאות לאפליקציה `Otzaria Project Sync`: Metadata, Issues, Pull requests, Checks, Actions = read (Repository);
 *    Projects = read & write (Organization). אין Contents, Administration, Members, Secrets, Workflows, ואין Issues/Pull
 *    requests write: השירות לא כותב תוויות, הערות, סטטוס issue או כל דבר בתוך מאגר. כתיבה היא רק ל-Projects.
 * 2. הרשאת האפליקציה לעולם לא מרחיבה הרשאת משתמש. האפליקציה רואה את כל המאגרים שהותקנה עליהם, והמשתמש לא. לכן:
 *    (א) רשומות הקליטה אינן מכילות כותרות, גופים או תוויות טקסטואליות, רק מזהים ומצבים;
 *    (ב) כל קריאה של האתר בשם צופה נעשית עם הרשאות הצופה עצמו (לא עם טוקן ההתקנה), וההרשאה האפקטיבית היא החיתוך
 *        user ∩ app (effectiveRepoAccess), לעולם לא האיחוד;
 *    (ג) הלוחות פרטיים, ו-GitHub עצמו מסתיר מצופה פריטים ממאגר שאינו רואה.
 * 3. התקנה על "All repositories" כדי שמאגר חדש יקלט (installation_repositories / repository.created). owner בלבד מתקין.
 */

export const APP_MANIFEST = Object.freeze({
  name: 'Otzaria Project Sync',
  repository: Object.freeze({ metadata: 'read', issues: 'read', pull_requests: 'read', checks: 'read', actions: 'read', statuses: 'read' }),
  organization: Object.freeze({ projects: 'write' }),
  events: Object.freeze(['issues', 'pull_request', 'pull_request_review', 'repository', 'check_suite', 'workflow_run', 'projects_v2_item']),
  repositorySelection: 'all',
})

const ALLOWED = { repository: new Map(Object.entries(APP_MANIFEST.repository)), organization: new Map(Object.entries(APP_MANIFEST.organization)) }
const RANK = { read: 1, write: 2, admin: 3 }

/** בודק הצהרת הרשאות של אפליקציה מול המינימום: כל הרשאה נוספת או גבוהה יותר היא בעיה. */
export function validateAppPermissions(declared) {
  const problems = []
  for (const scope of ['repository', 'organization']) {
    for (const [perm, level] of Object.entries(declared?.[scope] ?? {})) {
      const max = ALLOWED[scope].get(perm)
      if (!max) problems.push({ code: 'extra_permission', scope, perm, level })
      else if ((RANK[level] ?? 99) > RANK[max]) problems.push({ code: 'permission_too_high', scope, perm, level, max })
    }
  }
  return { ok: problems.length === 0, problems }
}

/**
 * בעיות בהרשאות שניתנו בפועל להתקנה (`installation.permissions` ב-webhook: מפה שטוחה, הרשאות ארגון עם הקידומת organization_):
 * הרשאה עודפת או גבוהה מהמינימום, והרשאה חסרה. Projects: write נדרש רק כשהכתיבה פעילה; בשלב הבדיקה read מספיק.
 */
export function installationPermissionProblems(granted, { needWrite = false } = {}) {
  const declared = { repository: {}, organization: {} }
  for (const [k, level] of Object.entries(granted ?? {})) {
    if (!level) continue
    const org = k.startsWith('organization_')
    declared[org ? 'organization' : 'repository'][org ? k.slice('organization_'.length) : k] = level
  }
  const { problems } = validateAppPermissions(declared)
  for (const t of PERMISSION_TIERS) {
    const need = needWrite ? t.live : t.dryRun
    const level = declared[t.scope][t.perm]
    if ((RANK[level] ?? 0) < RANK[need]) problems.push({ code: 'permission_missing', scope: t.scope, perm: t.perm, level: level ?? null, need })
  }
  return problems
}

/** ההרשאה האפקטיבית לצפייה במאגר: חיתוך. מאגר שהמשתמש לא רואה לא נחשף גם אם לאפליקציה יש גישה אליו. */
export function effectiveRepoAccess(userRepoNodeIds, appRepoNodeIds) {
  const app = new Set(appRepoNodeIds)
  return new Set([...userRepoNodeIds].filter((id) => app.has(id)))
}

/** מסנן רשומות לפי הרשאת הצופה (לא לפי הרשאת האפליקציה). */
export function filterForViewer(records, viewerRepoNodeIds) {
  const ok = new Set(viewerRepoNodeIds)
  return records.filter((r) => ok.has(r.repoNodeId))
}

/**
 * הפרדת ההרשאות לפי תפקיד (TASK-phase7 §16). כל שורה = הרשאה אחת, מי צריך אותה, ומאיזה שלב.
 * שלב dry-run (בדיקה בלי כתיבה): כל ההרשאות קריאה בלבד, כולל Projects: read. שלב live: רק Projects עולה ל-write.
 * הרשאות שאינן בטבלה (Issues write, Pull requests write, Contents, Administration, Members...) אסורות; כתיבה לאיסויים עבור
 * אוטומציות אחרות היא App נפרד, רק אם נדרש ואושר.
 */
export const PERMISSION_TIERS = Object.freeze([
  Object.freeze({ key: 'metadata', scope: 'repository', perm: 'metadata', dryRun: 'read', live: 'read', why: 'רשימת מאגרים, שם, ארכוב, נראות (חובה בכל App)' }),
  Object.freeze({ key: 'issues', scope: 'repository', perm: 'issues', dryRun: 'read', live: 'read', why: 'קריאת איסויים פתוחים, מזהים וסטטוס' }),
  Object.freeze({ key: 'pull_requests', scope: 'repository', perm: 'pull_requests', dryRun: 'read', live: 'read', why: 'קריאת PRs, סקירות, מבקשי סקירה, mergeable' }),
  Object.freeze({ key: 'checks', scope: 'repository', perm: 'checks', dryRun: 'read', live: 'read', why: 'מצב CI (check runs)' }),
  Object.freeze({ key: 'actions', scope: 'repository', perm: 'actions', dryRun: 'read', live: 'read', why: 'workflow_run, כולל PRs שממתינים לאישור הרצה' }),
  Object.freeze({ key: 'statuses', scope: 'repository', perm: 'statuses', dryRun: 'read', live: 'read', why: 'commit statuses בתוך statusCheckRollup' }),
  Object.freeze({ key: 'projects', scope: 'organization', perm: 'projects', dryRun: 'read', live: 'write', why: 'הוספת פריטים וכתיבת שדות בשני הלוחות. ההרשאה היחידה לכתיבה' }),
])

/**
 * מניפסט ליצירת האפליקציה (GitHub App manifest flow). לא יוצר דבר: רק מחזיר את ה-JSON שה-owner מגיש ל-GitHub.
 * stage: 'dry-run' (Projects: read, webhook כבוי) או 'live' (Projects: write, webhook פעיל).
 * @param {{webhookUrl: string, redirectUrl: string, homepageUrl?: string, stage?: 'dry-run'|'live'}} p
 */
export function buildGithubAppManifest({ webhookUrl, redirectUrl, homepageUrl = 'https://otzaria.org', stage = 'dry-run' }) {
  if (!/^https:\/\//.test(webhookUrl ?? '')) throw new TypeError('webhookUrl must be https')
  if (!/^https:\/\//.test(redirectUrl ?? '')) throw new TypeError('redirectUrl must be https')
  if (!['dry-run', 'live'].includes(stage)) throw new TypeError('stage must be dry-run or live')
  const permissions = {}
  for (const t of PERMISSION_TIERS) permissions[t.scope === 'organization' ? `organization_${t.perm}` : t.perm] = t[stage === 'live' ? 'live' : 'dryRun']
  return {
    name: APP_MANIFEST.name,
    url: homepageUrl,
    description: 'Reads issues and pull requests of the organization and mirrors them into the two private Projects. Writes only to Projects.',
    hook_attributes: { url: webhookUrl, active: stage === 'live' },
    redirect_url: redirectUrl,
    public: false,
    default_permissions: permissions,
    default_events: [...APP_MANIFEST.events],
  }
}
