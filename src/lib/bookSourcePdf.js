// קובץ ה-PDF המקורי של ספר שהועלה, שמור פרטית לצד תמונות העמודים.
// Storage is supplied by the live installation, not bundled build assets.
//
// תמונות העמודים שבאתר מוקטנות (scale 2 ותקרת 1200×1600, JPEG) כדי שהעורך יישאר קל. אימון מודל לספר
// צריך את הרזולוציה המקורית, ולכן ה-PDF שהועלה נשמר כמו שהוא ומרונדר מחדש בהכנת חומר אימון. בזיהוי רגיל מועתקים עמודי המקור ל־PDF הקלט.
// - השורש: BOOK_SOURCE_DIR, ברירת מחדל <cwd>/storage/book-sources — **לא** תחת public/ (src/app/uploads
//   מגיש כל קובץ שם לכולם). storage/ ב-.gitignore, מוחרג מ-tracing ומקושר בין פריסות.
// - מבנה: <root>/<bookId>/source.pdf; ב-Book.sourcePdf נשמרים sha256, גודל ומספר העמודים.
// - ספר שעמודיו מוספרו מחדש (מיזוג) מאבד את המיפוי: sourcePdfPageFor מחזיר null ונשארים בתמונת העמוד.
//
// imports יחסיים/מובנים בלבד — נבדק ב-node:test.
import path from 'node:path';
import fs from 'node:fs/promises';
import { writeFileDurable } from './ocr/localStorage.js';

const BOOK_ID_RE = /^[a-f0-9]{24}$/;
export const SOURCE_PDF_NAME = 'source.pdf';

export function bookSourceRoot(env = process.env) {
  const configured = typeof env.BOOK_SOURCE_DIR === 'string' ? env.BOOK_SOURCE_DIR.trim() : '';
  return path.resolve(
    /*turbopackIgnore: true*/ configured || path.join(/*turbopackIgnore: true*/ process.cwd(), 'storage', 'book-sources')
  );
}

export function bookSourceDir(bookId, env = process.env) {
  const id = String(bookId ?? '');
  if (!BOOK_ID_RE.test(id)) throw new Error('invalid_book_id');
  return path.join(/*turbopackIgnore: true*/ bookSourceRoot(env), id);
}

export function bookSourcePdfPath(bookId, env = process.env) {
  return path.join(/*turbopackIgnore: true*/ bookSourceDir(bookId, env), SOURCE_PDF_NAME);
}

// כותב את ה-PDF (כתיבה עמידה: זמני → fsync → rename) ומחזיר את הרשומה ל-Book.sourcePdf.
export async function storeBookSourcePdf(bookId, data, pages, env = process.env) {
  if (!Number.isSafeInteger(pages) || pages < 1) throw new Error('invalid_page_count');
  const { bytes, sha256 } = await writeFileDurable(bookSourcePdfPath(bookId, env), data);
  return { sha256, bytes, pages, storedAt: new Date() };
}

// מחיקה שקטה של מקור הספר (מחיקת ספר, מיזוג, rollback של העלאה). לא זורק.
export async function removeBookSourcePdf(bookId, env = process.env) {
  try {
    await fs.rm(/*turbopackIgnore: true*/ bookSourceDir(bookId, env), { recursive: true, force: true });
  } catch {
    // שקט בכוונה: מקור שלא נמחק לא פוגע בספר, ומזהה לא תקין פשוט אין לו מקור
  }
}

// מספר העמוד ב-PDF המקורי שממנו נוצרה תמונת העמוד, או null כשאין התאמה ודאית: אין מקור, העמוד מחוץ
// לטווח, או שהתמונה אינה page.<N>.jpg שההעלאה יצרה בתיקיית הספר (למשל אחרי מיזוג ספרים).
export function sourcePdfPageFor(book, page) {
  const pages = book?.sourcePdf?.pages;
  if (!book?.folderPath || !Number.isSafeInteger(pages) || !/^[0-9a-f]{64}$/.test(book.sourcePdf.sha256 ?? '')) return null;
  const n = page?.pageNumber;
  if (!Number.isSafeInteger(n) || n < 1 || n > pages) return null;
  return page.imagePath === `${book.folderPath}/page.${n}.jpg` ? n : null;
}
