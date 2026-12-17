// @vitest-environment node
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startMongo } from '@/lib/corrections/testing/mongo';
import Book from '@/models/Book';
import { bookSourcePdfPath } from './bookSourcePdf';
import { keepBookSourcePdf } from './bookSourcePdfStore';

let db, root;
const pdf = Buffer.from('%PDF-1.7 source bytes');
beforeAll(async () => {
  vi.stubEnv('REQUIRE_MONGODB_TESTS', '1');
  db = await startMongo();
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'otz-book-source-store-'));
  vi.stubEnv('BOOK_SOURCE_DIR', root);
}, 120000);
beforeEach(async () => { vi.restoreAllMocks(); await db.reset(); });
afterAll(async () => {
  vi.restoreAllMocks();
  await db?.stop();
  if (root) await fs.rm(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

it('persists the private PDF and its metadata for a live uploaded book', async () => {
  const book = await Book.create({ name: 'source', slug: 'source' });
  expect(await keepBookSourcePdf(book._id, pdf, 3)).toBe(true);
  expect(await fs.readFile(bookSourcePdfPath(book._id))).toEqual(pdf);
  const saved = await Book.findById(book._id).lean();
  expect(saved.sourcePdf).toMatchObject({ bytes: pdf.length, pages: 3 });
  expect(saved.sourcePdf.sha256).toMatch(/^[a-f0-9]{64}$/);
});

it('removes the just-written source when the book is deleted before metadata registration', async () => {
  const book = await Book.create({ name: 'deleted', slug: 'deleted' });
  const updateOne = Book.updateOne;
  vi.spyOn(Book, 'updateOne').mockImplementationOnce(async (...args) => {
    // The upload already wrote the source; a concurrent book deletion wins before registration.
    expect(await fs.readFile(bookSourcePdfPath(book._id))).toEqual(pdf);
    await Book.deleteOne({ _id: book._id });
    return updateOne.apply(Book, args);
  });
  expect(await keepBookSourcePdf(book._id, pdf, 3)).toBe(false);
  expect(await Book.findById(book._id)).toBeNull();
  await expect(fs.stat(bookSourcePdfPath(book._id))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('cleans up the source after a metadata write failure without rejecting the upload', async () => {
  const book = await Book.create({ name: 'failed', slug: 'failed' });
  vi.spyOn(Book, 'updateOne').mockRejectedValueOnce(new Error('database unavailable'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(await keepBookSourcePdf(book._id, pdf, 3)).toBe(false);
  expect((await Book.findById(book._id).lean()).sourcePdf).toBeUndefined();
  await expect(fs.stat(bookSourcePdfPath(book._id))).rejects.toMatchObject({ code: 'ENOENT' });
});
