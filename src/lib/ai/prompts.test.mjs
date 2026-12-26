import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSystemPrompt, cleanTitle, fallbackTitle, titleRequestText, conversationToMarkdown, safeFilename, todayHebrew } from './prompts.js'

test('buildSystemPrompt: יציב — אותו קלט באותו סדר שונה נותן אותה הנחיה; כולל מאגרים, פרטי וארכיון', () => {
  const repos = [{ name: 'b', description: 'שני' }, { name: 'a', private: true }, { name: 'c', archived: true }]
  const p1 = buildSystemPrompt({ repos, today: 'היום' })
  const p2 = buildSystemPrompt({ repos: [...repos].reverse(), today: 'היום' })
  assert.equal(p1, p2)
  assert.match(p1, /- a \(private\)\n- b — שני\n- c \(archived, read-only\)/)
  assert.match(p1, /\[מאת: <name>\]/)
  // פרטיות: שמות משתמשי האתר לא נכנסים לתוכן שנכתב ל-GitHub
  assert.match(p1, /Privacy: never put the names of the website's users \(from the "\[מאת: …\]" lines\)/)
  assert.match(p1, /Today's date: היום\.$/)
})

test('buildSystemPrompt: בלי כלי גיטהאב/רשת — בלי הסעיפים; הוראות מנהל נוספות', () => {
  const p = buildSystemPrompt({ githubTools: false, webTools: false, extraInstructions: 'ענה בקצרה' })
  assert.ok(!p.includes('## GitHub'))
  assert.ok(!p.includes('## Web'))
  assert.match(p, /administrators\nענה בקצרה/)
})

test('cleanTitle + fallbackTitle + titleRequestText', () => {
  assert.equal(cleanTitle('"תיקון באג בחיפוש."\n'), 'תיקון באג בחיפוש')
  assert.equal(cleanTitle('**כותרת**'), 'כותרת')
  assert.equal(cleanTitle('   '), null)
  assert.equal(fallbackTitle(''), 'שיחה חדשה')
  assert.equal(fallbackTitle('א'.repeat(60)).length, 50)
  assert.match(titleRequestText('ש', 'ת'), /User message:\nש/)
})

test('conversationToMarkdown: כותרת, שולחים, קבצים, פעולות; תוצאות כלים ותשובות ריקות מדולגות', () => {
  const md = conversationToMarkdown(
    { title: 'שיחה', createdByName: 'יוסי', createdAt: '2026-12-22T10:00:00Z', forkedFrom: { title: 'מקור' } },
    [
      { kind: 'user', userName: 'יוסי', text: 'שאלה', createdAt: '2026-12-22T10:00:00Z', attachmentNames: ['a.pdf'] },
      { kind: 'assistant', text: '', createdAt: '2026-12-22T10:00:01Z' },
      { kind: 'tool_results', createdAt: '2026-12-22T10:00:02Z' },
      { kind: 'assistant', text: 'תשובה', model: 'claude-opus-5-5', createdAt: '2026-12-22T10:00:03Z', actions: [{ name: 'github_create_pull_request', status: 'done', result: { url: 'https://x' } }] },
    ]
  )
  assert.match(md, /^# שיחה\n\nנפתחה על ידי יוסי/)
  assert.match(md, /הסתעפות מהשיחה: מקור/)
  assert.match(md, /קבצים מצורפים: a\.pdf\n\nשאלה/)
  assert.match(md, /## Claude \(claude-opus-5-5\)/)
  assert.match(md, /> פתיחת Pull Request — בוצע \(https:\/\/x\)/)
  assert.equal((md.match(/## Claude/g) || []).length, 1)
})

test('safeFilename + todayHebrew', () => {
  assert.equal(safeFilename('a/b:c?'), 'a b c')
  assert.equal(safeFilename(''), 'conversation')
  assert.match(todayHebrew(new Date('2026-12-22T10:00:00Z')), /2026/)
})
