import test from 'node:test'
import assert from 'node:assert/strict'
import { isReservedBookSlug } from './reservedSlugs.js'

test('הסלאג של מרכז העבודה המקומי שמור, בלי תלות באותיות ורווחים', () => {
  assert.equal(isReservedBookSlug('offline-workspace'), true)
  assert.equal(isReservedBookSlug(' Offline-Workspace '), true)
  assert.equal(isReservedBookSlug('offline-workspace-1'), false)
  assert.equal(isReservedBookSlug(undefined), false)
})
