// שמירת ה-PDF המקורי של ספר שהועלה ורישומו ב-Book.sourcePdf (ראו bookSourcePdf.js).
import Book from '@/models/Book';
import { removeBookSourcePdf, storeBookSourcePdf } from './bookSourcePdf';

// best-effort: המקור משמש לזיהוי ולאימון באיכות המקור, ולכן כשל כאן לא מפיל את ההעלאה — הספר נשאר בלי מקור
// והאימון משתמש בתמונות העמודים, כמו בספרים שהועלו לפני השינוי. מחזיר האם המקור נשמר.
export async function keepBookSourcePdf(bookId, data, pages) {
  try {
    const sourcePdf = await storeBookSourcePdf(bookId, data, pages);
    const saved = await Book.updateOne({ _id: bookId }, { $set: { sourcePdf } });
    // A concurrent deletion/merge may remove the book while its upload is still finishing.
    // Do not retain a private source that no Book record owns (and can later clean up).
    if (!saved.matchedCount) {
      await removeBookSourcePdf(bookId);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[book-source-pdf] keeping the uploaded PDF failed: ${String(err?.code || err?.name || 'unknown')}`);
    await removeBookSourcePdf(bookId);
    return false;
  }
}
