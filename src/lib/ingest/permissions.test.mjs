import test from 'node:test'
import assert from 'node:assert/strict'
import { APP_MANIFEST, validateAppPermissions, effectiveRepoAccess, filterForViewer } from './permissions.js'

test('app manifest: read-only on repositories, projects write only at org level, and it validates against itself', () => {
  assert.deepEqual(validateAppPermissions(APP_MANIFEST), { ok: true, problems: [] })
  assert.ok(Object.values(APP_MANIFEST.repository).every((l) => l === 'read'))
  assert.deepEqual(Object.keys(APP_MANIFEST.organization), ['projects'])
})

test('widening the app permission is detected: issue write, contents, administration, higher level on an allowed one', () => {
  const r = validateAppPermissions({ repository: { metadata: 'read', issues: 'write', contents: 'read', administration: 'write' }, organization: { projects: 'admin', members: 'read' } })
  assert.equal(r.ok, false)
  assert.deepEqual(r.problems.map((p) => `${p.code}:${p.perm}`).sort(), ['extra_permission:administration', 'extra_permission:contents', 'extra_permission:members', 'permission_too_high:issues', 'permission_too_high:projects'])
})

test('effective access is the intersection: the app seeing a private repo never grants it to a user who cannot see it', () => {
  const app = ['R_pub', 'R_priv1', 'R_priv2']
  const user = ['R_pub', 'R_other']
  assert.deepEqual([...effectiveRepoAccess(user, app)], ['R_pub'])
  const rows = [{ repoNodeId: 'R_pub', key: 'a#1' }, { repoNodeId: 'R_priv1', key: 'b#2' }]
  assert.deepEqual(filterForViewer(rows, effectiveRepoAccess(user, app)).map((r) => r.key), ['a#1'])
  assert.deepEqual(filterForViewer(rows, []).length, 0)
})
