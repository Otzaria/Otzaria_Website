import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitNoteBodies } from './inline-notes.js';

test('גופי הערות: <i> מקונן שייך לגוף, ושאר השורה נשאר כמו שהוא', () => {
  const line = 'א <sup class="footnote-marker">1</sup><i class="footnote">ב <i>ג</i> ד</i> ה';
  assert.deepEqual(splitNoteBodies(line), { text: 'א <sup class="footnote-marker">1</sup> ה', markers: ['<sup class="footnote-marker">1</sup>'], bodies: ['<i class="footnote">ב <i>ג</i> ד</i>'] });
});

test('גופי הערות: הערה בתוך sup היא חלק מהסמן; גוף שלא נסגר → null; שורה בלי הערות → ללא שינוי', () => {
  const inSup = 'א <sup><i class="footnote">1</i></sup> ב';
  assert.deepEqual(splitNoteBodies(inSup), { text: inSup, bodies: [], markers: [] });
  assert.equal(splitNoteBodies('א <i class="footnote">ב'), null);
  assert.deepEqual(splitNoteBodies('א <i>ב</i>'), { text: 'א <i>ב</i>', bodies: [], markers: [] });
});

test('בדיקת הסמנים כמו במסד כוללת רווחי HTML ואת הבדיקה המקדימה לרישיות', () => {
  const marker = '<sup style="color: red">א</sup>';
  const note = '<i class="footnote">הערה</i>';
  const line = marker + '&nbsp;&#xA0;' + note;
  assert.deepEqual(splitNoteBodies(line), { text: marker + '&nbsp;&#xA0;', bodies: [note], markers: [marker] });
  assert.equal(splitNoteBodies('<sup class="FOOTNOTE-MARKER">א</sup>' + note), null);
});
