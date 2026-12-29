import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import connectDB from '@/lib/db';
import Book from '@/models/Book';
import Page from '@/models/Page';
import { notFound, serverError } from '@/lib/apiResponse';
import { hasBookLibraryAccess } from '@/lib/roles';
import { isPageHidden, canSeeHiddenPages } from '@/lib/hiddenPages';

export async function GET(request, { params }) {
  try {
    await connectDB();

    const { id } = await params;
    const decodedId = decodeURIComponent(id);

    const book = await Book.findOne({
        $or: [{ slug: decodedId }, { name: decodedId }]
    }).lean();

    if (!book) {
      return notFound('הספר לא נמצא');
    }

    const restricted = Boolean(book.isHidden || book.isPrivate || book.ownerId);
    if (restricted) {
      const session = await getServerSession(authOptions);
      const user = session?.user;
      const userId = user?._id || user?.id;
      const ownsBook = userId && book.ownerId && String(book.ownerId) === String(userId);
      if (!ownsBook && !hasBookLibraryAccess(user)) return notFound('הספר לא נמצא');
    }

    if (!book.examplePage) {
        return notFound('לא הוגדר עמוד דוגמא לספר זה');
    }

    // עמוד דוגמה שהוסתר: לציבור אין דוגמה; התשובה למי שרואה אותו לא נשמרת במטמון משותף
    const hiddenExample = isPageHidden(book.hiddenPageRanges, book.examplePage);
    if (hiddenExample) {
      const user = (await getServerSession(authOptions))?.user;
      const viewer = { isAdmin: hasBookLibraryAccess(user), userId: user?._id || user?.id };
      if (!canSeeHiddenPages(book, viewer)) return notFound('לא הוגדר עמוד דוגמא לספר זה');
    }

    const page = await Page.findOne({
        book: book._id,
        pageNumber: book.examplePage
    }).lean();

    if (!page) {
        return notFound('עמוד הדוגמא לא נמצא במערכת');
    }

    const contentData = {
        content: page.content || '',
        leftColumn: page.leftColumn || '',
        rightColumn: page.rightColumn || '',
        twoColumns: page.twoColumns || (!!page.rightColumn || !!page.leftColumn),
        rightColumnName: page.rightColumnName || 'חלק 1',
        leftColumnName: page.leftColumnName || 'חלק 2'
    };

    return NextResponse.json({
      success: true,
      bookName: book.name,
      pageNumber: book.examplePage,
      image: page.imagePath || page.thumbnail, 
      text: contentData
    }, restricted || hiddenExample ? { headers: { 'Cache-Control': 'private, no-store' } } : undefined);

  } catch (error) {
    console.error('Error fetching example page:', error);
    return serverError('שגיאה בשרת');
  }
}