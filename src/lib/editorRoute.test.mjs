import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isPageEditorPath, libraryLoadingHasHeader } from './editorRoute.js'

test('עורך העמוד מזוהה', () => {
  assert.equal(isPageEditorPath('/library/books/abc/12'), true)
  assert.equal(isPageEditorPath('/library/books/%D7%90/3/'), true)
  assert.equal(isPageEditorPath('/library/books/abc/12?x=1'), true)
  // עמוד הדוגמה — באותה מעטפת של העורך
  assert.equal(isPageEditorPath('/library/books/abc/example'), true)
})

test('עמודים אחרים בספרייה אינם העורך', () => {
  assert.equal(isPageEditorPath('/library'), false)
  assert.equal(isPageEditorPath('/library/books'), false)
  assert.equal(isPageEditorPath('/library/books/abc'), false)
  assert.equal(isPageEditorPath('/library/admin/books/x'), false)
  assert.equal(isPageEditorPath(undefined), false)
})

test('מסך הטעינה של הספרייה מציג כותרת — חוץ מבעורכים במסך מלא ובמסכי ההתחברות', () => {
  for (const path of ['/library', '/library/books', '/library/books/abc', '/library/dashboard', '/library/admin/books', '/library/dicta-edit', '/library/dicta-edit/conflicts', '/library/books/offline-workspace', undefined]) {
    assert.equal(libraryLoadingHasHeader(path), true, path)
  }
  for (const path of ['/library/books/abc/12', '/library/books/abc/example', '/library/auth/register', '/library/dicta-edit/64a0c0ffee']) {
    assert.equal(libraryLoadingHasHeader(path), false, path)
  }
})
