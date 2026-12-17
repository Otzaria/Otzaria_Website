// הפרדת התוספים בחנות לשני מדורים, וסימני האמון שליד שם התוסף. מודול טהור ובטוח-ללקוח:
// משמש את ראוטי ה-API, את דפי החנות (שרת ולקוח) ואת הטפסים.
//
// מקור האמת הוא האתר (Plugin.isVerified נקבע רק בידי מנהלי תוספים, Plugin.aiTorahContent
// מוצהר בידי המפתח ונערך בידי מנהל) — לא ה-manifest של התוסף. אותם שמות שדות, פרמטרים
// וטקסטים נצרכים גם באפליקציה ובתוסף החנות שבתוכה, ולכן אין לשנותם בלי לתאם איתם.

export const PLUGIN_SECTIONS = ['verified', 'independent']
export const DEFAULT_PLUGIN_SECTION = 'verified'
export const PLUGIN_SECTION_PARAM = 'section'

export const PLUGIN_SECTION_TEXTS = {
  verified: { title: 'הרחבות לאוצריא', subtitle: 'תוספים שצוות אוצריא בדק ואישר.' },
  independent: { title: 'תוספים עצמאיים' }
}

export const INDEPENDENT_PLUGINS_NOTICE =
  'תוספים אלה אינם חלק מאוצריא: הם פותחו בידי מפתחים עצמאיים, והאחריות עליהם מוטלת על מפתחיהם. התקנת תוספים רבים עלולה לפגוע בנוחות השימוש — התקינו רק את מה שאתם צריכים.'

export const PLUGIN_DOT_LABELS = {
  green: 'אומת ואושר על ידי אוצריא',
  red: 'תוכן תורני שנכתב בבינה מלאכותית ולא אומת'
}

export const AI_TORAH_CONTENT_QUESTION =
  "האם התוסף כולל תוכן תורני (מקורות, פירושים, הלכות, מפות וכד') שנכתב או נוצר בעזרת בינה מלאכותית?"

/** שדות המודל שנדרשים לסימנים ולאסימון האמון — לשאילתות עם select מפורש */
export const PLUGIN_MARK_SELECT = 'pluginUid isVerified aiTorahContent trustMarksUpdatedAt verifiedAt createdAt'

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

export function pluginSectionOf(plugin) {
  return plugin?.isVerified === true ? 'verified' : 'independent'
}

/** section=null → כל תוסף נכלל */
export function isInPluginSection(plugin, section) {
  return !section || pluginSectionOf(plugin) === section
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
 * plugins — המסמכים שמהם נבנו הרשומות (צריכים לכלול את PLUGIN_MARK_SELECT).
 * tokenFor — אסימון האמון של מסמך (pluginTrustToken בשרת); בלעדיו trustToken: null.
 */
export function withPluginMarks(updates, plugins, tokenFor = () => null) {
  const marks = new Map((plugins || []).map((plugin) => [
    plugin._id.toString(),
    { ...pluginMarkFields(plugin), trustToken: tokenFor(plugin) }
  ]))
  return updates.map((entry) => ({ ...entry, ...(marks.get(entry.id) || { ...pluginMarkFields(null), trustToken: null }) }))
}

/** האם עדכון הסימנים משנה אותם בפועל (ואז מתעדכן trustMarksUpdatedAt — ה-iat של האסימון) */
export function trustMarksChanged(current, set) {
  return ('isVerified' in set && set.isVerified !== (current?.isVerified === true)) ||
    ('aiTorahContent' in set && set.aiTorahContent !== (current?.aiTorahContent === true))
}

/** קישור לדף בחנות במדור נתון — המדור ברירת המחדל לא נכתב בכתובת */
export function withPluginSection(href, section) {
  if (!section || section === DEFAULT_PLUGIN_SECTION) return href
  const separator = href.includes('?') ? '&' : '?'
  return `${href}${separator}${PLUGIN_SECTION_PARAM}=${section}`
}

/**
 * גוף הבקשה של מנהל לעדכון הסימנים ({ isVerified?, aiTorahContent? }, בוליאניים בלבד) →
 * { set } לפקודת $set, או { error } בעברית. userId — המנהל שמאמת; now — מועד האימות.
 */
export function parsePluginMarksUpdate(body, { userId, now = new Date() } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'גוף הבקשה אינו תקין.' }
  const set = {}
  if ('isVerified' in body) {
    if (typeof body.isVerified !== 'boolean') return { error: 'isVerified חייב להיות true או false.' }
    set.isVerified = body.isVerified
    set.verifiedAt = body.isVerified ? now : null
    set.verifiedBy = body.isVerified ? userId || null : null
  }
  if ('aiTorahContent' in body) {
    if (typeof body.aiTorahContent !== 'boolean') return { error: 'aiTorahContent חייב להיות true או false.' }
    set.aiTorahContent = body.aiTorahContent
    set.aiTorahContentSetByAdmin = true
  }
  if (Object.keys(set).length === 0) return { error: 'לא נשלח שינוי.' }
  return { set }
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
export function countBySection(plugins) {
  const counts = { verified: 0, independent: 0 }
  for (const plugin of plugins || []) counts[pluginSectionOf(plugin)] += 1
  return counts
}
