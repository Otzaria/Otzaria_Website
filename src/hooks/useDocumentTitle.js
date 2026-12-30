'use client'

import { useEffect } from 'react'

/**
 * כותרת לשונית לפי נתון שנטען בדפדפן (שם ספר, כותרת דיווח) או תצוגה שמתחלפת בלי ניווט.
 * ערך ריק — הכותרת מהשרת (metadata) נשארת. הכותרת ההתחלתית תמיד מ-metadata, לא מכאן: היא מופיעה
 * מיד, והדפדפן לא תמיד רושם בהיסטוריה שינוי כותרת מאוחר.
 *
 * ביציאה הכותרת הקודמת מוחזרת, אבל רק אם אף אחד לא החליף אותה בינתיים (במעבר לעמוד אחר Next כבר
 * כתב את הכותרת שלו). בלי ההחזרה, מעבר בין שני עמודים עם אותה כותרת metadata היה משאיר את השם הישן.
 *
 * @param {string | null | undefined | false} title
 */
export function useDocumentTitle(title) {
  useEffect(() => {
    if (!title) return undefined
    const previous = document.title
    if (previous === title) return undefined

    document.title = title
    const applied = document.title
    const textNode = document.head.querySelector('title')?.firstChild
    return () => {
      if (document.title === applied && document.head.querySelector('title')?.firstChild === textNode) {
        document.title = previous
      }
    }
  }, [title])
}

export default useDocumentTitle
