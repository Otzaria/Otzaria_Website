import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validatePluginReportImages } from './images.js';
import { ANIMATED_GIF } from '../app-reports/testing/gif-fixtures.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(16)]);
const item = (buffer, fileName) => ({ fileName, data: buffer.toString('base64') });

test('בלי attachments או בלי images — רשימה ריקה', () => {
  for (const input of [undefined, null, {}, { images: null }]) {
    assert.deepEqual(validatePluginReportImages(input), { ok: true, images: [] });
  }
});

test('PNG, JPEG ו-GIF: סוג לפי הבתים, שם נקי, ו-sha256 יציב', () => {
  const result = validatePluginReportImages({ images: [item(PNG, '../x/"a".png'), item(JPEG), item(ANIMATED_GIF, 'g.gif')] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.images.map((i) => i.mimeType), ['image/png', 'image/jpeg', 'image/gif']);
  assert.deepEqual(result.images.map((i) => i.fileName), ['a.png', 'image-2.jpg', 'g.gif']);
  assert.match(result.images[0].sha256, /^[a-f0-9]{64}$/);
  assert.equal(validatePluginReportImages({ images: [item(PNG)] }).images[0].sha256, result.images[0].sha256);
});

test('שגיאות מבנה וסוג → 422 עם שם השדה', () => {
  for (const [input, field] of [
    ['x', 'attachments'],
    [[], 'attachments'],
    [{ images: {} }, 'attachments.images'],
    [{ images: Array(6).fill(item(PNG)) }, 'attachments.images'],
    [{ images: [item(Buffer.from('plain text'))] }, 'attachments.images[0]'],
    [{ images: [item(PNG), { data: 5 }] }, 'attachments.images[1]'],
    [{ images: [{ data: 'a$b' }] }, 'attachments.images[0]'],
  ]) {
    const result = validatePluginReportImages(input);
    assert.equal(result.ok, false, JSON.stringify(input).slice(0, 40));
    assert.equal(result.status, 422);
    assert.equal(result.field, field);
  }
});

test('GIF קטום (GIF8 בלבד) נדחה', () => {
  assert.equal(validatePluginReportImages({ images: [item(Buffer.from('GIF8xx'))] }).status, 422);
});

test('תמונה מעל 10MiB וסך מעל 20MiB → 413', () => {
  const MiB = 1024 * 1024;
  const big = (size, tag) => item(Buffer.concat([PNG, Buffer.alloc(size - PNG.length, tag)]));
  assert.equal(validatePluginReportImages({ images: [big(10 * MiB + 1, 1)] }).status, 413);
  assert.equal(validatePluginReportImages({ images: [big(10 * MiB, 1)] }).ok, true);
  const total = validatePluginReportImages({ images: [big(7 * MiB, 1), big(7 * MiB, 2), big(7 * MiB, 3)] });
  assert.equal(total.status, 413);
  assert.equal(total.field, 'attachments.images');
});
