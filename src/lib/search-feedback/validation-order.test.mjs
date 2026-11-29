import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateEventsBatch } from './validation.js';
import { batch } from './testing/fixtures.js';

const NOW = new Date('2026-10-02T10:00:00.000Z');

test('סדר החיפוש: אירוע v1 ישן נשאר ללא order וללא שינוי בפרמטרים', () => {
  const golden = JSON.parse(readFileSync(new URL('./testing/client-golden.json', import.meta.url), 'utf8'));
  const raw = JSON.parse(golden.events.body);
  const result = validateEventsBatch(raw, new Date(golden.now));
  assert.equal(result.ok, true);
  assert.equal(result.value.rejected, 0);
  assert.equal(result.value.events.length, raw.events.length);
  const params = result.value.events.find((event) => event.type === 'search').payload.params;
  assert.equal(Object.hasOwn(params, 'order'), false);
  assert.deepEqual(params, raw.events.find((event) => event.type === 'search').params);
});

for (const order of ['relevance', 'catalogue', 'generation']) {
  test(`סדר החיפוש: ${order} נשמר במטען בלי לשנות דירוגי תוצאות`, () => {
    const raw = batch(NOW);
    const baseline = validateEventsBatch(raw, NOW);
    raw.events[0].params.order = order;
    raw.events[0].params.unrecognized = 'discard';
    const result = validateEventsBatch(raw, NOW);
    assert.equal(result.ok, true);
    assert.equal(result.value.rejected, 0);
    assert.equal(result.value.events[0].payload.params.order, order);
    const expected = structuredClone(baseline.value);
    expected.events[0].payload.params.order = order;
    assert.deepEqual(result.value, expected);
    assert.deepEqual(result.value.events[1].payload.results.map((row) => row.rank), [1, 2]);
  });
}

test('סדר החיפוש: ערך לא חוקי דוחה רק את אירוע החיפוש ומדווח את השדה', () => {
  for (const order of [null, '', 'catalog', 'Generation', 'generation ', 'unknown', 0, false, {}, []]) {
    const raw = batch(NOW);
    const baseline = validateEventsBatch(raw, NOW);
    raw.events[0].params.order = order;
    const result = validateEventsBatch(raw, NOW);
    assert.equal(result.ok, true, JSON.stringify(order));
    assert.equal(result.value.rejected, 1, JSON.stringify(order));
    assert.deepEqual(result.value.rejectedSamples, [{ index: 0, field: 'events[0].params.order' }]);
    assert.deepEqual(result.value.events, baseline.value.events.slice(1));
  }
});
