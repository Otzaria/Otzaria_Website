/**
 * שמות התוויות בעברית מתוך המילון (src/data/developers/glossary.json, הקבוצה labels) — מקור אחד, לתצוגה בלבד: הסינון, הכתובת והאוטומציות
 * ממשיכים להשתמש בשם שב-GitHub. טהור.
 * @param {{ group: string, en: string, he: string }[]} terms
 * @returns {Record<string, string>} שם מקורי באותיות קטנות → שם בעברית (תרגום זהה למקור לא נשמר)
 */
export function labelNamesOf(terms) {
  return Object.fromEntries(terms.filter((t) => t.group === 'labels' && t.he && t.he !== t.en).map((t) => [t.en.toLowerCase(), t.he]))
}
