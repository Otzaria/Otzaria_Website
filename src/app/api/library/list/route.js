import { NextResponse } from 'next/server';
import connectDB from '@/lib/db';
import Book from '@/models/Book';
import Page from '@/models/Page';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { hasBookLibraryAccess } from '@/lib/roles';
import { serverError } from '@/lib/apiResponse';
import { firstVisiblePage, hiddenPageConditions, hiddenPagesCount } from '@/lib/hiddenPages';

export const dynamic = 'force-dynamic';

// ?view=catalog — קטלוג /library/books: אותן שורות, בלי השדות שהקטלוג אינו קורא
// (editingInfo — ההנחיות המלאות של כל ספר, רוב משקל התגובה — lastUpdated ושמות
// הבעלים). בלי הפרמטר (ניהול ספרים, תזכורות) — התגובה המלאה, כבעבר.
const CATALOG_OMITTED_FIELDS = ['editingInfo', 'lastUpdated', 'ownerName', 'originalOwnerId', 'originalOwnerName'];

export async function GET(request) {
  try {
    const catalogView = new URL(request.url).searchParams.get('view') === 'catalog';

    const session = await getServerSession(authOptions);
    const isAdmin = hasBookLibraryAccess(session?.user);

    await connectDB();

    const query = isAdmin ? {} : { isHidden: { $ne: true } };

    let booksQuery = Book.find(query)
      .select(catalogView
        ? 'name slug totalPages category updatedAt isHidden ownerId isPrivate hiddenPageRanges'
        : 'name slug totalPages category updatedAt isHidden editingInfo ownerId originalOwnerId isPrivate hiddenPageRanges')
      .populate('ownerId', 'name');
    if (!catalogView) booksQuery = booksQuery.populate('originalOwnerId', 'name');
    const books = await booksQuery
      .sort({ updatedAt: -1 })
      .lean();

    // לציבור המספרים (והתמונה) מתייחסים לעמודים הגלויים בלבד
    const hiddenPages = isAdmin ? [] : books.flatMap(book =>
      hiddenPageConditions(book.hiddenPageRanges).map(range => ({ book: book._id, ...range })));

    const stats = await Page.aggregate([
      ...(hiddenPages.length ? [{ $match: { $nor: hiddenPages } }] : []),
      {
        $group: {
          _id: '$book',
          completed: { 
            $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } 
          },
          inProgress: { 
            $sum: { $cond: [{ $eq: ["$status", "in-progress"] }, 1, 0] } 
          }
        }
      }
    ]);

    const statsMap = stats.reduce((acc, curr) => {
      acc[curr._id.toString()] = curr;
      return acc;
    }, {});

    const formattedBooks = books.map(book => {
      const bookStats = statsMap[book._id.toString()] || { completed: 0, inProgress: 0 };
      const totalPages = isAdmin ? book.totalPages : book.totalPages - hiddenPagesCount(book.hiddenPageRanges, book.totalPages);
      const thumbnailPage = isAdmin ? 1 : firstVisiblePage(book.hiddenPageRanges);
      
      return {
        id: book._id,
        name: book.name,
        path: book.slug,
        thumbnail: `/uploads/books/${book.slug}/page.${thumbnailPage}.jpg`,
        totalPages,
        completedPages: bookStats.completed,
        inProgressPages: bookStats.inProgress,
        availablePages: Math.max(0, totalPages - bookStats.completed - bookStats.inProgress),
        category: book.category || 'כללי',
        status: bookStats.completed === totalPages ? 'completed' : 'in-progress',
        lastUpdated: book.updatedAt,
        isHidden: book.isHidden || false,
        ...(isAdmin && book.hiddenPageRanges?.length ? { hiddenPageRanges: book.hiddenPageRanges } : {}),
        editingInfo: book.editingInfo || null,
        
        ownerId: book.ownerId,
        ownerName: book.ownerId?.name || null,
        originalOwnerId: book.originalOwnerId?._id || book.originalOwnerId || null,
        originalOwnerName: book.originalOwnerId?.name || null,
        isPrivate: book.isPrivate || false
      };
    });

    if (catalogView) {
      for (const book of formattedBooks) {
        for (const field of CATALOG_OMITTED_FIELDS) delete book[field];
      }
    }

    return NextResponse.json({ success: true, books: formattedBooks });

  } catch (error) {
    console.error('Library List Error:', error);
    return serverError('שגיאה בטעינת הספרייה');
  }
}