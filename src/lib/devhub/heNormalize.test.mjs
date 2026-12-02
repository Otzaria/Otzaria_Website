/**
 * נרמול החיפוש העברי באזור המפתחים (heNormalize.js). הבדיקות מועברות מסקר הארגון, ובנוספות —
 * שאילתה ריקה ומיון. הרצה: npm run test:node
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { norm, matches, compareHe } from './heNormalize.js'

test('ניקוד, אותיות סופיות, גרשיים ומקף מנורמלים', () => {
  assert.equal(norm('שָׁלוֹם'), 'שלומ')
  assert.equal(norm('ר"ת'), 'רת')
  assert.equal(norm('ר״ת'), 'רת')
  assert.equal(norm('בית־יוסף'), 'בית יוספ')
  assert.equal(norm('  Pull-Request '), 'pull request')
})

test('ראשי תיבות בשני הכיוונים', () => {
  assert.ok(matches('מנגנון ראשי תיבות בחיפוש', 'ר"ת'))
  assert.ok(matches('חיפוש ר"ת', 'ראשי תיבות'))
  assert.ok(matches('שו"ת אגרות משה', 'שאלות ותשובות'))
})

test('כמה מילים, תחילית, עברית ואנגלית מעורבות, בלי תלות בסדר', () => {
  assert.ok(matches('otzaria_search_engine מנוע החיפוש Rust', 'חיפוש rust'))
  assert.ok(matches('כלי הקישורים (לינקר) OtzariaLinker', 'לינקר'))
  assert.ok(!matches('מנוע החיפוש', 'אתר'))
  assert.ok(matches('ספריית אוצריא', 'ספרי'), 'התאמת תחילית')
  assert.ok(!matches('אוצריא', 'צריא'), 'לא באמצע מילה (פחות רעש)')
})

test('רגרסיה: אותיות השימוש (ה/ו/ב/ל/מ/ש/כ) לא מונעות התאמה', () => {
  assert.ok(matches('מנוע החיפוש', 'חיפוש'))
  assert.ok(matches('והחיפוש המתקדם', 'חיפוש מתקדם'))
  assert.ok(matches('שבספר', 'ספר'))
  assert.ok(!matches('מנוע החיפוש', 'אתר'))
})

test('רגרסיה: כתיב מלא וחסר (ספריה ~ ספרייה, מצוה ~ מצווה)', () => {
  assert.ok(matches('ספרייה', 'ספריה'))
  assert.ok(matches('ספריה', 'ספרייה'))
  assert.ok(matches('הלכות מצווה', 'מצוה'))
  assert.ok(matches('ספריית אוצריא', 'ספרית'))
  assert.equal(norm('ספרייה'), norm('ספריה'))
  assert.ok(!matches('ספר', 'ספרייה'), 'עדיין צריך את כל מילת השאילתה')
})

test('פשרה ידועה: הסרת אות שימוש עלולה להתאים יותר מדי כשאות שורש נראית כאות שימוש', () => {
  assert.equal(matches('מנוע', 'נוע'), true)
  // אבל צורה מקוצרת חייבת להשאיר לפחות שתי אותיות
  assert.equal(matches('בו', 'ו'), false)
})

test('שאילתה ריקה (או רווחים/פיסוק בלבד) מתאימה לכל טקסט', () => {
  assert.ok(matches('כל דבר', ''))
  assert.ok(matches('כל דבר', '   '))
  assert.ok(matches('', '"-'))
  assert.ok(matches(null, undefined))
})

test('compareHe: מיון עברי בלי תלות בניקוד ובגרשיים, ומספרים לפי ערכם', () => {
  const list = ['תוסף', 'אתר', 'ספרייה', 'בּית']
  assert.deepEqual([...list].sort(compareHe), ['אתר', 'בּית', 'ספרייה', 'תוסף'])
  assert.ok(compareHe('repo2', 'repo10') < 0)
  assert.equal(compareHe('שו"ת', 'שות'), 0)
})
