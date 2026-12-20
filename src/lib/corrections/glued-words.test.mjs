import test from 'node:test';
import assert from 'node:assert/strict';
import { gluedWords } from './glued-words.js';

const at = (w) => `והנה כתב בספרו ${w} שהדבר מבואר היטב`;
const glue = (a, b) => gluedWords(at(a), at(b));

test('הדבקה שנוצרה מרווח שאבד ליד התיקון (המקרים שנמצאו בדיווחים)', () => {
  assert.deepEqual(glue('ובש"כ שם', 'ובש"ךשם'), [{ from: 'ובש"כ שם', to: 'ובש"ךשם' }]);
  assert.deepEqual(glue('ובש"ך שם', 'ובש"ךשם'), [{ from: 'ובש"ך שם', to: 'ובש"ךשם' }]);
  assert.deepEqual(glue('בזה הלשון', 'בזההלשון'), [{ from: 'בזה הלשון', to: 'בזההלשון' }]);
  assert.equal(glue('י\' וז"ל', 'ט\'וז"ל').length, 1);
  assert.equal(glue('כרץ קק"ל•', 'כדיןקק"ל•').length, 1);
  assert.equal(glue('אמר ליה', 'אמרלה').length, 1, 'התיקון במילה השנייה');
});

test('תגיות אינן מסתירות הדבקה', () => {
  assert.equal(gluedWords('<b>בזה</b> הלשון כתב', '<b>בזה</b>הלשון כתב').length, 1);
});

test('בלי אזהרה: תיקון רגיל, פיצול, מחיקה, החלפה, וחיבור של אות שהתנתקה', () => {
  for (const [a, b] of [
    ['ובש"כ שם', 'ובש"ך שם'], ['כיטל', 'כי טל'], ['אמר אמר רבי', 'אמר רבי'], ['אמר רבי יוסי', 'אמר יוסי'],
    ['של בית', 'הבית'], ['ס קית', 'סדקית'], ['מ מנו', 'ממנו'], ['שכ"ז,הכריחו', 'שכ"ז הכריחו'],
  ]) assert.deepEqual(glue(a, b), [], `${a} → ${b}`);
  assert.deepEqual(gluedWords('אותה שורה', 'אותה שורה'), []);
  assert.deepEqual(gluedWords('שורה', null), []);
  assert.deepEqual(gluedWords(undefined, 'שורה'), []);
});
