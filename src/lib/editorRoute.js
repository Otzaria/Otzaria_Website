/**
 * האם הנתיב הוא עורך העמוד (/library/books/[path]/[pageNumber]) או עמוד הדוגמה
 * (/library/books/[path]/example). שניהם באותה מעטפת (EditorShell) וממלאים את חלון הדפדפן
 * (100dvh) — בלי הפוטר של הספרייה ובלי גלילת דף (ראו LibraryChrome).
 * לוגיקה טהורה — editorRoute.test.mjs.
 */
export function isPageEditorPath(pathname) {
  if (typeof pathname !== 'string') return false
  const parts = pathname.split('?')[0].split('#')[0].split('/').filter(Boolean)
  return parts.length === 4 && parts[0] === 'library' && parts[1] === 'books'
}

/**
 * האם מסך הטעינה של הספרייה (src/app/library/loading.jsx) מציג את כותרת הספרייה.
 * כמעט כל דפי הספרייה מציירים את הכותרת בעצמם; בלי כותרת במסך הטעינה היא נעלמה וחזרה בכל
 * מעבר בין לשוניות. חריגים — מסכים שאין בהם כותרת בכלל: העורכים במסך מלא (עורך העמוד,
 * עורך תיקוני הספרים /library/dicta-edit/[bookId]) ומסכי ההתחברות (/library/auth/**).
 */
export function libraryLoadingHasHeader(pathname) {
  if (typeof pathname !== 'string') return true
  if (isPageEditorPath(pathname)) return false
  const parts = pathname.split('?')[0].split('#')[0].split('/').filter(Boolean)
  if (parts[0] !== 'library') return true
  if (parts[1] === 'auth') return false
  const dictaSections = new Set(['conflicts', 'moderation', 'goto'])
  if (parts[1] === 'dicta-edit' && parts.length === 3 && !dictaSections.has(parts[2])) return false
  return true
}
