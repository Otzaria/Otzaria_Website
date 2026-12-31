import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeRepoName, isRepoAllowed, isSafeRepoPath, isProtectedWritePath, isDefaultBranchRef, isExplicitRef, isSafeBranchName, validateChanges, applyEdits, unifiedDiff } from './githubEdits.js'

test('normalizeRepoName: שם, org/שם, כתובת; ארגון אחר או תווים לא חוקיים → null', () => {
  assert.equal(normalizeRepoName('otzaria'), 'otzaria')
  assert.equal(normalizeRepoName('Otzaria/Otzaria_Website'), 'Otzaria_Website')
  assert.equal(normalizeRepoName('otzaria/otzaria'), 'otzaria')
  assert.equal(normalizeRepoName('https://github.com/Otzaria/tools.git'), 'tools')
  assert.equal(normalizeRepoName('https://github.com/Otzaria/tools/blob/main/x'), 'tools')
  assert.equal(normalizeRepoName('someone/otzaria'), null)
  assert.equal(normalizeRepoName('a/b/c'), null)
  assert.equal(normalizeRepoName('bad name'), null)
  assert.equal(normalizeRepoName(''), null)
})

test('isRepoAllowed: ציבורי תמיד, פרטי רק ברשימת ההיתר (בלי תלות באותיות)', () => {
  assert.equal(isRepoAllowed({ name: 'otzaria', private: false }, []), true)
  assert.equal(isRepoAllowed({ name: 'book-sources', private: true }, []), false)
  assert.equal(isRepoAllowed({ name: 'book-sources', private: true }, ['Book-Sources']), true)
  assert.equal(isRepoAllowed(null, ['x']), false)
})

test('isSafeRepoPath + isSafeBranchName', () => {
  assert.equal(isSafeRepoPath('src/lib/a.js'), true)
  assert.equal(isSafeRepoPath('ספרים/א.txt'), true)
  for (const bad of ['', '/abs', 'a/../b', 'a//b', '.git/config', 'dir/', 'a\\b', 'x\u0000']) assert.equal(isSafeRepoPath(bad), false, bad)
  assert.equal(isSafeBranchName('ai/fix-typo'), true)
  for (const bad of ['', '-x', 'a..b', 'a b', 'x.lock', 'a~1', 'a:b', 'a//b', 'end/']) assert.equal(isSafeBranchName(bad), false, bad)
})

test('validateChanges', () => {
  assert.equal(validateChanges([{ path: 'a.txt', action: 'create', content: 'x' }]), null)
  assert.equal(validateChanges([{ path: 'a.txt', action: 'update', edits: [{ old_text: 'a', new_text: 'b' }] }]), null)
  assert.equal(validateChanges([{ path: 'a.txt', action: 'delete' }]), null)
  assert.match(validateChanges([]), /non-empty/)
  assert.match(validateChanges([{ path: '../x', action: 'create', content: '' }]), /invalid path/)
  assert.match(validateChanges([{ path: 'a', action: 'create', content: '' }, { path: 'a', action: 'delete' }]), /duplicate/)
  assert.match(validateChanges([{ path: 'a', action: 'update', content: 'x', edits: [{ old_text: 'a', new_text: 'b' }] }]), /either/)
  assert.match(validateChanges([{ path: 'a', action: 'update', edits: [{ old_text: '', new_text: 'b' }] }]), /non-empty old_text/)
  assert.match(validateChanges([{ path: 'a', action: 'move' }]), /invalid action/)
})

test('applyEdits: החלפה מדויקת, פעם אחת בדיוק, ברצף; CRLF נשמר', () => {
  assert.deepEqual(applyEdits('a b c', [{ old_text: 'b', new_text: 'B' }, { old_text: 'B c', new_text: 'X' }]), { ok: true, content: 'a X' })
  assert.match(applyEdits('a b', [{ old_text: 'z', new_text: '' }]).error, /not found/)
  assert.match(applyEdits('a a', [{ old_text: 'a', new_text: 'b' }]).error, /more than once/)
  assert.deepEqual(applyEdits('one\r\ntwo\r\n', [{ old_text: 'one\ntwo', new_text: '1\n2' }]), { ok: true, content: '1\r\n2\r\n' })
})

test('unifiedDiff: הוספה והסרה עם הקשר, וקיצור הקשר רחוק', () => {
  const before = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].join('\n') + '\n'
  const after = ['1', '2', '3', '4', 'חמש', '6', '7', '8', '9', '10', '11'].join('\n') + '\n'
  const d = unifiedDiff(before, after, { context: 1 })
  assert.equal(d.added, 2)
  assert.equal(d.removed, 1)
  assert.deepEqual(d.diff.split('\n'), ['…', ' 4', '-5', '+חמש', ' 6', '…', ' 10', '+11'])
  assert.equal(d.truncated, false)
})

test('unifiedDiff: קובץ בלי ירידת שורה בסוף — הערה בסגנון git, ושינוי של ירידת השורה בלבד נראה', () => {
  const note = '\\ No newline at end of file'
  assert.deepEqual(unifiedDiff('', 'a\nb'), { diff: `+a\n+b\n${note}`, added: 2, removed: 0, truncated: false })
  // הוספת ירידת שורה בלבד: השורה האחרונה "משתנה", כמו ב-git
  assert.deepEqual(unifiedDiff('a\nb', 'a\nb\n'), { diff: ` a\n-b\n${note}\n+b`, added: 1, removed: 1, truncated: false })
  assert.deepEqual(unifiedDiff('a\nb\n', 'a\nb'), { diff: ` a\n-b\n+b\n${note}`, added: 1, removed: 1, truncated: false })
  // שינוי באמצע קובץ בלי ירידת שורה — השורה האחרונה (בלי שינוי) מוצגת כהקשר עם ההערה
  assert.equal(unifiedDiff('a\nb\nc', 'a\nB\nc').diff, ` a\n-b\n+B\n c\n${note}`)
  // הסימון הפנימי לא דולף לפלט
  assert.ok(!unifiedDiff('x', 'y').diff.includes('\u0000'))
})

test('unifiedDiff: קובץ חדש, קובץ שנמחק, וחיתוך', () => {
  // ה-"\n" שבסוף הקובץ אינו שורה ריקה נוספת
  assert.deepEqual(unifiedDiff('', 'a\nb\n'), { diff: '+a\n+b', added: 2, removed: 0, truncated: false })
  assert.deepEqual(unifiedDiff('a\nb\n', ''), { diff: '-a\n-b', added: 0, removed: 2, truncated: false })
  assert.deepEqual(unifiedDiff('a\n\n', ''), { diff: '-a\n-', added: 0, removed: 2, truncated: false })
  assert.equal(unifiedDiff('a\nb\n', 'a\nB\n').diff, ' a\n-b\n+B')
  const big = unifiedDiff('', Array.from({ length: 50 }, (_, i) => String(i)).join('\n') + '\n', { maxLines: 10 })
  assert.equal(big.truncated, true)
  assert.equal(big.diff.split('\n').length, 10)
})

test('isProtectedWritePath + validateChanges: חסימת .github ו-CODEOWNERS (בלי תלות באותיות, אחרי נרמול)', () => {
  for (const bad of ['.github/workflows/ci.yml', '.GitHub/Workflows/x.yml', '.github/dependabot.yml', '.github/CODEOWNERS', 'CODEOWNERS', 'codeowners', 'docs/CodeOwners', './CODEOWNERS', '.github', 'a/./b/CODEOWNERS']) {
    assert.equal(isProtectedWritePath(bad), true, bad)
  }
  for (const ok of ['src/lib/a.js', 'docs/github/ci.yml', 'CODEOWNERS.md', 'src/.githubx/a']) assert.equal(isProtectedWritePath(ok), false, ok)
  const err = validateChanges([{ path: '.github/workflows/ci.yml', action: 'create', content: 'x' }])
  assert.match(err, /מוגן מפני כתיבה/)
  assert.match(validateChanges([{ path: 'docs/CODEOWNERS', action: 'update', content: 'x' }]), /מוגן מפני כתיבה/)
  assert.equal(validateChanges([{ path: 'src/a.js', action: 'create', content: 'x' }]), null)
  // קריאה לא נחסמת
  assert.equal(isSafeRepoPath('.github/workflows/ci.yml'), true)
})

test('isDefaultBranchRef / isExplicitRef: ענף ברירת המחדל בלי תלות באותיות וב-refs/heads', () => {
  for (const b of ['main', 'MAIN', 'Main', ' main ', 'refs/heads/main', 'REFS/HEADS/Main', 'ｍａｉｎ']) assert.equal(isDefaultBranchRef(b, 'main'), true, b)
  for (const b of ['ai/main', 'main2', 'mainline', 'feature', '', null, undefined]) assert.equal(isDefaultBranchRef(b, 'main'), false, String(b))
  assert.equal(isDefaultBranchRef('main', ''), false)
  assert.equal(isDefaultBranchRef('master', 'master'), true)
  assert.equal(isExplicitRef('refs/heads/x'), true)
  assert.equal(isExplicitRef('REFS/tags/x'), true)
  assert.equal(isExplicitRef('ai/refs/x'), false)
  assert.equal(isExplicitRef('ai/x'), false)
})
