// תוסף שהוחלף ברשומה אחרת בחנות (Plugin.supersededBy).
//
// הרקע: מפתח שמעביר תוסף למזהה חדש (pluginUid אחר ב-manifest — למשל במעבר לתוסף שירות) מקבל
// רשומה חדשה בחנות, והישנה נשארת: מופיעה בקטלוג ובחיפוש, ו"התקנה ישירה" ממנה מתקינה את התוסף הישן.
// מי שכבר מותקן אצלו הישן מקבל באוצריא "כבר מותקן" — ולא שומע לעולם על הגרסה החדשה ועל השירות שלה.
// סימון supersededBy (בניהול התוספים) מוציא את הישנה מהקטלוג, מפנה מדף התוסף לחדשה במקום להציע
// התקנה, ומחזיר בבדיקת העדכונים (/api/plugins/updates) את פרטי המחליף.
//
// טהור בכוונה (ללא ייבוא מודלים) — נטען גם ע"י node --test.
import { pluginStoreUrl } from './servicePlugins/existingPaths.js'

const OBJECT_ID = /^[a-f0-9]{24}$/i
// מזהה בתוך קישור לדף תוסף: /plugins/<id>, גם עם @גרסה, תת-נתיב או query
const STORE_URL_ID = /\/plugins\/([a-f0-9]{24})(?=$|[/@?#])/i

/** מזהה תוסף מקלט המנהל: המזהה עצמו או קישור לדף התוסף בחנות. אחרת null */
export function parsePluginIdInput(input) {
  if (typeof input !== 'string') return null
  const value = input.trim()
  if (OBJECT_ID.test(value)) return value.toLowerCase()
  const match = STORE_URL_ID.exec(value)
  return match ? match[1].toLowerCase() : null
}

/**
 * למה אי אפשר לסמן את plugin כמוחלף ב-successor (הודעה בעברית), או null.
 * successor — המסמך הציבורי (מאושר, גלוי, לא מושהה) או null כשאינו כזה.
 * hasPredecessors — יש תוספים שכבר מסומנים כמוחלפים ב-plugin עצמו.
 * אין שרשראות: מחליף שגם הוא מוחלף, או מוחלף שאחרים מפנים אליו, היו שולחים את המשתמש בין דפים.
 */
export function successorError({ plugin, successor, hasPredecessors = false }) {
  if (!plugin) return 'התוסף לא נמצא.'
  if (!successor) return 'התוסף המחליף לא נמצא בחנות (הוא צריך להיות מאושר, גלוי ולא מושהה).'
  if (String(successor._id) === String(plugin._id)) return 'תוסף לא יכול להחליף את עצמו.'
  if (successor.supersededBy) return 'גם התוסף המחליף מסומן כמוחלף. יש לבחור את הרשומה העדכנית.'
  if (hasPredecessors) return 'תוספים אחרים מסומנים כמוחלפים בתוסף הזה. יש להפנות אותם קודם לרשומה העדכנית.'
  return null
}

/** הפרטים הציבוריים של המחליף — לדף התוסף ולבדיקת העדכונים */
export function successorRef(successor) {
  const id = String(successor._id)
  return {
    id,
    uid: successor.pluginUid || null,
    name: successor.name,
    storeUrl: pluginStoreUrl(id)
  }
}
