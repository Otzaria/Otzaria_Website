// סימן "אומת ואושר על ידי אוצריא" קשור לתוצר הפצה שנבדק — (גרסה, SHA-256 של קובץ התוסף) — ולא
// למזהה התוסף: קובץ אחר באותו מזהה, או גרסה חדשה שלא נבדקה, אינם מאומתים. מודול טהור.
//
// Plugin.verifiedArtifacts — התוצרים שאומתו. Plugin.isVerified (המדור, הנקודה, הסינון) נגזר מהם:
// התוצר הנוכחי {version, pluginFileSha256} נמצא ברשימה. נשמר במסמך (ומאונדקס) ומחושב מחדש בכל
// שינוי ברשימה או בקובץ הנוכחי. trustMarksUpdatedAt — ה-iat של אסימוני האמון — עולה בכל שינוי.

const SHA256_RE = /^[0-9a-f]{64}$/

function normalizeSha256(value) {
  const sha256 = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return SHA256_RE.test(sha256) ? sha256 : null
}

function artifactOf(version, sha256) {
  const normalized = normalizeSha256(sha256)
  return typeof version === 'string' && version && normalized ? { version, sha256: normalized } : null
}

/** התוצר הנוכחי של התוסף, או null כשאין לו טביעת SHA-256 */
export function currentArtifact(plugin) {
  return artifactOf(plugin?.version, plugin?.pluginFileSha256)
}

/** התוצר של גרסה מסוימת: הנוכחית או אחת מ-versions[]; null כשאינה בחנות או בלי טביעה */
export function artifactForVersion(plugin, version) {
  if (!plugin || typeof version !== 'string' || !version) return null
  if (plugin.version === version) return currentArtifact(plugin)
  const entry = (plugin.versions || []).find((v) => v?.version === version)
  return entry ? artifactOf(entry.version, entry.pluginFileSha256) : null
}

export function isArtifactVerified(plugin, artifact) {
  if (!artifact) return false
  return (plugin?.verifiedArtifacts || []).some((entry) =>
    entry?.version === artifact.version && normalizeSha256(entry?.sha256) === artifact.sha256)
}

export function deriveIsVerified(plugin) {
  return isArtifactVerified(plugin, currentArtifact(plugin))
}

/** iat (שניות) של אסימוני התוסף. מסמך ישן בלי trustMarksUpdatedAt: verifiedAt, אחרת createdAt, אחרת 0 */
export function trustTokenIat(plugin) {
  const date = plugin?.trustMarksUpdatedAt || plugin?.verifiedAt || plugin?.createdAt
  const ms = date ? new Date(date).getTime() : NaN
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0
}

/**
 * iat עולה ממש: max(עכשיו, הקודם + 1) בשניות — גם לשני שינויים באותה שנייה.
 * previousIat — trustTokenIat של המסמך לפני השינוי (אחריו verifiedAt עשוי להתאפס ולהוריד את הרצפה).
 */
export function nextTrustMarksUpdatedAt(previousIat, now = new Date()) {
  const seconds = Math.max(Math.floor(now.getTime() / 1000), previousIat + 1)
  return new Date(seconds * 1000)
}

/** האם התוסף מופיע בתשובות הציבוריות ובבדיקת העדכונים (PUBLIC_PLUGIN_FILTER) */
export function isPubliclyListed(plugin) {
  return plugin?.isApproved === true && plugin?.isHidden !== true && plugin?.isSuspended !== true
}

function artifactsKey(list) {
  return (list || []).map((entry) => `${entry?.version}@${normalizeSha256(entry?.sha256)}`).sort().join(',')
}

/** תמונת מצב של הסימנים — לפני שינוי, ל-settleTrustMarks */
export function trustMarksState(plugin) {
  return {
    isVerified: plugin?.isVerified === true,
    aiTorahContent: plugin?.aiTorahContent === true,
    aiTorahContentSetByAdmin: plugin?.aiTorahContentSetByAdmin === true,
    artifacts: artifactsKey(plugin?.verifiedArtifacts),
    // יציאה מבדיקת העדכונים או חזרה אליה (השהיה, אישור) — האפליקציה מקבלת אז רק אסימון חדש ממש
    listed: isPubliclyListed(plugin),
    iat: trustTokenIat(plugin)
  }
}

/**
 * אחרי שינוי בתוסף (קובץ, גרסה, רשימת המאומתים, ההצהרה או הנראות בחנות): isVerified הנגזר, ו-
 * trustMarksUpdatedAt חדש אם משהו מהם השתנה ביחס ל-before (trustMarksState שנלקח לפני השינוי).
 */
export function settleTrustMarks(before, plugin, now = new Date()) {
  const isVerified = deriveIsVerified(plugin)
  const after = { ...trustMarksState(plugin), isVerified }
  const changed = before.isVerified !== after.isVerified ||
    before.aiTorahContent !== after.aiTorahContent ||
    before.aiTorahContentSetByAdmin !== after.aiTorahContentSetByAdmin ||
    before.artifacts !== after.artifacts ||
    before.listed !== after.listed
  return changed ? { isVerified, trustMarksUpdatedAt: nextTrustMarksUpdatedAt(before.iat, now) } : { isVerified }
}

/** רשומה חדשה ל-verifiedArtifacts */
export function verifiedArtifactEntry(artifact, { userId = null, now = new Date() } = {}) {
  return { version: artifact.version, sha256: artifact.sha256, verifiedAt: now, verifiedBy: userId || null }
}

export const MISSING_SHA256_ERROR =
  'אי אפשר לאמת: טביעת ה-SHA-256 של קובץ הגרסה הנוכחית עדיין לא חושבה. הורידו את התוסף פעם אחת ונסו שוב.'

/**
 * בקשת מנהל לעדכון הסימנים ({ isVerified?, aiTorahContent? }, כבר מאומתת) → $set למסמך הנוכחי.
 * isVerified:true — מוסיף את התוצר הנוכחי (דורש טביעה); false — מבטל את האימות של כל הגרסאות.
 * @returns {{ set: Record<string, any> } | { error: string }} set ריק = אין שינוי
 */
export function planTrustMarksUpdate(current, marks, { userId = null, now = new Date() } = {}) {
  const list = current?.verifiedArtifacts || []
  const set = {}
  if ('isVerified' in marks) {
    if (marks.isVerified) {
      const artifact = currentArtifact(current)
      if (!artifact) return { error: MISSING_SHA256_ERROR }
      if (!isArtifactVerified(current, artifact)) {
        set.verifiedArtifacts = [...list, verifiedArtifactEntry(artifact, { userId, now })]
        set.verifiedAt = now
        set.verifiedBy = userId || null
      }
    } else if (list.length > 0 || current?.isVerified === true) {
      set.verifiedArtifacts = []
      set.verifiedAt = null
      set.verifiedBy = null
    }
  }
  if ('aiTorahContent' in marks) {
    if (marks.aiTorahContent !== (current?.aiTorahContent === true)) set.aiTorahContent = marks.aiTorahContent
    if (current?.aiTorahContentSetByAdmin !== true) set.aiTorahContentSetByAdmin = true
  }
  if (Object.keys(set).length === 0) return { set }
  const settled = settleTrustMarks(trustMarksState(current), { ...current, ...set }, now)
  if (settled.isVerified !== (current?.isVerified === true)) set.isVerified = settled.isVerified
  if (settled.trustMarksUpdatedAt) set.trustMarksUpdatedAt = settled.trustMarksUpdatedAt
  return { set }
}

/**
 * אישור עדכון של תוסף מאומת: המנהל סימן "לאמת גם את הגרסה החדשה" → התוצר הנוכחי (אחרי ההחלה) נוסף
 * לרשימה. wasVerified — האם התוסף היה מאומת לפני האישור. משנה את המסמך; false אם לא נוסף דבר.
 */
export function carryVerification(plugin, { wasVerified, userId = null, now = new Date() }) {
  const artifact = currentArtifact(plugin)
  if (!wasVerified || !artifact || isArtifactVerified(plugin, artifact)) return false
  plugin.verifiedArtifacts = [...(plugin.verifiedArtifacts || []), verifiedArtifactEntry(artifact, { userId, now })]
  plugin.verifiedAt = now
  plugin.verifiedBy = userId || null
  return true
}
