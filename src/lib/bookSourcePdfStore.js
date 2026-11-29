// שמירת ה-PDF המקורי של ספר שהועלה ורישומו ב-Book.sourcePdf (ראו bookSourcePdf.js).
import Book from '@/models/Book';
import { removeBookSourcePdf, storeBookSourcePdf } from './bookSourcePdf';

// best-effort: המקור משמש רק לאימון מודל, ולכן כשל כאן לא מפיל את ההעלאה — הספר נשאר בלי מקור
// והאימון משתמש בתמונות העמודים, כמו בספרים שהועלו לפני השינוי. מחזיר האם המקור נשמר.
export async function keepBookSourcePdf(bookId, data, pages) {
  try {
    const sourcePdf = await storeBookSourcePdf(bookId, data, pages);
    await Book.updateOne({ _id: bookId }, { $set: { sourcePdf } });
    return true;
  } catch (err) {
    console.error(`[book-source-pdf] keeping the uploaded PDF failed: ${String(err?.code || err?.name || 'unknown')}`);
    await removeBookSourcePdf(bookId);
    return false;
  }
}
