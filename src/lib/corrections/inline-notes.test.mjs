import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteBodyRanges, splitNoteBodies } from './inline-notes.js';

test('גופי הערות: <i> מקונן שייך לגוף, ושאר השורה נשאר כמו שהוא', () => {
  const line = 'א <sup class="footnote-marker">1</sup><i class="footnote">ב <i>ג</i> ד</i> ה';
  assert.deepEqual(splitNoteBodies(line), { text: 'א <sup class="footnote-marker">1</sup> ה', bodies: ['<i class="footnote">ב <i>ג</i> ד</i>'] });
});

test('גופי הערות: הערה בתוך sup היא חלק מהסמן; גוף שלא נסגר → null; שורה בלי הערות → ללא שינוי', () => {
  const inSup = 'א <sup><i class="footnote">1</i></sup> ב';
  assert.deepEqual(noteBodyRanges(inSup), []);
  assert.equal(splitNoteBodies('א <i class="footnote">ב'), null);
  assert.deepEqual(splitNoteBodies('א <i>ב</i>'), { text: 'א <i>ב</i>', bodies: [] });
});
