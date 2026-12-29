import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import mongoose from 'mongoose'
import { authOptions } from '@/app/api/auth/[...nextauth]/route'
import connectDB from '@/lib/db'
import Book from '@/models/Book'
import Page from '@/models/Page'
import { hasBookLibraryAccess } from '@/lib/roles'
import { buildWorkspace } from '@/lib/offlineBooks/workspace'

// רשימת העמודים שהמשתמש עובד עליהם — למרכז העבודה המקומי ולאפליקציית שולחן העבודה
// (desktop/). תלוי-משתמש לחלוטין: אסור לשמור במטמון משותף.
const headers = { 'Cache-Control': 'private, no-store' }
// תקרות נגד תשובה בלתי-מוגבלת: משתמש עם הרבה ספרים אישיים גדולים. חריגה מסומנת ב-truncated.
const MAX_CLAIMED_PAGES = 2000
const MAX_PERSONAL_BOOKS = 200
const MAX_PERSONAL_PAGES = 20000

export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    const userId = session?.user?._id || session?.user?.id
    if (!userId) return NextResponse.json({ error: 'יש להתחבר כדי לראות את העמודים שלך' }, { status: 401, headers })
    if (!mongoose.isValidObjectId(userId)) return NextResponse.json({ error: 'משתמש לא תקין' }, { status: 400, headers })

    await connectDB()
    const owner = new mongoose.Types.ObjectId(String(userId))
    const [claimedPages, personalBooks] = await Promise.all([
      Page.find({ claimedBy: owner, status: 'in-progress' }).select('book pageNumber status claimedBy').limit(MAX_CLAIMED_PAGES).lean(),
      Book.find({ ownerId: owner }).select('name slug ownerId isHidden isPrivate totalPages completedPages hiddenPageRanges').sort({ _id: 1 }).limit(MAX_PERSONAL_BOOKS).lean(),
    ])
    const personalIds = personalBooks.map(book => book._id)
    const [personalPages, claimedBooks] = await Promise.all([
      personalIds.length
        ? Page.find({ book: { $in: personalIds }, $or: [{ status: 'available' }, { status: 'in-progress', claimedBy: owner }] })
          .select('book pageNumber status claimedBy').sort({ book: 1, pageNumber: 1 }).limit(MAX_PERSONAL_PAGES)
          .lean()
        : [],
      Book.find({ _id: { $in: [...new Set(claimedPages.map(page => String(page.book)))] } })
        .select('name slug ownerId isHidden isPrivate totalPages completedPages hiddenPageRanges').lean(),
    ])

    const truncated = claimedPages.length >= MAX_CLAIMED_PAGES || personalBooks.length >= MAX_PERSONAL_BOOKS
      || personalPages.length >= MAX_PERSONAL_PAGES
    const books = buildWorkspace({
      userId,
      isAdmin: hasBookLibraryAccess(session.user),
      claimedPages,
      personalPages,
      books: [...personalBooks, ...claimedBooks],
    })
    return NextResponse.json({ success: true, truncated, user: { id: String(userId), name: session.user.name || '' }, books }, { headers })
  } catch (error) {
    console.error('Offline workspace error:', error)
    return NextResponse.json({ error: 'שגיאה בטעינת רשימת העמודים' }, { status: 500, headers })
  }
}
