// Uploads/storage are supplied by the live installation, not bundled build assets.
import { NextResponse, after } from 'next/server';
import path from 'path';
import fs from 'fs-extra';
import { isReservedBookSlug } from '@/lib/offlineBooks/reservedSlugs';
import slugify from 'slugify';
import connectDB from '@/lib/db';
import Book from '@/models/Book';
import Page from '@/models/Page';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { queueBookNotification } from '@/lib/book-notifications/request';
import { z } from 'zod';
import { hasBookLibraryAccess } from '@/lib/roles';
import { convertPdfToImages } from '@/lib/pdfConverter';
import { removeBookSourcePdf } from '@/lib/bookSourcePdf';
import { keepBookSourcePdf } from '@/lib/bookSourcePdfStore';
import { CACHE_TAGS, revalidateNow } from '@/lib/cacheTags';
import { badRequest, requireAccess, serverError } from '@/lib/apiResponse';
import { normalizeHiddenRanges, parseHiddenPagesInput } from '@/lib/hiddenPages';

// סכמת אימות להעלאת ספרים
const uploadBookSchema = z.object({
  bookName: z.string().min(1, 'שם הספר נדרש').max(200, 'שם הספר ארוך מדי'),
  category: z.string().max(100, 'קטגוריה ארוכה מדי').optional(),
  isHidden: z.boolean().optional(),
  sendNotification: z.boolean().optional()
});

function normalizeOptionalText(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

const UPLOAD_ROOT = process.env.UPLOAD_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), 'public', 'uploads');

export async function POST(request) {
  let createdBookId = null;
  let createdFolderPath = null;

  try {
    // 1. בדיקת סשן ותפקיד
    const session = await getServerSession(authOptions);
    const denied = requireAccess(session, hasBookLibraryAccess);
    if (denied) return denied;

    // 2. חשבונות הניהול המורשים להעלות ספרים פטורים ממגבלת קצב העלאות.
    await connectDB();
    
    // 3. קבלת הנתונים מהבקשה
    const formData = await request.formData();
    const file = formData.get('pdf');
    const bookName = normalizeOptionalText(formData.get('bookName'));
    const category = normalizeOptionalText(formData.get('category')) || 'כללי';
    const isHidden = formData.get('isHidden') === 'true';
    const sendNotification = formData.get('sendNotification') === 'true';
    // עמודים להסתרה ("1-5, 8") — הספר גלוי, והעמודים האלה רק למנהלים. נבדק שוב מול מספר העמודים אחרי ההמרה
    const hiddenPagesInput = parseHiddenPagesInput(formData.get('hiddenPages'));
    if (!hiddenPagesInput.ok) return badRequest(hiddenPagesInput.error);

    // 4. אימות קלט עם Zod
    const validationResult = uploadBookSchema.safeParse({
      bookName,
      category,
      isHidden,
      sendNotification
    });

    if (!validationResult.success) {
      const errors = validationResult.error.issues.map(err => err.message).join(', ');
      return badRequest(errors);
    }

    // 5. בדיקת קובץ
    if (!file || file.type !== 'application/pdf') {
      return badRequest('חובה להעלות קובץ PDF תקין');
    }

    // 6. בדיקת גודל קובץ (מקסימום 50MB)
    const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB
    if (file.size > MAX_FILE_SIZE) {
      return badRequest('קובץ גדול מדי (מקסימום 50MB)');
    }

    // יצירת שם תיקייה (Slug)
    let baseSlug = slugify(bookName, {
        replacement: '-',  
        remove: /[*+~.()'"!:@\/\\?]/g, 
        lower: false,      
        strict: false      
    });
    baseSlug = baseSlug.replace(/^-+|-+$/g, '') || 'book';

    const booksFolder = path.join(/*turbopackIgnore: true*/ UPLOAD_ROOT, 'books');
    await fs.ensureDir(booksFolder);

    let slug = baseSlug;
    for (let counter = 1; ; counter++) {
      if (!isReservedBookSlug(slug) && !(await Book.exists({ slug }))) {
        const candidate = path.join(/*turbopackIgnore: true*/ booksFolder, slug);
        try {
          // רק הבקשה שיצרה את התיקייה רשאית לנקות אותה במקרה של כשל.
          await fs.mkdir(/*turbopackIgnore: true*/ candidate);
          createdFolderPath = candidate;
          break;
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
      slug = `${baseSlug}-${counter}`;
    }
    const bookFolder = createdFolderPath;

    const arrayBuffer = await file.arrayBuffer();
    const pdfBuffer = Buffer.from(arrayBuffer);
    const result = await convertPdfToImages(pdfBuffer, bookFolder);

    if (!result || result.length === 0) {
      throw new Error('Conversion failed');
    }

    const hiddenPages = normalizeHiddenRanges(hiddenPagesInput.ranges, { total: result.length });
    if (!hiddenPages.ok) {
      await fs.remove(bookFolder);
      return badRequest(hiddenPages.error);
    }

    const newBook = await Book.create({
      name: bookName,
      slug: slug,
      category: category,
      folderPath: `/uploads/books/${slug}`,
      totalPages: result.length,
      completedPages: 0,
      isHidden: isHidden,
      ...(hiddenPages.ranges.length ? { hiddenPageRanges: hiddenPages.ranges } : {})
    });
    
    createdBookId = newBook._id;

    const pagesData = result.map((page, index) => ({
      book: newBook._id,
      pageNumber: index + 1,
      imagePath: `/uploads/books/${slug}/page.${index + 1}.jpg`,
      status: 'available'
    }));

    await Page.insertMany(pagesData);
    // התמונות שבאתר מוקטנות; ה-PDF המקורי נשמר פרטית (מחוץ ל-public) לאימון מודל לספר.
    await keepBookSourcePdf(newBook._id, pdfBuffer, result.length);

    // ההודעה למנויים נכנסת לתור ונשלחת ברקע במנות (issue #306) — לא בתוך הבקשה
    const notification = sendNotification && !isHidden
      ? await queueBookNotification(newBook, { requestedBy: session.user?.id, schedule: after })
      : undefined;

    revalidateNow(CACHE_TAGS.BOOKS_ADMIN_LIST);

    return NextResponse.json({
      success: true, 
      message: 'הספר הועלה ועובד בהצלחה' + (notification?.status === 'queued' ? ' (ההודעה למנויים נשלחת ברקע)' : ''),
      bookId: newBook._id,
      ...(notification ? { notification } : {}),
    });

  } catch (error) {
    console.error('CRITICAL UPLOAD ERROR:', error);

    // --- ROLLBACK PROCEDURE ---
    try {
        console.log('Starting Rollback...');

        // 1. מחיקת הספר מה-DB
        if (createdBookId) {
            await Book.findByIdAndDelete(createdBookId);
            console.log('- Deleted Book document');
            
            await Page.deleteMany({ book: createdBookId });
            console.log('- Deleted associated Page documents');

            await removeBookSourcePdf(createdBookId);
        }

        // 2. מחיקת התיקייה הפיזית
        if (createdFolderPath && await fs.pathExists(/*turbopackIgnore: true*/ createdFolderPath)) {
            await fs.remove(createdFolderPath);
            console.log('- Deleted physical folder');
        }

        console.log('Rollback completed.');

    } catch (cleanupError) {
        console.error('Rollback failed! System may have orphan files.', cleanupError);
    }

    if (error.code === 'PDF_CONVERSION_BUSY') { // נזהה עומס זמני בתור ההמרות החדש.
      return NextResponse.json({ error: 'שרת ההמרה עמוס. נסה שוב מאוחר יותר.' }, { status: 503, headers: { 'Retry-After': '30' } }); // נודיע שאפשר לנסות שוב לאחר המתנה.
    } // סוף הטיפול בעומס.

    return serverError('שגיאה בשרת. נסה שוב מאוחר יותר.');
  }
}
