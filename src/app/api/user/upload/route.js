// Uploads/storage are supplied by the live installation, not bundled build assets.
import { NextResponse } from 'next/server';
import path from 'path';
import fs from 'fs-extra';
import slugify from 'slugify';
import connectDB from '@/lib/db';
import Book from '@/models/Book';
import Page from '@/models/Page';
import User from '@/models/User';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { convertPdfToImages } from '@/lib/pdfConverter';
import { removeBookSourcePdf } from '@/lib/bookSourcePdf';
import { keepBookSourcePdf } from '@/lib/bookSourcePdfStore';
import { unauthorized, badRequest, apiError, serverError } from '@/lib/apiResponse';

const UPLOAD_ROOT = process.env.UPLOAD_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), 'public', 'uploads');

export async function POST(request) {
  let createdBookId = null;
  let createdFolderPath = null;

  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user) {
        return unauthorized();
    }

    const userId = session.user.id || session.user._id;

    await connectDB();
    
    const formData = await request.formData();
    const file = formData.get('pdf');
    const bookName = formData.get('bookName');

    const userName = session.user.name || 'משתמש';
    const category = `אישי - ${userName}`;

    if (!file || !bookName) {
      return badRequest('Missing data');
    }

    let baseSlug = slugify(bookName, {
        replacement: '-',  
        remove: /[*+~.()'"!:@\/\\?]/g, 
        lower: false,      
        strict: false      
    });
    
    baseSlug = `u-${userId.toString().slice(-4)}-${baseSlug}`;
    const slug = baseSlug.replace(/^-+|-+$/g, '') || 'my-book';

    const existingBook = await Book.findOne({ slug: slug });
    const bookFolder = path.join(/*turbopackIgnore: true*/ UPLOAD_ROOT, 'books', slug);
    const folderExists = await fs.pathExists(/*turbopackIgnore: true*/ bookFolder);

    if (existingBook || folderExists) {
        return apiError(409, 'ספר בשם זה כבר קיים במערכת, אנא בחרו שם אחר');
    }
    
    createdFolderPath = bookFolder;
    await fs.ensureDir(bookFolder);

    const arrayBuffer = await file.arrayBuffer();
    const pdfBuffer = Buffer.from(arrayBuffer);
    const tempPdfPath = path.join(bookFolder, 'source.pdf');
    await fs.writeFile(tempPdfPath, pdfBuffer);

    const result = await convertPdfToImages(tempPdfPath, bookFolder);

    if (!result || result.length === 0) {
      throw new Error('Conversion failed');
    }

    const newBook = await Book.create({
      name: bookName,
      slug: slug,
      category: category,
      folderPath: `/uploads/books/${slug}`,
      totalPages: result.length,
      completedPages: 0,
      isHidden: true,
      isPrivate: true,
      ownerId: userId,
      originalOwnerId: userId
    });
    
    createdBookId = newBook._id;

    await User.findByIdAndUpdate(userId, {
        $addToSet: { hiddenInstructionsBooks: newBook._id.toString() }
    });

    const pagesData = result.map((page, index) => ({
      book: newBook._id,
      pageNumber: index + 1,
      imagePath: `/uploads/books/${slug}/page.${index + 1}.jpg`,
      status: 'in-progress',
      claimedBy: userId,
      claimedAt: new Date()
    }));

    await Page.insertMany(pagesData);
    // התמונות שבאתר מוקטנות; ה-PDF המקורי נשמר פרטית (מחוץ ל-public) לאימון מודל לספר.
    await keepBookSourcePdf(newBook._id, pdfBuffer, result.length);
    await fs.remove(tempPdfPath);

    return NextResponse.json({ 
      success: true, 
      message: 'Upload and conversion successful',
      bookId: newBook._id,
      slug: slug
    });

  } catch (error) {
    console.error('USER UPLOAD ERROR:', error);

    try {
        if (createdBookId) {
            await Book.findByIdAndDelete(createdBookId);
            await Page.deleteMany({ book: createdBookId });
            await removeBookSourcePdf(createdBookId);
        }
        if (createdFolderPath && await fs.pathExists(/*turbopackIgnore: true*/ createdFolderPath)) {
            await fs.remove(createdFolderPath);
        }
    } catch (cleanupError) {
        console.error('Rollback failed', cleanupError);
    }

    if (error.code === 'PDF_CONVERSION_BUSY') { // נזהה עומס זמני בתור ההמרות החדש.
      return NextResponse.json({ error: 'שרת ההמרה עמוס. נסה שוב מאוחר יותר.' }, { status: 503, headers: { 'Retry-After': '30' } }); // נודיע שאפשר לנסות שוב לאחר המתנה.
    } // סוף הטיפול בעומס.

    return serverError(error.message);
  }
}