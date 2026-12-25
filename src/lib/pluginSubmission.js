import path from 'path'
import { buildVersionEntries } from './pluginCompatibility'
import { isServiceInEffect } from './servicePlugins/existingPaths.js'
import { ratingFieldsForPublic } from './pluginRating'
import { TAG_MAX_COUNT, TAG_MAX_LENGTH, normalizeTagList } from './pluginTags.js'
import { resolveWorksOffline } from './pluginNetwork.js'
import { pluginMarkFields } from './pluginSections.js'
import { pluginTrustToken, pluginArtifactTrustToken } from './pluginTrustToken.js'
import { artifactForVersion, isArtifactVerified } from './pluginVerifiedArtifacts.js'

export const PLUGIN_LIMITS = {
  // שם התוסף מוצג בראש לשונית התוסף ב"כלים" — מעבר ל-14 תווים גולש מהכרטיסייה.
  name: 14,
  shortDescription: 150,
  description: 10_000,
  version: 30,
  author: 100,
  compatibleWith: 100,
  homepage: 500,
  tag: TAG_MAX_LENGTH
}

// קבועי הסטטוס/התאימות עצמם חיים במודול בטוח-ללקוח (ראו ההסבר שם) —
// רכיבי לקוח מייבאים משם ישירות; כאן re-export לשימור הייבוא הקיים בשרת.
export {
  ALLOWED_PLUGIN_STATUSES,
  PLUGIN_STATUS_LABELS,
  MIN_SUPPORTED_APP_VERSION,
  formatPluginStatus
} from './pluginStatus.js'
// פורמט גרסה מחמיר: major.minor.patch בלבד (+build metadata אופציונלי). זהה
// לרגקס באוצריא (plugin_manifest_validator.dart) ובוולידטור ה-CI. prerelease
// (-rc1) ו-4 רמות אסורים: compareCoreVersions באוצריא מתעלם מהם, כך שהיו
// נחשבים שווים לגרסה המלאה ושוברים זיהוי עדכונים.
// שימו לב: compareVersions כאן (pluginManifest.js) הוא semver מלא — הוא כן מבחין
// בין "1.0.0.1" ל-"1.0.0" ובין prerelease לשחרור, בשונה מאוצריא ומהוולידטור.
// הרגקס הוא מה שמונע מהפער להתבטא, כי גרסאות כאלה נחסמות בכניסה.
// הערת אבטחה: false positive מאומת של security/detect-unsafe-regex — שלוש קבוצות \d+
// מופרדות בנקודות ליטרליות שחייבות להתאים, כך שאין חפיפה שגורמת ל-backtracking
// אקספוננציאלי; נבדק בפועל מול קלט עוין (מחרוזות ספרות ארוכות) בלי האטה.
// eslint-disable-next-line security/detect-unsafe-regex
export const PLUGIN_VERSION_RE = /^\d+\.\d+\.\d+(?:\+.*)?$/
export function isHttpUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export function parseJsonArrayField(value, fieldName) {
  if (!value) return []
  let parsed
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new Error(`Invalid ${fieldName} format`)
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`Invalid ${fieldName} format`)
  }
  return parsed
}

// התגיות שנשלחו בטופס (העלאה/עריכה) → רשימה נקייה: פיצול לפי פסיק/נקודה-פסיק/ירידת שורה,
// נרמול עדין (רווחים, גרשיים) והסרת כפילויות — ראו src/lib/pluginTags.js. אותו מבנה (מערך
// מחרוזות) ואותה תקרה כמו קודם; רק הערכים נקיים.
export function normalizeTags(rawTags) {
  return normalizeTagList(rawTags).slice(0, TAG_MAX_COUNT)
}

export function assertPluginTextLimits(data) {
  if (data.name.length > PLUGIN_LIMITS.name) {
    throw new Error(`שם התוסף חייב להכיל לכל היותר ${PLUGIN_LIMITS.name} תווים`)
  }
  if (data.shortDescription.length > PLUGIN_LIMITS.shortDescription) {
    throw new Error(`תיאור קצר חייב להכיל לכל היותר ${PLUGIN_LIMITS.shortDescription} תווים`)
  }
  if (data.description.length > PLUGIN_LIMITS.description) {
    throw new Error(`תיאור מלא חייב להכיל לכל היותר ${PLUGIN_LIMITS.description} תווים`)
  }
  if (data.version.length > PLUGIN_LIMITS.version) {
    throw new Error(`גרסה חייבת להכיל לכל היותר ${PLUGIN_LIMITS.version} תווים`)
  }
  if (data.author.length > PLUGIN_LIMITS.author) {
    throw new Error(`שם המחבר חייב להכיל לכל היותר ${PLUGIN_LIMITS.author} תווים`)
  }
  if (data.compatibleWith.length > PLUGIN_LIMITS.compatibleWith) {
    throw new Error(`תאימות חייבת להכיל לכל היותר ${PLUGIN_LIMITS.compatibleWith} תווים`)
  }
  if ((data.homepage || '').length > PLUGIN_LIMITS.homepage) {
    throw new Error(`כתובת האתר חייבת להכיל לכל היותר ${PLUGIN_LIMITS.homepage} תווים`)
  }
  if ((data.tags || []).some(tag => tag.length > PLUGIN_LIMITS.tag)) {
    throw new Error(`כל תג חייב להכיל לכל היותר ${PLUGIN_LIMITS.tag} תווים`)
  }
}

export function getLivePluginData(plugin) {
  return {
    name: plugin.name,
    shortDescription: plugin.shortDescription,
    description: plugin.description,
    version: plugin.version,
    status: plugin.status,
    author: plugin.author,
    compatibleWith: plugin.compatibleWith,
    maxAppVersion: plugin.maxAppVersion || null,
    requiresNetwork: plugin.requiresNetwork === true,
    worksOffline: resolveWorksOffline(plugin.requiresNetwork, plugin.worksOffline),
    tags: plugin.tags || [],
    homepage: plugin.homepage || '',
    pluginFileName: plugin.pluginFileName || '',
    pluginFileExt: plugin.pluginFileExt || '.otzplugin',
    pluginFileSize: plugin.pluginFileSize || 0,
    pluginFileSha256: plugin.pluginFileSha256 || null,
    image: plugin.image?.ext ? { ext: plugin.image.ext, contentType: plugin.image.contentType || null } : null,
    screenshots: (plugin.screenshots || []).map((screenshot) => ({
      ext: screenshot.ext,
      contentType: screenshot.contentType || null
    }))
  }
}

export function getEditableSource(plugin) {
  const source = plugin.pendingUpdate || getLivePluginData(plugin)
  // נירמול שדות שעשויים להיות חסרים ב-pendingUpdate שנשמרו לפני הוספת השדה ל-schema
  return {
    ...source,
    requiresNetwork: source.requiresNetwork === true,
    worksOffline: resolveWorksOffline(source.requiresNetwork, source.worksOffline)
  }
}

// בונה את רשימת כל הגרסאות הזמינות (החיה + ההיסטוריות), כל אחת עם פרטי התאימות
// וקישור ההורדה שלה, ממוינת מהגבוהה לנמוכה. מאפשר לצרכן (תוסף החנות) לבחור את
// הגרסה הגבוהה ביותר התואמת לגרסת אוצריא של המשתמש (או להסתמך על
// GET /api/plugins/<id>/latest?appVersion=... שעושה את הבחירה בצד השרת).
// שדות הקובץ הפנימיים (שם/סיומת) מסוננים — הם דרושים רק לרזולוציית ההורדה.
function buildVersionsList(plugin) {
  return buildVersionEntries(plugin).map((entry) => ({
    version: entry.version,
    status: entry.status,
    compatibleWith: entry.compatibleWith,
    maxAppVersion: entry.maxAppVersion,
    requiresNetwork: entry.requiresNetwork,
    worksOffline: entry.worksOffline,
    pluginFileSize: entry.pluginFileSize,
    sha256: entry.sha256,
    isVerified: isArtifactVerified(plugin, artifactForVersion(plugin, entry.version)),
    trustToken: pluginArtifactTrustToken(plugin, entry.version),
    downloadUrl: entry.downloadUrl,
    releasedAt: entry.releasedAt,
    supportsDirectInstall: entry.supportsDirectInstall,
    isLatest: entry.isLatest
  }))
}

// תאריך העדכון המוצג בחנות — מתי קובץ התוסף עצמו השתנה בפועל, לא אישורים/עריכות
// מטא-דאטה. לתוספים ישנים ללא fileUpdatedAt: הארכוב האחרון בהיסטוריית הגרסאות
// (רגע החלפת הקובץ בעליית גרסה), אחרת התאריך המקורי מהייבוא, אחרת מועד ההעלאה.
function resolveFileUpdatedDate(plugin) {
  const iso = (d) => new Date(d).toISOString().split('T')[0]
  if (plugin.fileUpdatedAt) return iso(plugin.fileUpdatedAt)
  const lastArchived = (plugin.versions || [])
    .map((v) => v.archivedAt)
    .filter(Boolean)
    .sort((a, b) => new Date(b) - new Date(a))[0]
  if (lastArchived) return iso(lastArchived)
  if (plugin.originalDate) return plugin.originalDate
  return iso(plugin.createdAt || plugin.updatedAt)
}

// מועד הפרסום הראשון — למיון "החדשים ביותר". בתוספים שהועברו מהחנות הקודמת createdAt הוא מועד
// ההעברה, ו-originalDate (תאריך העדכון שם) מוקדם ממנו ומשקף טוב יותר את גילם.
function resolvePublishedAt(plugin) {
  const dates = [plugin.createdAt, plugin.originalDate]
    .map((d) => (d ? new Date(d) : null))
    .filter((d) => d && !Number.isNaN(d.getTime()))
  if (dates.length === 0) return null
  return new Date(Math.min(...dates.map((d) => d.getTime()))).toISOString()
}

export function formatPluginForPublic(plugin, options = {}) {
  const pluginId = plugin._id.toString()
  const source = options.usePending ? getEditableSource(plugin) : getLivePluginData(plugin)
  return {
    id: pluginId,
    // מזהה ה-manifest — משמש את טופס הדיווח באתר (אותו מזהה שהאפליקציה שולחת)
    pluginUid: plugin.pluginUid || null,
    // תוסף שירות: התקנה ועדכון דרך דף השירות (ראו src/lib/servicePlugins/existingPaths.js)
    // hasService: האם התוסף מתנהג כתוסף שירות כלפי הציבור (לא עד שהגרסה הראשונה פורסמה בתהליך השירות).
    // hasServiceSubmission: ההמרה עצמה — לבעלים, כדי שיגיע לדף הגשת השירות.
    hasService: isServiceInEffect(plugin),
    hasServiceSubmission: plugin.hasService === true,
    // מדור החנות וסימני האמון (src/lib/pluginSections.js) — תמיד בוליאניים
    ...pluginMarkFields(plugin),
    // אותם סימנים, חתומים — למחשבים בלי רשת (null כשאין מפתח חתימה)
    trustToken: pluginTrustToken(plugin),
    authorId: plugin.authorId?.toString?.() || plugin.authorId || null,
    name: source.name,
    slug: plugin.slug,
    shortDescription: source.shortDescription,
    description: source.description,
    version: source.version,
    status: source.status,
    author: source.author,
    updatedAt: plugin.updatedAt.toISOString().split('T')[0],
    originalDate: plugin.originalDate || plugin.updatedAt.toISOString().split('T')[0],
    // מועד השינוי האחרון של קובץ התוסף בפועל — זה התאריך שמוצג בחנות כ"עודכן"
    fileUpdatedAt: resolveFileUpdatedDate(plugin),
    publishedAt: resolvePublishedAt(plugin),
    compatibleWith: source.compatibleWith,
    maxAppVersion: source.maxAppVersion || null,
    requiresNetwork: source.requiresNetwork === true,
    worksOffline: resolveWorksOffline(source.requiresNetwork, source.worksOffline),
    tags: source.tags || [],
    image: source.image?.ext ? `/api/plugins/${pluginId}/image${options.usePending ? '?pending=1' : ''}` : null,
    screenshots: (source.screenshots || []).map((_, index) => `/api/plugins/${pluginId}/screenshots/${index}${options.usePending ? '?pending=1' : ''}`),
    downloadUrl: `/api/plugins/${pluginId}/download`,
    homepage: source.homepage || '',
    downloadCount: plugin.downloadCount || 0,
    // דירוגים: הממוצע האמיתי, מספר המדרגים, כמה מהם מאומתים וההתפלגות.
    // ratingScore (הציון המוחלק שלפיו ממוינת החנות) אינו נחשף — פנימי למיון.
    ...ratingFieldsForPublic(plugin),
    // גודל קובץ התוסף בבייטים (0 = לא ידוע, לתוספים ותיקים שטרם עברו backfill)
    pluginFileSize: source.pluginFileSize || 0,
    // SHA-256 של הקובץ שמוגש ב-downloadUrl; null בקבצים ישנים שטרם הורדו
    sha256: source.pluginFileSha256 || null,
    supportsDirectInstall: (source.pluginFileExt || '').toLowerCase() === '.otzplugin',
    // תאימות לאחור: השדה נשאר בשם isPinned אך משמעותו כיום "נבחר" (featured).
    // רק נתיבים שיודעים את רשימת הנבחרים מעבירים options.isFeatured.
    isPinned: options.isFeatured === true,
    // כל הגרסאות הזמינות (חיה + היסטוריה) עם פרטי תאימות וקישורי הורדה.
    versions: buildVersionsList(plugin),
    // קטגוריות החנות של התוסף — מצורף רק כשהקורא חישב והעביר אותן (אדיטיבי;
    // נתיבים שאינם מעבירים פשוט לא כוללים את השדה, כמו GET /api/plugins הוותיק)
    ...(options.categories ? { categories: options.categories } : {})
  }
}

// הערה: buildChangeSummary ו-formatValue הוסרו (02/08/2026) — קוד מת מאז ביטול
// זרימת ה-pendingUpdate ("עדכון תוספים ללא אישור מנהל"). שדות pendingUpdate/
// pendingChangeSummary נשארו במודל רק לתמיכה במסמכים ישנים שטרם אושרו.

export function pendingAssetPath(fileName) {
  return path.join('pending', fileName)
}
