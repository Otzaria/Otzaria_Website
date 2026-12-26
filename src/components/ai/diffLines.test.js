import { describe, expect, test } from 'vitest'
import { unifiedDiff } from '@/lib/ai/githubEdits'
import { diffStats, parseUnifiedDiff } from './diffLines'

const types = (lines) => lines.map((l) => l.type)

describe('parseUnifiedDiff', () => {
  test('קלט ריק / לא מחרוזת — רשימה ריקה', () => {
    expect(parseUnifiedDiff('')).toEqual([])
    expect(parseUnifiedDiff(undefined)).toEqual([])
    expect(parseUnifiedDiff(null)).toEqual([])
    expect(parseUnifiedDiff(42)).toEqual([])
  })

  test('diff של git: כותרות → meta, @@ קובע מספרים, הסימן מוסר מהטקסט', () => {
    const diff = [
      'diff --git a/x.js b/x.js',
      'index 123..456 100644',
      '--- a/x.js',
      '+++ b/x.js',
      '@@ -10,3 +10,4 @@ function f() {',
      ' a',
      '-b',
      '+B',
      '+C',
      ' d',
    ].join('\n')
    const lines = parseUnifiedDiff(diff)
    expect(types(lines)).toEqual(['meta', 'meta', 'meta', 'meta', 'hunk', 'context', 'del', 'add', 'add', 'context'])
    expect(lines[4]).toEqual({ type: 'hunk', text: '@@ -10,3 +10,4 @@ function f() {', oldNo: null, newNo: null })
    expect(lines[5]).toEqual({ type: 'context', text: 'a', oldNo: 10, newNo: 10 })
    expect(lines[6]).toEqual({ type: 'del', text: 'b', oldNo: 11, newNo: null })
    expect(lines[7]).toEqual({ type: 'add', text: 'B', oldNo: null, newNo: 11 })
    expect(lines[8]).toEqual({ type: 'add', text: 'C', oldNo: null, newNo: 12 })
    expect(lines[9]).toEqual({ type: 'context', text: 'd', oldNo: 12, newNo: 13 })
  })

  test('כמה חלקים — כל @@ מאפס את המונים', () => {
    const diff = '@@ -1,2 +1,2 @@\n-a\n+A\n b\n@@ -50 +50,2 @@\n x\n+y\n'
    const lines = parseUnifiedDiff(diff)
    expect(types(lines)).toEqual(['hunk', 'del', 'add', 'context', 'hunk', 'context', 'add'])
    expect(lines[3]).toMatchObject({ oldNo: 2, newNo: 2 })
    expect(lines[5]).toMatchObject({ text: 'x', oldNo: 50, newNo: 50 })
    expect(lines[6]).toMatchObject({ text: 'y', oldNo: null, newNo: 51 })
  })

  test('כמה קבצים בלי diff --git: --- / +++ אחרי חלק שהסתיים הם כותרת', () => {
    const diff = '--- a\n+++ a\n@@ -1 +1 @@\n-x\n+y\n--- b\n+++ b\n@@ -3 +3 @@\n-p\n+q'
    const lines = parseUnifiedDiff(diff)
    expect(types(lines)).toEqual(['meta', 'meta', 'hunk', 'del', 'add', 'meta', 'meta', 'hunk', 'del', 'add'])
    expect(lines[8]).toMatchObject({ text: 'p', oldNo: 3 })
  })

  test('בתוך חלק, שורה שנראית ככותרת היא תוכן ("--- הערה" = הסרת "-- הערה")', () => {
    const diff = '@@ -1,2 +1,2 @@\n--- comment\n+++ plus\n x'
    const lines = parseUnifiedDiff(diff)
    expect(types(lines)).toEqual(['hunk', 'del', 'add', 'context'])
    expect(lines[1].text).toBe('-- comment')
    expect(lines[2].text).toBe('++ plus')
  })

  test('"\\ No newline at end of file" → note, ולא צורך שורה מהספירה', () => {
    const diff = '@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file'
    const lines = parseUnifiedDiff(diff)
    expect(types(lines)).toEqual(['hunk', 'del', 'note', 'add', 'note'])
    expect(lines[2]).toEqual({ type: 'note', text: '\\ No newline at end of file', oldNo: null, newNo: null })
    expect(lines[3]).toMatchObject({ text: 'b', newNo: 1 })
  })

  test('CRLF — ה-\\r מוסר', () => {
    const lines = parseUnifiedDiff('@@ -1,2 +1,2 @@\r\n a\r\n-b\r\n+c\r\n')
    expect(lines.map((l) => l.text)).toEqual(['@@ -1,2 +1,2 @@', 'a', 'b', 'c'])
    expect(lines[3]).toMatchObject({ newNo: 2 })
  })

  test('שורת הקשר ריקה בלי רווח בתוך חלק — הקשר ריק', () => {
    const lines = parseUnifiedDiff('@@ -1,3 +1,3 @@\n a\n\n-b\n+c')
    expect(types(lines)).toEqual(['hunk', 'context', 'context', 'del', 'add'])
    expect(lines[2]).toEqual({ type: 'context', text: '', oldNo: 2, newNo: 2 })
  })

  test('הפורמט של githubEdits: בלי כותרות — מספור מ-1, ואחרי "…" המספור לא ידוע', () => {
    const lines = parseUnifiedDiff(' a\n-b\n+B\n c\n…\n x\n+y')
    expect(types(lines)).toEqual(['context', 'del', 'add', 'context', 'hunk', 'context', 'add'])
    expect(lines[0]).toMatchObject({ oldNo: 1, newNo: 1 })
    expect(lines[1]).toMatchObject({ oldNo: 2, newNo: null })
    expect(lines[2]).toMatchObject({ oldNo: null, newNo: 2 })
    expect(lines[3]).toMatchObject({ oldNo: 3, newNo: 3 })
    expect(lines[4]).toEqual({ type: 'hunk', text: '…', oldNo: null, newNo: null })
    expect(lines[5]).toMatchObject({ oldNo: null, newNo: null })
  })

  test('פלט אמיתי של unifiedDiff (githubEdits) — תואם בספירה ובמספור', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n')
    const after = before.replace('line 10', 'line ten').replace('line 2\n', 'line 2\nnew\n')
    const { diff, added, removed } = unifiedDiff(before, after)
    const lines = parseUnifiedDiff(diff)
    expect(diffStats(lines)).toEqual({ added, removed })
    // השינוי הראשון קרוב לתחילה — אין "…" בהתחלה, ושורה 2 ממוספרת נכון
    expect(lines[0]).toMatchObject({ type: 'context', text: 'line 1', oldNo: 1, newNo: 1 })
    expect(lines.find((l) => l.type === 'add' && l.text === 'new')).toMatchObject({ newNo: 3 })
  })

  test('פלט של unifiedDiff לקובץ חדש — כל השורות נוספו, ממוספרות מ-1', () => {
    const { diff } = unifiedDiff('', 'a\nb\n')
    const lines = parseUnifiedDiff(diff)
    expect(lines).toEqual([
      { type: 'add', text: 'a', oldNo: null, newNo: 1 },
      { type: 'add', text: 'b', oldNo: null, newNo: 2 },
    ])
  })

  test('פלט של unifiedDiff לקובץ בלי ירידת שורה בסוף — ההערה מוצגת כהערה, לא כשורת תוכן', () => {
    const lines = parseUnifiedDiff(unifiedDiff('', 'a\nb').diff)
    expect(lines).toEqual([
      { type: 'add', text: 'a', oldNo: null, newNo: 1 },
      { type: 'add', text: 'b', oldNo: null, newNo: 2 },
      { type: 'note', text: '\\ No newline at end of file', oldNo: null, newNo: null },
    ])
  })

  test('קלט שבור לא זורק', () => {
    const inputs = [
      '@@ garbage @@\n+a\n-b',
      '@@ -1,5 +1,5 @@\n a\nnot a diff line\n+b',
      '@@ -x,y +z @@',
      '+++\n---\n\\',
      'random text\nmore',
      '\n\n\n',
      '@@ -1,1 +1,1 @@',
      '---',
    ]
    for (const input of inputs) expect(() => parseUnifiedDiff(input)).not.toThrow()
    // @@ לא תקין — שורה מסוג hunk, והתוכן אחריו בלי מספרים
    const bad = parseUnifiedDiff('@@ garbage @@\n+a\n-b')
    expect(bad[0].type).toBe('hunk')
    expect(bad[1]).toMatchObject({ type: 'add', newNo: null })
    // חלק שנגמר מוקדם — השורה הלא מוכרת היא meta והפענוח ממשיך
    expect(types(parseUnifiedDiff('@@ -1,5 +1,5 @@\n a\nnot a diff line\n+b'))).toEqual(['hunk', 'context', 'meta', 'add'])
    expect(types(parseUnifiedDiff('random text'))).toEqual(['meta'])
  })
})

describe('diffStats', () => {
  test('סופר נוספו / הוסרו בלבד', () => {
    expect(diffStats(parseUnifiedDiff('@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d'))).toEqual({ added: 2, removed: 1 })
    expect(diffStats([])).toEqual({ added: 0, removed: 0 })
    expect(diffStats(undefined)).toEqual({ added: 0, removed: 0 })
  })
})
