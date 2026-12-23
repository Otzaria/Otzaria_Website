// תמיכת התוסף בעבודה בלי רשת. מקור האמת הוא manifest.json:
// network.enabled — התוסף משתמש ברשת; network.required: false — הוא שימושי גם בלעדיה (אותו שדה שלפיו
// אוצריא משאירה תוסף גלוי במצב מנותק; ברירת המחדל שלו true).
// מודול בטוח-ללקוח (בלי ייבואי שרת).

// worksOffline רלוונטי רק לתוסף שמשתמש ברשת; אחרת תמיד false.
export function resolveWorksOffline(requiresNetwork, worksOffline) {
  return requiresNetwork === true && worksOffline === true
}

export function manifestWorksOffline(manifest) {
  return resolveWorksOffline(manifest?.network?.enabled === true, manifest?.network?.required === false)
}

export function networkSupportLabel(plugin) {
  if (plugin?.requiresNetwork !== true) return 'עובד בלי רשת'
  return plugin.worksOffline === true ? 'עובד חלקית בלי רשת' : 'דורש רשת'
}
