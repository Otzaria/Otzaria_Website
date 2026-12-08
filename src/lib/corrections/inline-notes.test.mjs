import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasNoteBodies, splitNoteBodies } from './inline-notes.js';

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

test('זיהוי פתיחת גוף הערה: אותה סמנטיקה כמו הביטוי הרגולרי הקודם', () => {
  const old = /<i\b[^>]*\bclass\s*=\s*"footnote"[^>]*>/i;
  const cases = [
    '<i class="footnote">x</i>', '<I CLASS = "footnote" id=1>x</i>', '<i data-x="1" class="footnote" >x</i>',
    '<i class="footnotes">x</i>', '<i class=footnote>x</i>', '<i>class="footnote"</i>', '<i class="footnote"',
    '<i class="a"><b class="footnote">x</b>', '<ix class="footnote">', '<i-x class="footnote">', '<i\nclass="footnote">',
    '<i class="a"> <i class="footnote">y</i>', 'x<i class="a" <i class="footnote">y</i>',
  ];
  for (const line of cases) assert.equal(hasNoteBodies(line), old.test(line) && line.includes('footnote'), line);
});

test('קלט עוין: תגיות פתיחה בלי > מסתיימות מהר', () => {
  const lines = [
    '<i class="footnote" '.repeat(20_000),
    '<i '.repeat(20_000) + 'class="footnote"',
    '<i class="footnote">'.repeat(2_000) + '<i class="footnote" '.repeat(20_000),
  ];
  const start = Date.now();
  for (const line of lines) {
    hasNoteBodies(line);
    splitNoteBodies(line);
  }
  assert.ok(Date.now() - start < 1000, `לקח ${Date.now() - start}ms`);
});
