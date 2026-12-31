// ייצוא PDF הקלט של עבודת OCR מקומית מהמקור השמור כשיש מיפוי תקף, אחרת מתמונות האתר.
// Uploads/storage are supplied by the live installation, not bundled build assets.
//
// - JPEG מוטמע כמו שהוא (embedJpg → DCTDecode על הבייטים המקוריים), בלי דחיסה מחדש.
//   PNG מוטמע lossless (embedPng). כל פורמט אחר → unsupported_image (לפי תוכן הקובץ, לא סיומת).
// - pdfPageIndex מבוסס-1 לפי סדר pageNumber; גודל כל עמוד = פיקסלים*72/300 (הצהרת 300dpi —
//   ראו DECLARED_DPI ב-localPdf.pure.js), כדי שהפייפליין ירנדר ברזולוציה המקורית.
// - imageSha256 לכל עמוד = sha256 של בייטי קובץ התמונה; inputSha256 = sha256 של קובץ ה-PDF.
// - תמונה חסרה או פגומה: אין דילוג שקט (בניגוד ל-export-pdf) — מיפוי חסר שובר את החוזה.
// - הקובץ נכתב עמיד (זמני → fsync → rename) לשם input-<sha>.pdf לפני שה-DB מפנה אליו.
// - פלט דטרמיניסטי: בלי תאריכי יצירה/שינוי במטא-דאטה, כך שאותו קלט נותן אותו sha
//   (ניסיון חוזר עם אותו requestId מגיע לאותו קובץ ולא יוצר עותק נוסף).
//
// זיכרון: pdf-lib בונה את כל הקובץ בזיכרון — בשיא בערך פעמיים נפח התמונות (בייטי ה-JPEG
// המוחזקים עד save + הפלט). לכן נבדקת תקרת נפח לפי גודל הקבצים **לפני** קריאתם, ו-PNG
// מוטמע מיד (img.embed) כדי שהפיקסלים המפוענחים ישתחררו לפני העמוד הבא.
// imports יחסיים בלבד (נבדק ב-node:test).
import { jobInputBuildLimiter, JOB_INPUT_BUILD_WAIT_MS } from './localLimiters.js';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFObjectCopier, PDFPage } from 'pdf-lib';
import sharp from 'sharp';
import { bookSourcePdfPath, sourcePdfPageFor } from '../bookSourcePdf.js';
import { resolveImageFsPath } from './images.js';
import { writeJobFileDurable, JOB_ID_RE } from './localStorage.js';
import {
  LocalInputError,
  buildPageMap,
  checkLimits,
  pageSizeForImage,
  readLocalLimits,
  sniffImageKind,
  standaloneBytes,
} from './localPdf.pure.js';

// שגיאות fs שנובעות מהנתיב עצמו (לא מתקלת I/O רגעית) — ניסיון חוזר לא יעזור, ולכן
// מסווגות כתמונה חסרה (סופי): קובץ/תיקייה לא קיימים, נתיב ארוך מדי, לולאת קישורים,
// או נתיב עם תו NUL (Node זורק ERR_INVALID_ARG_VALUE). EACCES/EIO וכד' — זמניים.
const MISSING_CODES = new Set(['ENOENT', 'ENOTDIR', 'EISDIR', 'ENAMETOOLONG', 'ELOOP', 'ERR_INVALID_ARG_VALUE']);

// שלב 1 (זול, בלי לקרוא תוכן): נתיב חוקי וקיים לכל עמוד, ומועד עדכון. מחזיר את הנתיבים
// ואת הגדלים לבדיקת התקרה. כל הבעיות נאספות ומדווחות יחד.
async function statPages(pages) {
  const missing = [];
  const missingTs = [];
  const fsPaths = [];
  const sizes = [];
  for (const p of pages) {
    if (!(p.updatedAt instanceof Date) || Number.isNaN(p.updatedAt.getTime())) missingTs.push(p.pageNumber);
    let fsPath = null;
    try {
      fsPath = resolveImageFsPath(p.imagePath);
      const st = await fs.stat(/*turbopackIgnore: true*/ fsPath);
      if (!st.isFile()) throw Object.assign(new Error('not a file'), { code: 'EISDIR' });
      sizes.push(st.size);
    } catch (err) {
      // נתיב מחוץ לתיקיית ההעלאות (resolveImageFsPath זורק בלי code) או קובץ שאינו קיים
      if (err?.code && !MISSING_CODES.has(err.code)) throw err; // I/O זמני — ניתן לנסות שוב
      missing.push(p.pageNumber);
    }
    fsPaths.push(fsPath);
  }
  if (missing.length) throw new LocalInputError('missing_image', { pageNumbers: missing });
  if (missingTs.length) throw new LocalInputError('missing_timestamp', { pageNumbers: missingTs });
  return { fsPaths, sizes };
}

/**
 * בונה את קובץ ה-PDF של עבודה מקומית ושומר אותו באחסון הפרטי.
 * @param {object} args
 * @param {string} args.jobId מזהה העבודה (24 hex)
 * @param {Array<{_id:any,pageNumber:number,imagePath:string,updatedAt:Date}>} args.pages
 *   העמודים לעיבוד, כבר נבחרים וממוינים (selectPagesForLocal)
 * @param {{maxPages:number,maxBytes:number}} [args.limits]
 * @returns {Promise<{inputPath:string,inputSha256:string,inputBytes:number,pageMap:object[]}>}
 *   inputPath יחסי לשורש האחסון; pageMap בצורת PageMapEntrySchema (pageMapEntryToContract לחוזה).
 * @throws {LocalInputError} בשגיאת קלט סופית (no_pages, missing_image, unsupported_image,
 *   missing_timestamp, invalid_page_number, too_many_pages, input_too_large). כל חריגה אחרת — זמנית.
 */
export async function buildJobInput(args) {
  // בניית PDF טוענת תמונות רבות לזיכרון — אחת בכל רגע בתהליך (המתנה חסומה; חריגה זמנית אחרת)
  return jobInputBuildLimiter.run(() => buildJobInputUnlimited(args), { timeoutMs: JOB_INPUT_BUILD_WAIT_MS });
}

// קישור מעמוד לעמוד גורר העתקה של עמוד היעד, ושרשרת קישורים ("הבא" בכל עמוד) את כל הספר ברקורסיה
// שגולשת מהמחסנית. קישורים וחוטי קריאה (B) אינם חלק ממה שמזהים; שאר ההערות (חותמות וכד') נשארות.
function dropPageLinks(page) {
  page.node.delete(PDFName.of('B'));
  const annots = page.node.lookup(PDFName.of('Annots'));
  if (!(annots instanceof PDFArray)) return;
  for (let i = annots.size() - 1; i >= 0; i--) {
    const annot = annots.lookup(i);
    if (annot instanceof PDFDict && annot.get(PDFName.of('Subtype')) === PDFName.of('Link')) annots.remove(i);
  }
}

async function buildJobInputUnlimited({ jobId, pages, book = null, limits = readLocalLimits(), env = process.env }) {
  if (typeof jobId !== 'string' || !JOB_ID_RE.test(jobId)) throw new Error('invalid_job_id');
  if (!Array.isArray(pages) || pages.length === 0) throw new LocalInputError('no_pages');

  const countErr = checkLimits({ count: pages.length, totalBytes: 0 }, limits);
  if (countErr) throw new LocalInputError(countErr.code, { messageHe: countErr.messageHe });

  const { fsPaths, sizes } = await statPages(pages);

  // updateMetadata:false — בלי CreationDate/ModDate/Creator אוטומטיים (פלט דטרמיניסטי)
  const pdfDoc = await PDFDocument.create({ updateMetadata: false });
  pdfDoc.setProducer('Otzaria');

  // Read and hash the same bytes that are parsed, so a replacement during preparation
  // cannot pair a verified source hash with another PDF's pages.
  let sourceDoc = null;
  if (pages.some(page => sourcePdfPageFor(book, page))) {
    try {
      const sourcePath = bookSourcePdfPath(book._id, env);
      const stat = await fs.stat(sourcePath);
      if (!stat.isFile() || stat.size > limits.maxBytes) throw new RangeError('original PDF exceeds input limit');
      const source = await fs.readFile(sourcePath);
      if (source.byteLength > limits.maxBytes) throw new RangeError('original PDF exceeds input limit');
      if (createHash('sha256').update(source).digest('hex') === book.sourcePdf.sha256) {
        sourceDoc = await PDFDocument.load(source, { updateMetadata: false });
        if (sourceDoc.getPageCount() !== book.sourcePdf.pages) sourceDoc = null;
      }
    } catch (error) {
      console.warn(`[ocr-input] original PDF unavailable: ${error?.code || error?.name || 'unknown'}`);
    }
  }

  // רק תמונות שייכנסו לקובץ: עמוד שנלקח מהמקור לא מוסיף את תמונת האתר שלו
  let totalBytes = sizes.reduce((sum, size, i) => sum + (sourceDoc && sourcePdfPageFor(book, pages[i]) ? 0 : size), 0);
  const sizeErr = checkLimits({ count: pages.length, totalBytes }, limits);
  if (sizeErr) throw new LocalInputError(sizeErr.code, { messageHe: sizeErr.messageHe });

  // מעתיק אחד לכל העמודים: copyPages פותח מעתיק חדש בכל קריאה, וגופן או תמונה משותפים היו מועתקים שוב לכל עמוד
  const copier = sourceDoc && PDFObjectCopier.for(sourceDoc.context, pdfDoc.context);
  const unsupported = [];
  const broken = [];
  const withHashes = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    let buf;
    try {
      buf = await fs.readFile(/*turbopackIgnore: true*/ fsPaths[i]);
    } catch (err) {
      if (!MISSING_CODES.has(err?.code)) throw err;
      broken.push(p.pageNumber); // נמחק בין stat לקריאה
      continue;
    }
    const imageSha256 = createHash('sha256').update(buf).digest('hex');
    const entry = { _id: p._id, pageNumber: p.pageNumber, updatedAt: p.updatedAt, imageSha256 };
    withHashes.push(entry);
    const sourceNumber = sourceDoc && sourcePdfPageFor(book, p);
    if (sourceNumber) {
      try {
        const meta = await sharp(buf).metadata();
        const sourcePage = sourceDoc.getPage(sourceNumber - 1);
        dropPageLinks(sourcePage);
        const box = sourcePage.getCropBox();
        const quarterTurn = Math.abs(sourcePage.getRotation().angle % 180) === 90;
        const sourceRatio = quarterTurn ? box.height / box.width : box.width / box.height;
        const displayRatio = meta.width / meta.height;
        if (Math.abs(sourceRatio / displayRatio - 1) < 0.02) {
          const node = copier.copy(sourcePage.node);
          pdfDoc.addPage(PDFPage.of(node, pdfDoc.context.register(node), pdfDoc));
          entry.displayImageSize = [meta.width, meta.height];
          continue;
        }
      } catch (error) {
        // עמוד מקור ש-pdf-lib לא מצליח לקרוא (למשל בלי MediaBox) — תמונת האתר, כמו במקור חסר
        console.warn(`[ocr-input] original page ${sourceNumber} unusable: ${error?.code || error?.name || 'unknown'}`);
      }
    }

    // מיפוי למקור הוא רק מועמד: יחס מידות שונה או עמוד פגום מחזירים לתמונה.
    // סופרים אותה לפני ההטמעה כדי לא לצבור את כל תמונות הספר עד בדיקת הפלט.
    // בתמונות שכבר נספרו מתקנים גם שינוי בגודל בין stat לקריאה.
    totalBytes += sourceNumber ? buf.byteLength : buf.byteLength - sizes[i];
    const fallbackSizeErr = checkLimits({ count: pages.length, totalBytes }, limits);
    if (fallbackSizeErr) throw new LocalInputError(fallbackSizeErr.code, { messageHe: fallbackSizeErr.messageHe });

    const kind = sniffImageKind(buf);
    if (kind !== 'jpg' && kind !== 'png') {
      unsupported.push(p.pageNumber);
      continue;
    }
    if (unsupported.length || broken.length) continue; // ממילא ייכשל — רק אוספים את כל הבעיות

    let image;
    try {
      const bytes = standaloneBytes(buf);
      image = kind === 'jpg' ? await pdfDoc.embedJpg(bytes) : await pdfDoc.embedPng(bytes);
      // הטמעה מיידית: ב-PNG משחררת את הפיקסלים המפוענחים (נדחסים ל-Flate); ב-JPEG — כלום.
      await image.embed();
    } catch {
      broken.push(p.pageNumber);
      continue;
    }
    // גודל העמוד בנקודות = פיקסלים*72/300 (DECLARED_DPI) — כך הפייפליין מרנדר ברזולוציה המקורית
    const [width, height] = pageSizeForImage(image.width, image.height);
    const page = pdfDoc.addPage([width, height]);
    page.drawImage(image, { x: 0, y: 0, width, height });
  }
  if (unsupported.length) throw new LocalInputError('unsupported_image', { pageNumbers: unsupported });
  if (broken.length) throw new LocalInputError('missing_image', { pageNumbers: broken });

  const pageMap = buildPageMap(withHashes).map((entry, i) => ({
    ...entry,
    ...(withHashes[i].displayImageSize ? { displayImageSize: withHashes[i].displayImageSize } : {}),
  }));
  if (pdfDoc.getPageCount() !== pageMap.length) throw new Error('page_count_mismatch');

  const pdfBytes = await pdfDoc.save({ useObjectStreams: false, addDefaultPage: false });
  const outErr = checkLimits({ count: pageMap.length, totalBytes: pdfBytes.byteLength }, limits);
  if (outErr) throw new LocalInputError(outErr.code, { messageHe: outErr.messageHe });

  const written = await writeJobFileDurable(jobId, 'input', pdfBytes, env);
  return {
    inputPath: written.relPath,
    inputSha256: written.sha256,
    inputBytes: written.bytes,
    pageMap,
  };
}
