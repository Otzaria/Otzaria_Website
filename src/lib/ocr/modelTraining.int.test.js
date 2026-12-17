// @vitest-environment node
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { unzipSync, strFromU8 } from 'fflate';
import { createHash } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { bookSourcePdfPath, storeBookSourcePdf } from '@/lib/bookSourcePdf';
import * as pdfRenderer from '@/lib/pdfRendererRaw';
import { startMongo } from '@/lib/corrections/testing/mongo';
import Book from '@/models/Book';
import Page from '@/models/Page';
import OcrJob from '@/models/OcrJob';
const state = vi.hoisted(() => ({ root: '' }));
vi.mock('./images', () => ({ resolveImageFsPath: () => path.join(state.root, 'page.png') }));
import { createTraining } from './modelTraining';
let db, book;
beforeAll(async () => {
  vi.stubEnv('REQUIRE_MONGODB_TESTS', '1'); db = await startMongo();
  state.root = await fs.mkdtemp(path.join(os.tmpdir(), 'otz-train-'));
  vi.stubEnv('OCR_LOCAL_STORAGE_DIR', state.root);
  vi.stubEnv('BOOK_SOURCE_DIR', path.join(state.root, 'book-sources'));
  await sharp({ create: { width: 100, height: 200, channels: 3, background: '#ffffff' } }).png().toFile(path.join(state.root, 'page.png'));
}, 120000);
afterAll(async () => { await db?.stop(); await fs.rm(state.root, { recursive: true, force: true }); vi.unstubAllEnvs(); });
beforeEach(async () => { await db.reset(); book = await Book.create({ name: 'test', slug: 'train' }); });
const actor = { user: { id: 'b'.repeat(24), role: 'admin_ocr', name: 'Trainer' } };
const req = () => ({ bookId: String(book._id), requestId: 'training-request-123', script: 'square', epochs: 3,
  pageNumbers: [1,2,3,4,5], approved: true });
async function pages() {
  return Page.create(Array.from({ length: 5 }, (_, i) => ({ book: book._id, pageNumber: i+1,
    imagePath: '/uploads/page.png', status: 'completed', content: '<p>טקסט <b>מוגה</b> על ידי הקהילה</p>' })));
}
it('freezes the actual five completed book pages and their corrected text, without separate line annotations', async () => {
  const source = await pages();
  await Page.updateOne({ _id: source[2]._id }, { $set: {
    content: '<p>ראשי <b>תיבות</b><br>שורה שנייה</p><p>פסקה חדשה</p><script>hidden</script>',
  } });
  await Page.updateOne({ _id: source[1]._id }, { $set: { isTwoColumns: true, rightColumn: 'גוף הספר', leftColumn: 'פירוש מוגה' } });
  const result = await createTraining(req(), actor, 'worker-1');
  expect(result.status).toBe(202);
  const job = await OcrJob.findById(result.body.job.id).lean();
  expect(job.taskType).toBe('training'); expect(job.status).toBe('queued'); expect(job.totalPages).toBe(5);
  expect(job.trainingOptions.bookId).toBe(String(book._id));
  const packagePath = path.join(state.root, job.inputPath);
  const frozenPackage = await fs.readFile(packagePath);
  const zip = unzipSync(frozenPackage);
  const dataset = JSON.parse(strFromU8(zip['dataset.json']));
  expect(dataset.kind).toBe('corrected-pages'); expect(dataset.pages).toHaveLength(5);
  expect(dataset.pages[0].text).toBe('טקסט מוגה על ידי הקהילה');
  expect(dataset.pages[1].text).toBe('גוף הספר\nפירוש מוגה');
  expect(dataset.pages[2].text).toBe('ראשי תיבות\nשורה שנייה\nפסקה חדשה');
  expect((await sharp(zip[dataset.pages[0].image]).metadata()).width).toBe(100);
  await Page.updateOne({ _id: source[0]._id }, { $set: { content: 'changed later' } });
  expect((await createTraining(req(), actor, 'worker-1')).body.job.id).toBe(String(job._id));
  expect(await OcrJob.countDocuments()).toBe(1);
  expect((await Page.findById(source[0]._id)).content).toBe('changed later');
  expect(await fs.readFile(packagePath)).toEqual(frozenPackage);
  expect((await OcrJob.findById(job._id)).inputSha256).toBe(job.inputSha256);
  expect((await createTraining({ ...req(), epochs: 4 }, actor, 'worker-1')).status).toBe(409);
});
it('refuses incomplete pages and never falls back to OCR output or old line-training pools', async () => {
  const source = await pages(); await Page.updateOne({ _id: source[4]._id }, { $set: { status: 'in-progress' } });
  await expect(createTraining(req(), actor, 'worker-1')).rejects.toThrow('five_completed_pages_required');
  expect((await OcrJob.findOne()).status).toBe('failed');
});

async function bookWithSourcePdf() {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 6; i++) doc.addPage([72, 144]).drawText(`page ${i + 1}`, { x: 5, y: 70, size: 8 });
  const sourcePdf = await storeBookSourcePdf(String(book._id), Buffer.from(await doc.save()), 6);
  await Book.updateOne({ _id: book._id }, { $set: { folderPath: '/uploads/books/train', sourcePdf } });
  // עמוד 5 שומר שם של ספר ממוזג (page-5.jpg), ולכן אינו ממופה ל-PDF
  await Page.create(Array.from({ length: 5 }, (_, i) => ({ book: book._id, pageNumber: i + 1, status: 'completed',
    imagePath: i === 4 ? '/uploads/books/train/page-5.jpg' : `/uploads/books/train/page.${i + 1}.jpg`,
    content: `<p>טקסט מוגה ${i + 1}</p>` })));
}
async function frozen(jobId) {
  const job = await OcrJob.findById(jobId).lean();
  const zip = unzipSync(await fs.readFile(path.join(state.root, job.inputPath)));
  return { job, zip, dataset: JSON.parse(strFromU8(zip['dataset.json'])) };
}
it('renders training images from the stored original PDF at 300 DPI where the page still matches it', async () => {
  await bookWithSourcePdf();
  const result = await createTraining(req(), actor, 'worker-1');
  expect(result.status).toBe(202);
  expect(result.body.job.sourcePdfPages).toBe(4);
  const { job, zip, dataset } = await frozen(result.body.job.id);
  expect(job.trainingSourcePdfPages).toBe(4);
  expect(dataset.pages.map(p => p.imageSource)).toEqual(['source-pdf', 'source-pdf', 'source-pdf', 'source-pdf', 'page-image']);
  const meta = await sharp(zip[dataset.pages[0].image]).metadata();
  expect([meta.width, meta.height, meta.channels]).toEqual([300, 600, 1]);
  expect((await sharp(zip[dataset.pages[4].image]).metadata()).width).toBe(100);
  dataset.pages.forEach((p, i) => {
    const sha = createHash('sha256').update(zip[p.image]).digest('hex');
    expect(sha).toBe(p.imageSha256); expect(job.pageMap[i].imageSha256).toBe(sha);
  });
});
it('falls back to the site images when the stored PDF no longer matches its recorded hash', async () => {
  await bookWithSourcePdf();
  await fs.writeFile(bookSourcePdfPath(String(book._id)), 'replaced');
  const result = await createTraining(req(), actor, 'worker-1');
  expect(result.status).toBe(202);
  expect(result.body.job.sourcePdfPages).toBe(0);
  const { dataset, zip } = await frozen(result.body.job.id);
  expect(dataset.pages.every(p => p.imageSource === 'page-image')).toBe(true);
  expect((await sharp(zip[dataset.pages[0].image]).metadata()).width).toBe(100);
});

it('rejects invalid corrected text before occupying the shared PDF renderer', async () => {
  await bookWithSourcePdf();
  await Page.updateOne({ book: book._id, pageNumber: 5 }, { $set: { content: '<p><br></p>' } });
  const render = vi.spyOn(pdfRenderer, 'renderPdfPagesPng');
  try {
    await expect(createTraining(req(), actor, 'worker-1')).rejects.toThrow('invalid_corrected_page_text');
    expect(render).not.toHaveBeenCalled();
    expect((await OcrJob.findOne()).status).toBe('failed');
  } finally { render.mockRestore(); }
});
