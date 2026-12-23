import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addImageFiles } from './imageSelection.js';

const MB = 1024 * 1024;
const f = (name, size = 1000, type = 'image/png') => ({ name, size, type });

test('מקבל PNG/JPEG/GIF לפי הסדר', () => {
  const { files, errors } = addImageFiles([], [f('a.png'), f('b.jpg', 1, 'image/jpeg'), f('c.gif', 1, 'image/gif')]);
  assert.deepEqual(files.map((x) => x.name), ['a.png', 'b.jpg', 'c.gif']);
  assert.deepEqual(errors, []);
});

test('דוחה סוג לא נתמך עם הודעה בעברית ומשאיר את השאר', () => {
  const { files, errors } = addImageFiles([], [f('a.webp', 1, 'image/webp'), f('b.png')]);
  assert.deepEqual(files.map((x) => x.name), ['b.png']);
  assert.match(errors[0], /a\.webp.*PNG, JPEG או GIF/);
});

test('דוחה תמונה מעל 10MB; בדיוק 10MB מתקבלת', () => {
  assert.equal(addImageFiles([], [f('big.png', 10 * MB + 1)]).files.length, 0);
  assert.equal(addImageFiles([], [f('ok.png', 10 * MB)]).files.length, 1);
});

test('מגבלת 5 תמונות: העודפות נדחות בהודעה אחת', () => {
  const current = [1, 2, 3, 4].map((i) => f(`${i}.png`));
  const { files, errors } = addImageFiles(current, [f('5.png'), f('6.png'), f('7.png')]);
  assert.equal(files.length, 5);
  assert.deepEqual(errors, ['ניתן לצרף עד 5 תמונות']);
});

test('מגבלת 20MB בסך הכול', () => {
  const current = [f('a.png', 10 * MB), f('b.png', 9 * MB)];
  const { files, errors } = addImageFiles(current, [f('c.png', 2 * MB), f('d.png', 1 * MB)]);
  assert.deepEqual(files.map((x) => x.name), ['a.png', 'b.png', 'd.png']);
  assert.match(errors[0], /c\.png.*20MB/);
});

test('לא משנה את המערך שהועבר', () => {
  const current = [f('a.png')];
  addImageFiles(current, [f('b.png')]);
  assert.equal(current.length, 1);
});
