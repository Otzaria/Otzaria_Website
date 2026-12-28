/**
 * תצורת שירות הקליטה המרכזי (issues ו-PRs ← שני הלוחות). טהור: קורא רק מהסביבה שהועברה אליו.
 *
 * ברירת המחדל בטוחה: בלי משתני סביבה השירות רק מתכנן ורושם (dry-run). כתיבה ל-GitHub אפשרית רק כש-OTZ_INGEST_ENABLED=true
 * וגם OTZ_INGEST_DRY_RUN=false במפורש. כל ערך אחר = תכנון ולוג בלבד. ערך פגום זורק שגיאה (לא ברירת מחדל שקטה).
 *
 * מתגי כיבוי: OTZ_INGEST_DISABLE=all (או *) עוצר הכל; OTZ_INGEST_DISABLE=issues,pull_request.closed עוצר סוגי אירוע;
 * OTZ_INGEST_REPOS_ALLOW / OTZ_INGEST_REPOS_DENY מגבילים מאגרים (deny גובר). ובנוסף דגל kill בטבלת המצב (ראו service.js)
 * והשעיית ה-GitHub App עצמה (כיבוי מוחלט בלי קוד).
 */

import { parseRepoPolicy, RepoPolicyError } from './repoPolicy.js'

export class IngestConfigError extends Error {
  constructor(code, he, details = {}) {
    super(`${code}: ${he}`)
    this.name = 'IngestConfigError'
    this.code = code
    this.he = he
    this.details = details
  }
}
const fail = (code, he, details) => { throw new IngestConfigError(code, he, details) }

/** תקרות קשיחות: הערכים שנמדדו אצל GitHub (80 כתיבות לדקה, 500 לשעה, שנייה בין מוטציות). תצורה לא יכולה לעבור אותן. */
export const HARD_LIMITS = Object.freeze({ writesPerHour: 500, writesPerMinute: 80, minSpacingMs: 1000 })
export const DEFAULTS = Object.freeze({
  writesPerHour: 400,
  writesPerMinute: 60,
  spacingMs: 1100,
  graphqlPointsPerMinute: 600,
  closedWindowDays: 30,
  closedBackfillDays: 0, // קליטה ראשונית: פתוחים בלבד (TASK-phase7 §3). >0 = גם סגורים בחלון הזה
  scanRetryBaseMs: 15 * 60 * 1000,
  scanRetryMaxMs: 6 * 3600 * 1000,
  scanFailureAlertAttempts: 3,
  archiveClosedAfterDays: 90,
  breakerFailures: 10,
  breakerPauseMs: 15 * 60 * 1000,
  maxWritesPerItemPerDay: 30,
  maxBodyBytes: 2 * 1024 * 1024,
  deliveryTtlMs: 7 * 24 * 3600 * 1000,
  deliveryLeaseMs: 60 * 1000,
  opLeaseMs: 5 * 60 * 1000,
  maxAttempts: 6,
  deletedAfterMissingRuns: 3,
  deletedAfterMissingMs: 24 * 3600 * 1000,
  tombstoneDays: 30,
  alertDiffItems: 5,
  alertQuotaFraction: 0.2,
  alertQueueAgeMs: 30 * 60 * 1000,
  alertVanishedItems: 5,
})

function intEnv(env, name, def, { min = 1, max = Infinity } = {}) {
  const raw = env[name]
  if (raw == null || String(raw).trim() === '') return def
  const s = String(raw).trim()
  if (!/^\d{1,9}$/.test(s)) fail('invalid_number', `${name}: חייב להיות מספר שלם חיובי (התקבל "${s}")`, { name })
  const n = Number(s)
  if (n < min || n > max) fail('number_out_of_range', `${name}: מחוץ לטווח ${min}-${max} (התקבל ${n})`, { name, n })
  return n
}
function loadPolicy(env) {
  try { return parseRepoPolicy(env.OTZ_INGEST_REPO_POLICY) } catch (e) {
    if (e instanceof RepoPolicyError) fail('invalid_repo_policy', `OTZ_INGEST_REPO_POLICY: ${e.he}`, e.details)
    throw e
  }
}
function listEnv(env, name) {
  const raw = env[name]
  if (raw == null || String(raw).trim() === '') return []
  return String(raw).split(',').map((s) => s.trim()).filter(Boolean)
}
const lower = (a) => a.map((s) => s.toLowerCase())

/**
 * @param {Record<string,string|undefined>} env
 * @param {{org?: string}} [opts] org נלקח בדרך כלל מ-projectsConfig.org
 */
export function loadIngestConfig(env = process.env, { org = 'Otzaria' } = {}) {
  const enabled = String(env.OTZ_INGEST_ENABLED ?? '').trim() === 'true'
  const dryRunExplicitFalse = String(env.OTZ_INGEST_DRY_RUN ?? '').trim() === 'false'
  const writesAllowed = enabled && dryRunExplicitFalse
  const disable = lower(listEnv(env, 'OTZ_INGEST_DISABLE'))
  const writesPerHour = intEnv(env, 'OTZ_INGEST_WRITES_PER_HOUR', DEFAULTS.writesPerHour, { max: HARD_LIMITS.writesPerHour })
  const writesPerMinute = intEnv(env, 'OTZ_INGEST_WRITES_PER_MINUTE', DEFAULTS.writesPerMinute, { max: HARD_LIMITS.writesPerMinute })
  const spacingMs = intEnv(env, 'OTZ_INGEST_SPACING_MS', DEFAULTS.spacingMs, { min: HARD_LIMITS.minSpacingMs, max: 600000 })
  // ברירת מחדל: שום תווית אינה מוחרגת. auto-report נקלט עם מקור=אוטומציה (source.js) ומוסתר בתצוגות (`-מקור:אוטומציה`), לא בקליטה.
  const excludeLabels = listEnv(env, 'OTZ_INGEST_EXCLUDE_LABELS')
  return Object.freeze({
    org,
    enabled,
    dryRun: !writesAllowed,
    writesAllowed,
    killAll: disable.includes('all') || disable.includes('*'),
    disabledEvents: Object.freeze(new Set(disable)),
    reposAllow: Object.freeze(new Set(lower(listEnv(env, 'OTZ_INGEST_REPOS_ALLOW')))),
    reposDeny: Object.freeze(new Set(lower(listEnv(env, 'OTZ_INGEST_REPOS_DENY')))),
    repoPolicy: loadPolicy(env),
    excludeLabels: Object.freeze(lower(excludeLabels)),
    areaByRepo: Object.freeze({}),
    limits: Object.freeze({
      writesPerHour,
      writesPerMinute,
      spacingMs,
      graphqlPointsPerMinute: intEnv(env, 'OTZ_INGEST_GRAPHQL_POINTS_PER_MINUTE', DEFAULTS.graphqlPointsPerMinute, { max: 1900 }),
      maxWritesPerItemPerDay: intEnv(env, 'OTZ_INGEST_MAX_WRITES_PER_ITEM', DEFAULTS.maxWritesPerItemPerDay),
    }),
    policy: Object.freeze({
      closedWindowDays: intEnv(env, 'OTZ_INGEST_CLOSED_WINDOW_DAYS', DEFAULTS.closedWindowDays, { max: 3650 }),
      closedBackfillDays: intEnv(env, 'OTZ_INGEST_CLOSED_BACKFILL_DAYS', DEFAULTS.closedBackfillDays, { min: 0, max: 3650 }),
      archiveClosedAfterDays: DEFAULTS.archiveClosedAfterDays, // מדיניות מתועדת; השירות אינו מארכב (ראו README)
      tombstoneDays: DEFAULTS.tombstoneDays,
    }),
    scanRetry: Object.freeze({ baseMs: DEFAULTS.scanRetryBaseMs, maxMs: DEFAULTS.scanRetryMaxMs, alertAttempts: DEFAULTS.scanFailureAlertAttempts }),
    breaker: Object.freeze({ failures: DEFAULTS.breakerFailures, pauseMs: DEFAULTS.breakerPauseMs }),
    receiver: Object.freeze({
      maxBodyBytes: intEnv(env, 'OTZ_INGEST_MAX_BODY_BYTES', DEFAULTS.maxBodyBytes, { max: 25 * 1024 * 1024 }),
      deliveryTtlMs: DEFAULTS.deliveryTtlMs,
      deliveryLeaseMs: DEFAULTS.deliveryLeaseMs,
    }),
    queue: Object.freeze({ opLeaseMs: DEFAULTS.opLeaseMs, maxAttempts: DEFAULTS.maxAttempts }),
    registry: Object.freeze({ deletedAfterMissingRuns: DEFAULTS.deletedAfterMissingRuns, deletedAfterMissingMs: DEFAULTS.deletedAfterMissingMs }),
    alerts: Object.freeze({
      diffItems: DEFAULTS.alertDiffItems,
      quotaFraction: DEFAULTS.alertQuotaFraction,
      queueAgeMs: DEFAULTS.alertQueueAgeMs,
      vanishedItems: DEFAULTS.alertVanishedItems,
    }),
  })
}

/** עותק של התצורה עם אזור לפי מאגר (מפה name ← שם אפשרות בשדה "תחום"). */
export function withAreaMap(cfg, areaByRepo) {
  return Object.freeze({ ...cfg, areaByRepo: Object.freeze({ ...areaByRepo }) })
}

/** האם סוג אירוע (`issues` או `issues.closed`) כבוי. */
export function isEventDisabled(cfg, event, action) {
  if (cfg.killAll) return true
  const e = String(event).toLowerCase()
  return cfg.disabledEvents.has(e) || (action != null && cfg.disabledEvents.has(`${e}.${String(action).toLowerCase()}`))
}

/**
 * סודות ה-webhook מהסביבה: `OTZ_INGEST_WEBHOOK_SECRET` (אחד, או כמה מופרדים בפסיק בזמן החלפת סוד). זורק אם חסר או קצר מ-16 תווים.
 * הערך לעולם לא נרשם; השגיאה מזכירה רק את שם המשתנה.
 */
export function loadWebhookSecrets(env = process.env) {
  const secrets = String(env.OTZ_INGEST_WEBHOOK_SECRET ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (!secrets.length) fail('webhook_secret_missing', 'OTZ_INGEST_WEBHOOK_SECRET חסר')
  if (secrets.length > 2) fail('webhook_secret_too_many', 'OTZ_INGEST_WEBHOOK_SECRET: עד שני סודות (חדש וישן) בזמן החלפה')
  if (secrets.some((s) => s.length < 16)) fail('webhook_secret_short', 'OTZ_INGEST_WEBHOOK_SECRET: כל סוד חייב להיות לפחות 16 תווים')
  return secrets
}

/** פרטי ההתקנה של ה-App מהסביבה (מזהים מספריים + מפתח פרטי PEM). זורק אם חסר. הערכים אינם נרשמים. */
export function loadAppCredentials(env = process.env) {
  const appId = String(env.OTZ_INGEST_APP_ID ?? '').trim()
  const installationId = String(env.OTZ_INGEST_INSTALLATION_ID ?? '').trim()
  const privateKey = String(env.OTZ_INGEST_APP_PRIVATE_KEY ?? '').replace(/\\n/g, '\n')
  if (!/^\d{1,12}$/.test(appId)) fail('app_id_invalid', 'OTZ_INGEST_APP_ID חייב להיות מספרי')
  if (!/^\d{1,12}$/.test(installationId)) fail('installation_id_invalid', 'OTZ_INGEST_INSTALLATION_ID חייב להיות מספרי')
  if (!privateKey.includes('PRIVATE KEY')) fail('app_private_key_missing', 'OTZ_INGEST_APP_PRIVATE_KEY חסר או אינו PEM')
  return { appId, installationId, privateKey }
}
