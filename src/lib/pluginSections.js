// הפרדת התוספים בחנות לשני מדורים, וסימני האמון שליד שם התוסף. מודול טהור ובטוח-ללקוח:
// משמש את ראוטי ה-API, את דפי החנות (שרת ולקוח) ואת הטפסים.
//
// מקור האמת הוא האתר (Plugin.isVerified נקבע רק בידי מנהלי תוספים, Plugin.aiTorahContent
// מוצהר בידי המפתח ונערך בידי מנהל) — לא ה-manifest של התוסף. אותם שמות שדות, פרמטרים
// וטקסטים נצרכים גם באפליקציה ובתוסף החנות שבתוכה, ולכן אין לשנותם בלי לתאם איתם.

import { resolveCompatibleVersion } from './pluginCompatibility.js'
import { isArtifactVerified } from './pluginVerifiedArtifacts.js'

export const PLUGIN_SECTIONS = ['verified', 'independent']
export const DEFAULT_PLUGIN_SECTION = 'verified'
export const PLUGIN_SECTION_PARAM = 'section'

export const PLUGIN_SECTION_TEXTS = {
  verified: { title: 'תוספים', subtitle: 'תוספים אלה פותחו על ידי מפתחים עצמאיים ללא קשר לאוצריא, אבל עברו בדיקה ואישור על ידי צוות אוצריא.' },
  independent: { title: 'הרחבות' }
}

export const INDEPENDENT_PLUGINS_NOTICE =
  'הרחבות אלה אינן חלק מאוצריא: הן פותחו בידי מפתחים עצמאיים, והאחריות עליהן מוטלת על מפתחיהן. התקנת הרחבות רבות עלולה לפגוע בנוחות השימוש — התקינו רק את מה שאתם צריכים.'

export const PLUGIN_DOT_LABELS = {
  green: 'אומת ואושר על ידי אוצריא',
  red: 'תוכן תורני שנכתב בבינה מלאכותית ולא אומת'
}

export const AI_TORAH_CONTENT_QUESTION =
  "האם התוסף כולל תוכן תורני (מקורות, פירושים, הלכות, מפות וכד') שנכתב או נוצר בעזרת בינה מלאכותית?"

/** שדות המודל שנדרשים לסימנים ולאסימוני האמון — לשאילתות עם select מפורש */
export const PLUGIN_MARK_SELECT =
  'pluginUid version pluginFileSha256 versions verifiedArtifacts isVerified aiTorahContent trustMarksUpdatedAt verifiedAt createdAt'

/** ערך הפרמטר section → מדור מוכר, או null (חסר או לא מוכר) */
export function parsePluginSection(value) {
  const section = typeof value === 'string' ? value.trim() : ''
  return PLUGIN_SECTIONS.includes(section) ? section : null
}

/**
 * קריאת ?section= מבקשת API. חסר — { section: null } (כל התוספים, כמו לפני ההפרדה);
 * ערך לא מוכר — invalid, כדי שלקוח עם שגיאת כתיב לא יקבל בשקט את כל החנות.
 */
export function readPluginSectionParam(searchParams) {
  const raw = searchParams.get(PLUGIN_SECTION_PARAM)
  if (raw === null || raw === '') return { section: null, invalid: false }
  const section = parsePluginSection(raw)
  return { section, invalid: section === null }
}

export function invalidPluginSectionMessage() {
  return `Invalid ${PLUGIN_SECTION_PARAM} - expected one of: ${PLUGIN_SECTIONS.join(', ')}`
}

/** תנאי Mongo למדור; null → {} (בלי סינון) */
export function pluginSectionFilter(section) {
  if (section === 'verified') return { isVerified: true }
  if (section === 'independent') return { isVerified: { $ne: true } }
  return {}
}

/** הסימנים בצורתם הציבורית — תמיד בוליאניים, גם למסמך ותיק שאין בו את השדות */
export function pluginMarkFields(plugin) {
  return {
    isVerified: plugin?.isVerified === true,
    aiTorahContent: plugin?.aiTorahContent === true
  }
}

export function pluginSectionOf(plugin, appVersion = null) {
  const verified = appVersion
    ? isArtifactVerified(plugin, resolveCompatibleVersion(plugin, appVersion))
    : plugin?.isVerified === true
  return verified ? 'verified' : 'independent'
}

/** section=null → כל תוסף נכלל */
export function isInPluginSection(plugin, section, appVersion = null) {
  return !section || pluginSectionOf(plugin, appVersion) === section
}

/**
 * מאומת → ירוק בלבד; לא מאומת עם תוכן תורני מבינה מלאכותית → אדום; אחרת אין נקודה
 * @returns {'green' | 'red' | null}
 */
export function pluginDot(plugin) {
  const { isVerified, aiTorahContent } = pluginMarkFields(plugin)
  if (isVerified) return 'green'
  return aiTorahContent ? 'red' : null
}

/**
 * הוספת הסימנים לכל רשומה בתשובת /api/plugins/updates (גם hasUpdate:false), לפי id.
 * plugins — המסמכים שמהם נבנו הרשומות (צריכים לכלול את PLUGIN_MARK_SELECT); requests — [{uid, installedVersion}].
 * tokenFor(plugin, version) — אסימון האמון של גרסה (pluginArtifactTrustToken בשרת); בלעדיו null.
 * trustToken — של הגרסה המותקנת (לפי installedVersion); targetTrustToken (רק ב-hasUpdate) — של הגרסה המוצעת.
 */
export function withPluginMarks(updates, plugins, requests, tokenFor = () => null) {
  const byId = new Map((plugins || []).map((plugin) => [plugin._id.toString(), plugin]))
  const installed = new Map((requests || []).map((request) => [request.uid, request.installedVersion]))
  return updates.map((entry) => {
    const plugin = byId.get(entry.id)
    const marked = {
      ...entry,
      ...pluginMarkFields(plugin),
      trustToken: plugin ? tokenFor(plugin, installed.get(entry.uid)) : null
    }
    if (entry.hasUpdate === true) marked.targetTrustToken = plugin ? tokenFor(plugin, entry.version) : null
    return marked
  })
}

/** קישור לדף בחנות במדור נתון — המדור ברירת המחדל לא נכתב בכתובת */
export function withPluginSection(href, section) {
  if (!section || section === DEFAULT_PLUGIN_SECTION) return href
  const separator = href.includes('?') ? '&' : '?'
  return `${href}${separator}${PLUGIN_SECTION_PARAM}=${section}`
}

/**
 * גוף הבקשה של מנהל לעדכון הסימנים ({ isVerified?, aiTorahContent? }, בוליאניים בלבד) →
 * { marks }, או { error } בעברית. ההחלה על המסמך: planTrustMarksUpdate (src/lib/pluginVerifiedArtifacts.js).
 */
export function parsePluginMarksUpdate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'גוף הבקשה אינו תקין.' }
  const marks = {}
  if ('isVerified' in body) {
    if (typeof body.isVerified !== 'boolean') return { error: 'isVerified חייב להיות true או false.' }
    marks.isVerified = body.isVerified
  }
  if ('aiTorahContent' in body) {
    if (typeof body.aiTorahContent !== 'boolean') return { error: 'aiTorahContent חייב להיות true או false.' }
    marks.aiTorahContent = body.aiTorahContent
  }
  if (Object.keys(marks).length === 0) return { error: 'לא נשלח שינוי.' }
  return { marks }
}

/** ערך "כן/לא" מטופס (FormData) → בוליאני; חסר או לא מוכר → null (לא נשלח) */
export function readYesNoFormValue(value) {
  if (value === 'true') return true
  if (value === 'false') return false
  return null
}

/**
 * הנקודות שמופיעות בפועל ברשימה — למקרא (בלי פריט למקרא על נקודה שאין בדף)
 * @returns {('green' | 'red')[]}
 */
export function presentDotKinds(plugins) {
  const kinds = new Set((plugins || []).map(pluginDot).filter(Boolean))
  return /** @type {('green' | 'red')[]} */ (['green', 'red']).filter((kind) => kinds.has(kind))
}

/** מספר התוספים בכל מדור */
export function countBySection(plugins, appVersion = null) {
  const counts = { verified: 0, independent: 0 }
  for (const plugin of plugins || []) counts[pluginSectionOf(plugin, appVersion)] += 1
  return counts
}
