import { NextResponse, after } from 'next/server';
import connectDB from '@/lib/db';
import Book from '@/models/Book';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { queueBookNotification } from '@/lib/book-notifications/request';
import { hasBookLibraryAccess } from '@/lib/roles';
import { CACHE_TAGS, revalidateNow } from '@/lib/cacheTags';
import { badRequest, notFound, requireAccess, serverError } from '@/lib/apiResponse';
import { normalizeHiddenRanges } from '@/lib/hiddenPages';

export async function PUT(request) {
  try {
    const session = await getServerSession(authOptions);

    // בדיקת הרשאות מנהל
    const denied = requireAccess(session, hasBookLibraryAccess);
    if (denied) return denied;

    const { bookId, name, category, author, description, isHidden, hiddenPageRanges, sendNotification } = await request.json();
    await connectDB();

    // שליפת הספר הנוכחי לבדיקת סטטוס לפני עדכון
    const currentBook = await Book.findById(bookId);

    if (!currentBook) {
        return notFound('Book not found');
    }

    // בדיקה: האם הספר הוא אישי?
    // לפי המודל שלך, ספר אישי הוא כזה שיש לו ownerId (שויך למשתמש) או שדה isPrivate
    const isPersonalBook = currentBook.ownerId || currentBook.isPrivate;

    // חסימה: אם הספר אישי ומנסים להפוך אותו לגלוי (isHidden = false)
    if (isPersonalBook && isHidden === false) {
        return badRequest('לא ניתן להפוך ספרים אישיים לגלויים');
    }

    // הסתרה חלקית: לא נשלח = לא משתנה, [] = ביטול
    let ranges;
    if (hiddenPageRanges !== undefined) {
        const parsed = normalizeHiddenRanges(hiddenPageRanges, { total: currentBook.totalPages });
        if (!parsed.ok) return badRequest(parsed.error);
        ranges = parsed.ranges;
    }

    // בדיקה ששם הספר לא תפוס ע"י ספר אחר
    if (name && name !== currentBook.name) {
        const existing = await Book.findOne({ name, _id: { $ne: bookId } });
        if (existing) {
            return badRequest('שם הספר כבר קיים במערכת');
        }
    }

    const updatedBook = await Book.findByIdAndUpdate(
        bookId,
        { name, category, author, description, isHidden, ...(ranges ? { hiddenPageRanges: ranges } : {}) },
        { returnDocument: 'after' }
    );

    if (!updatedBook) {
        return notFound('Book not found');
    }

    // ההודעה למנויים נכנסת לתור ונשלחת ברקע במנות (issue #306) — לא בתוך הבקשה
    const notification = sendNotification && isHidden === false
        ? await queueBookNotification(updatedBook, { requestedBy: session.user?.id, schedule: after })
        : undefined;

    revalidateNow(CACHE_TAGS.BOOKS_ADMIN_LIST);

    return NextResponse.json({ success: true, book: updatedBook, ...(notification ? { notification } : {}) });

  } catch (error) {
    console.error('Update Error:', error);
    return serverError('Internal Server Error');
  }
}