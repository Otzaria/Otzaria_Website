/**
 * אחרי פעולת כתיבה באזור המפתחים: האם צריך לבטל את מטמון הקריאה המשותף (src/lib/devhub/github.js), כדי שהרשימות לא יציגו
 * את המצב הישן עד פקיעת ה-TTL. כן: כתיבה שבוצעה ("done"), וגם כישלון "לא בטוח" (uncertain — ייתכן שהפעולה בוצעה בחלקה).
 * לא: dry-run, noop (לא שונה דבר), וכל כישלון שנעצר לפני הכתיבה. טהור — נבדק בלי Next.
 */
export function shouldInvalidateAfterAction(result) {
  const body = result?.body
  if (!body || typeof body !== 'object') return false
  if (body.ok === true) return body.result === 'done'
  return body.uncertain === true
}
