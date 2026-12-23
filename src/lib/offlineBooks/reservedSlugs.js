// נתיבים סטטיים תחת /library/books/ שמסתירים את /library/books/[path]: ספר שהסלאג שלו זהה
// לאחד מהם לא היה נגיש. נבדק בכל מקום שבו נוצר סלאג חדש לספר.
export const RESERVED_BOOK_SLUGS = Object.freeze(['offline-workspace'])

export const isReservedBookSlug = slug => RESERVED_BOOK_SLUGS.includes(String(slug ?? '').trim().toLowerCase())
