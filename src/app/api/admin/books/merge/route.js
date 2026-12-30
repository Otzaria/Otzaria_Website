// Uploads/storage are supplied by the live installation, not bundled build assets.
import { NextResponse } from 'next/server';
import path from 'path';
import fs from 'fs-extra';
import slugify from 'slugify';
import connectDB from '@/lib/db';
import Book from '@/models/Book';
import Page from '@/models/Page';
import OcrPageResult from '@/models/OcrPageResult';
import OcrConflict from '@/models/OcrConflict';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { hasBookLibraryAccess } from '@/lib/roles';
import { removeBookSourcePdf } from '@/lib/bookSourcePdf';
import { CACHE_TAGS, revalidateNow } from '@/lib/cacheTags';
import { badRequest, notFound, requireAccess, serverError } from '@/lib/apiResponse';
import { isPageHidden, rangesFromPageNumbers } from '@/lib/hiddenPages';
import {
    BOOK_APPLY_IN_PROGRESS_MESSAGE_HE,
    cancelActiveOcrForBooks,
    cancelLateOcrJobsQuiet,
    isOcrApplyInProgress,
} from '@/lib/ocr/localCancel';

const UPLOAD_ROOT = path.resolve(/*turbopackIgnore: true*/ process.env.UPLOAD_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), 'public', 'uploads'));

export async function POST(request) {
    console.log('--- Starting Merge Process (Fix V2) ---');

    try {
        const session = await getServerSession(authOptions);
        const denied = requireAccess(session, hasBookLibraryAccess);
        if (denied) return denied;

        await connectDB();

        const body = await request.json();
        const { bookIds, newName, isHidden } = body;

        if (!bookIds || !Array.isArray(bookIds) || bookIds.length < 2) {
            return badRequest('יש לבחור לפחות 2 ספרים למיזוג');
        }

        const existingName = await Book.findOne({ name: newName });
        if (existingName) {
            return badRequest('שם הספר כבר קיים במערכת');
        }

        const oldBooks = await Book.find({ _id: { $in: bookIds } });
        const sortedOldBooks = bookIds.map(id => oldBooks.find(b => b._id.toString() === id)).filter(Boolean);

        if (sortedOldBooks.length < 2) {
            return notFound('חלק מהספרים לא נמצאו');
        }

        // הספרים הישנים נמחקים בסוף המיזוג — ביטול מתועד של עבודות OCR פעילות שלהם קודם,
        // לפני יצירת הספר החדש ולפני כל שינוי. אם קליטת תוצאה מקומית בעיצומה — 409 ולא נוגעים.
        const oldBookIds = sortedOldBooks.map(b => b._id);
        const cancelOpts = { reason: 'book_merged', byName: session.user?.name || '' };
        try {
            await cancelActiveOcrForBooks(oldBookIds, cancelOpts);
        } catch (err) {
            if (isOcrApplyInProgress(err)) {
                return NextResponse.json(
                    { error: BOOK_APPLY_IN_PROGRESS_MESSAGE_HE, code: 'apply_started' },
                    { status: 409 }
                );
            }
            throw err;
        }

        const safeName = slugify(newName, { replacement: '-', remove: /[*+~.()'"!:@\/\\?]/g, lower: false, strict: false });
        const sanitizedName = safeName.replace(/[^\w\u0590-\u05FF\-]/g, '');
        const slug = `${sanitizedName}-${Date.now().toString().slice(-6)}`;
        const newBookFolder = path.join(/*turbopackIgnore: true*/ UPLOAD_ROOT, 'books', slug);
        const newRelativeFolderPath = `/uploads/books/${slug}`;

        await fs.ensureDir(newBookFolder);
        console.log(`Created folder: ${newBookFolder}`);

        const firstBook = sortedOldBooks[0];

        let newThumbnailPath = null;
        if (firstBook.thumbnail && firstBook.thumbnail.startsWith('/uploads/')) {
            try {
                const oldThumbName = path.basename(firstBook.thumbnail);
                // Decode URI to handle Hebrew chars in paths
                const decodedThumbPath = decodeURIComponent(firstBook.thumbnail);
                const absoluteOldThumbPath = path.join(/*turbopackIgnore: true*/ process.cwd(), 'public', decodedThumbPath);

                if (await fs.pathExists(/*turbopackIgnore: true*/ absoluteOldThumbPath)) {
                    await fs.copy(/*turbopackIgnore: true*/ absoluteOldThumbPath, path.join(/*turbopackIgnore: true*/ newBookFolder, oldThumbName));
                    newThumbnailPath = `${newRelativeFolderPath}/${oldThumbName}`;
                }
            } catch (e) {
                console.error('Thumbnail copy error:', e);
            }
        }

        const newBook = await Book.create({
            name: newName,
            slug: slug,
            category: firstBook.category || 'כללי',
            author: firstBook.author || '',
            description: `מיזוג של ספרים: ${sortedOldBooks.map(b => b.name).join(', ')}`,
            folderPath: newRelativeFolderPath,
            thumbnail: newThumbnailPath,
            totalPages: 0,
            completedPages: 0,
            isHidden: true
        });

        console.log(`New book created: ${newBook.name} (${newBook._id})`);

        let globalPageCount = 0;
        let totalCompleted = 0;
        const newPagesData = [];
        const hiddenNumbers = []; // ההסתרה החלקית של ספרי המקור עוברת למספור החדש

        for (const oldBook of sortedOldBooks) {
            console.log(`Processing book: ${oldBook.name}`);

            let pages = await Page.find({ bookId: oldBook._id }).sort({ pageNumber: 1 });
            if (pages.length === 0) {
                pages = await Page.find({ book: oldBook._id }).sort({ pageNumber: 1 });
            }

            console.log(`Found ${pages.length} pages.`);

            for (const page of pages) {
                globalPageCount++;
                if (isPageHidden(oldBook.hiddenPageRanges, page.pageNumber)) hiddenNumbers.push(globalPageCount);

                const sourceImagePath = page.imagePath || page.path || page.url;

                if (!sourceImagePath) {
                    console.warn(`Page ${page._id} missing image path, skipping file copy.`);
                    continue;
                }

                const decodedSourcePath = decodeURIComponent(sourceImagePath);
                const oldAbsolutePath = path.join(/*turbopackIgnore: true*/ process.cwd(), 'public', decodedSourcePath);

                const extension = path.extname(decodedSourcePath) || '.jpg';
                const newFileName = `page-${globalPageCount}${extension}`;
                const newAbsolutePath = path.join(newBookFolder, newFileName);
                const newRelativePath = `${newRelativeFolderPath}/${newFileName}`;

                // העתקה
                if (await fs.pathExists(/*turbopackIgnore: true*/ oldAbsolutePath)) {
                    await fs.copy(oldAbsolutePath, newAbsolutePath);
                } else {
                    console.warn(`File missing on disk: ${oldAbsolutePath}`);
                }

                // הוספה למערך השמירה
                newPagesData.push({
                    book: newBook._id,
                    bookId: newBook._id,
                    pageNumber: globalPageCount,
                    imagePath: newRelativePath,
                    path: newRelativePath,
                    width: page.width || 0,
                    height: page.height || 0,
                    status: 'available'
                });
            }

            totalCompleted += (oldBook.completedPages || 0);
        }

        console.log(`Total pages to insert: ${newPagesData.length}`);

        if (newPagesData.length > 0) {
            await Page.insertMany(newPagesData);
            console.log('Pages inserted successfully.');
        }


        newBook.totalPages = globalPageCount;
        newBook.completedPages = totalCompleted;
        if (hiddenNumbers.length) newBook.hiddenPageRanges = rangesFromPageNumbers(hiddenNumbers);
        // החשיפה לציבור מתרחשת רק אחרי שהעמודים והטווחים הממופים נשמרים.
        newBook.isHidden = isHidden || false;
        await newBook.save();


        for (const oldBook of sortedOldBooks) {
            // 1. מחיקת רשומות מה-DB
            await Page.deleteMany({ $or: [{ bookId: oldBook._id }, { book: oldBook._id }] });
            // נתוני OCR מקומי (OcrPageResult) של העמודים הישנים — כמו במחיקת ספר. המיזוג יוצר עמודים
            // חדשים (מזהים חדשים, בלי טקסט ובלי lastOcrJobId), ולכן אין למה להעביר את הרשומות.
            await OcrPageResult.deleteMany({ book: oldBook._id });
            // התנגשויות OCR (OcrConflict, כולל ocrText מלא) מצביעות על העמודים הישנים שנמחקו — נמחקות איתם.
            await OcrConflict.deleteMany({ book: oldBook._id });
            await Book.findByIdAndDelete(oldBook._id);
            // הספר הממוזג ממספר עמודים מחדש, כך שה-PDF המקורי כבר לא תואם לעמודיו — נמחק עם הספר הישן
            await removeBookSourcePdf(oldBook._id);

            // 2. טיפול במחיקת הקבצים הפיזיים
            const folderPathRaw = oldBook.folderPath || (oldBook.path ? `/uploads/books/${oldBook.path}` : null);

            if (folderPathRaw) {
                try {
                    const decodedFolder = decodeURIComponent(folderPathRaw);

                    // הסרת לוכסן התחלתי אם קיים כדי ש-join יעבוד נכון
                    const normalizedRelative = decodedFolder.startsWith('/') ? decodedFolder.slice(1) : decodedFolder;

                    // בניית נתיב מוחלט לקובץ בתוך תיקיית public
                    const absoluteFolderToDelete = path.resolve(/*turbopackIgnore: true*/ process.cwd(), 'public', normalizedRelative);

                    // הכלל המוזהב: אימות שהתיקייה למחיקה כלואה בתוך UPLOAD_ROOT
                    // אנחנו מוסיפים path.sep כדי למנוע מחיקה של תיקייה כמו "uploads_backup"
                    if (absoluteFolderToDelete.startsWith(UPLOAD_ROOT + path.sep)) {

                        // בדיקה נוספת: לא מוחקים את תיקיית השורש עצמה בטעות
                        if (absoluteFolderToDelete !== UPLOAD_ROOT) {
                            if (await fs.pathExists(/*turbopackIgnore: true*/ absoluteFolderToDelete)) {
                                await fs.remove(absoluteFolderToDelete);
                                console.log(`Successfully deleted folder: ${absoluteFolderToDelete}`);
                            }
                        }
                    } else {
                        console.warn(`Blocked attempt to delete unauthorized path: ${absoluteFolderToDelete}`);
                    }
                } catch (e) {
                    console.error('Error during folder deletion safety check:', e);
                }
            }
        }

        // עבודה שהתחילה על ספר ישן בזמן המיזוג — מבוטלת גם היא (לא זורק)
        await cancelLateOcrJobsQuiet(oldBookIds, cancelOpts);

        revalidateNow(CACHE_TAGS.BOOKS_ADMIN_LIST);

        return NextResponse.json({ success: true, bookId: newBook._id });

    } catch (error) {
        console.error('CRITICAL MERGE ERROR:', error);

        return serverError('Internal Server Error');
    }
}
