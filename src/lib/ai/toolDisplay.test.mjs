import test from 'node:test'
import assert from 'node:assert/strict'
import { describeToolCall, APPROVAL_TOOLS } from './toolDisplay.js'

test('describeToolCall: תיאורים בעברית, בלי קידומת הארגון, וכלי לא מוכר — השם עצמו', () => {
  assert.deepEqual(describeToolCall('github_read_file', { repo: 'Otzaria/otzaria', path: 'lib/main.dart' }), { icon: 'description', label: 'קריאת otzaria/lib/main.dart' })
  assert.equal(describeToolCall('github_search_code', { query: 'foo', repo: 'tools' }).label, 'חיפוש קוד: foo ב-tools')
  assert.equal(describeToolCall('github_list_issues', { repo: 'x', type: 'pr' }).label, 'Pull Requests ב-x')
  assert.equal(describeToolCall('web_search', { query: 'q' }).icon, 'public')
  assert.deepEqual(describeToolCall('mystery', {}), { icon: 'construction', label: 'mystery' })
  assert.equal(describeToolCall('github_get_tree', null).label, 'מבנה התיקיות ב-')
})

test('APPROVAL_TOOLS: רק כלי הכתיבה', () => {
  assert.equal(APPROVAL_TOOLS.has('github_commit_changes'), true)
  assert.equal(APPROVAL_TOOLS.has('github_create_pull_request'), true)
  assert.equal(APPROVAL_TOOLS.has('github_read_file'), false)
})
