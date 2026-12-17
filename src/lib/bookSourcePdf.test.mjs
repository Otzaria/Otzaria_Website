import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {
  bookSourcePdfPath, bookSourceRoot, removeBookSourcePdf, sourcePdfPageFor, storeBookSourcePdf,
} from './bookSourcePdf.js';

const BOOK_ID = 'a'.repeat(24);
const SHA = 'f'.repeat(64);

async function withRoot(fn) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'otzaria-book-src-'));
  try { return await fn({ BOOK_SOURCE_DIR: root }, root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

test('the source root is private storage, not the public uploads folder, and can be configured', () => {
  assert.equal(bookSourceRoot({}), path.resolve(process.cwd(), 'storage', 'book-sources'));
  assert.equal(bookSourceRoot({ BOOK_SOURCE_DIR: ' /data/src ' }), path.resolve('/data/src'));
  assert.ok(!bookSourceRoot({}).includes(`${path.sep}public${path.sep}`));
});

test('only a Mongo object id names a book folder (no traversal through the id)', () => {
  for (const bad of ['', '..', '../x', 'A'.repeat(24), 'a'.repeat(23), null, undefined]) {
    assert.throws(() => bookSourcePdfPath(bad, { BOOK_SOURCE_DIR: '/r' }), /invalid_book_id/);
  }
  assert.equal(bookSourcePdfPath(BOOK_ID, { BOOK_SOURCE_DIR: '/r' }), path.join('/r', BOOK_ID, 'source.pdf'));
});

test('stores the uploaded PDF as is and returns the record for Book.sourcePdf; removal is quiet', async () => {
  await withRoot(async (env) => {
    const data = Buffer.from('%PDF-1.7 test bytes');
    const record = await storeBookSourcePdf(BOOK_ID, data, 12, env);
    assert.equal(record.sha256, createHash('sha256').update(data).digest('hex'));
    assert.equal(record.bytes, data.length);
    assert.equal(record.pages, 12);
    assert.ok(record.storedAt instanceof Date);
    assert.deepEqual(await readFile(bookSourcePdfPath(BOOK_ID, env)), data);
    await removeBookSourcePdf(BOOK_ID, env);
    await assert.rejects(stat(bookSourcePdfPath(BOOK_ID, env)), { code: 'ENOENT' });
    await removeBookSourcePdf(BOOK_ID, env);
    await removeBookSourcePdf('../escape', env);
    await assert.rejects(storeBookSourcePdf(BOOK_ID, data, 0, env), /invalid_page_count/);
  });
});

test('a page maps to the source PDF only when its image is still the page.N.jpg the upload made', () => {
  const book = { folderPath: '/uploads/books/x', sourcePdf: { sha256: SHA, pages: 10 } };
  const page = (n, imagePath = `/uploads/books/x/page.${n}.jpg`) => ({ pageNumber: n, imagePath });
  assert.equal(sourcePdfPageFor(book, page(1)), 1);
  assert.equal(sourcePdfPageFor(book, page(10)), 10);
  assert.equal(sourcePdfPageFor(book, page(11)), null, 'beyond the PDF');
  assert.equal(sourcePdfPageFor(book, page(3, '/uploads/books/x/page-3.jpg')), null, 'merged book naming');
  assert.equal(sourcePdfPageFor(book, page(3, '/uploads/books/x/page.4.jpg')), null, 'renumbered page');
  assert.equal(sourcePdfPageFor(book, page(3, '/uploads/books/y/page.3.jpg')), null, 'other folder');
  assert.equal(sourcePdfPageFor({ folderPath: '/uploads/books/x' }, page(1)), null, 'older book without source');
  assert.equal(sourcePdfPageFor({ ...book, sourcePdf: { pages: 10 } }, page(1)), null, 'no hash recorded');
  assert.equal(sourcePdfPageFor(null, page(1)), null);
});
