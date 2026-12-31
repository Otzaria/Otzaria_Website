// כותרות הלשונית (<title>) של דפי הספרייה — לוגיקה טהורה, בלי React ובלי DOM (pageTitle.test.mjs).
//
// המבנה: מה שמיוחד לעמוד קודם, ושם האתר בסוף ("מידע על ספרים | ספריית אוצריא"), כדי שגם בלשונית צרה
// ובהיסטוריית הדפדפן רואים באיזה עמוד מדובר. כל עמוד חייב כותרת משלו (src/app/pageTitles.test.mjs):
// - עמוד שרת — metadata בעמוד עצמו; עמוד לקוח ('use client') — metadata ב-layout.jsx שלידו.
// - שם שידוע רק אחרי טעינה בדפדפן (ספר, דיווח) — בנוסף, useDocumentTitle (src/hooks).
//
// בלי title.template ב-layout של הספרייה: layout ביניים עם כותרת רגילה מבטל את התבנית לכל מה שמתחתיו.

export const LIBRARY_NAME = 'ספריית אוצריא'

/** החלקים מהמיוחד לכללי; חלק ריק מושמט. libraryTitle('עמוד 5', 'ברכות') ← "עמוד 5 – ברכות | ספריית אוצריא" */
export function libraryTitle(...parts) {
  const text = parts.map((part) => String(part ?? '').trim()).filter(Boolean).join(' – ')
  return text ? `${text} | ${LIBRARY_NAME}` : LIBRARY_NAME
}

/**
 * שם הספר לתצוגה מתוך הכתובת (/library/books/<slug>), בלי קריאה ל-DB: ה-slug הוא שם הספר עם מקפים
 * במקום רווחים. כתובת לפי מזהה (ObjectId) או קידוד שבור — '' (אין שם להציג). השם המדויק מגיע אחרי הטעינה.
 */
export function bookNameFromPath(segment) {
  let text = String(segment ?? '')
  try {
    text = decodeURIComponent(text)
  } catch {
    return ''
  }
  if (/^[0-9a-f]{24}$/i.test(text)) return ''
  return text.replace(/-+/g, ' ').trim()
}
