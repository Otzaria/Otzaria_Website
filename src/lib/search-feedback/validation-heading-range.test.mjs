import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateEventsBatch } from './validation.js';
import { batch } from './testing/fixtures.js';

const NOW = new Date('2026-10-02T10:00:00.000Z');

test('טווח כותרות: דוגמת לקוח v1 ישנה נשארת ללא שדה חדש וללא שינוי בפרמטרים', () => {
  const golden = JSON.parse(readFileSync(new URL('./testing/client-golden.json', import.meta.url), 'utf8'));
  const raw = JSON.parse(golden.events.body);
  const result = validateEventsBatch(raw, new Date(golden.now));
  assert.equal(result.ok, true);
  assert.equal(result.value.rejected, 0);
  assert.equal(result.value.events.length, raw.events.length);
  const params = result.value.events.find((event) => event.type === 'search').payload.params;
  assert.equal(Object.hasOwn(params.scope, 'headingRangeFiltered'), false);
  assert.deepEqual(params, raw.events.find((event) => event.type === 'search').params);
});

for (const headingRangeFiltered of [true, false]) {
  test(`טווח כותרות: ${headingRangeFiltered} נשמר בלי לשנות היקף, סדר או דירוגי תוצאות`, () => {
    const raw = batch(NOW);
    raw.events[0].params.order = 'generation';
    const baseline = validateEventsBatch(raw, NOW);
    raw.events[0].params.scope.headingRangeFiltered = headingRangeFiltered;
    // Only the boolean belongs to this contract; no book or heading details
    // become telemetry fields, even when an unknown client sends them.
    raw.events[0].params.scope.bookIds = [17];
    raw.events[0].params.scope.headingRange = { title: 'פרק א', start: 1, end: 30 };
    const result = validateEventsBatch(raw, NOW);
    assert.equal(result.ok, true);
    assert.equal(result.value.rejected, 0);
    const expected = structuredClone(baseline.value);
    expected.events[0].payload.params.scope.headingRangeFiltered = headingRangeFiltered;
    assert.deepEqual(result.value, expected);
    assert.deepEqual(result.value.events[1].payload.results.map((row) => row.rank), [1, 2]);
  });
}

test('טווח כותרות: טיפוס שגוי דוחה רק את אירוע החיפוש ומדווח את השדה המדויק', () => {
  for (const headingRangeFiltered of [null, 0, 1, '', 'true', 'false', {}, []]) {
    const raw = batch(NOW);
    const baseline = validateEventsBatch(raw, NOW);
    raw.events[0].params.scope.headingRangeFiltered = headingRangeFiltered;
    const result = validateEventsBatch(raw, NOW);
    assert.equal(result.ok, true, JSON.stringify(headingRangeFiltered));
    assert.equal(result.value.rejected, 1, JSON.stringify(headingRangeFiltered));
    assert.deepEqual(result.value.rejectedSamples, [{ index: 0, field: 'events[0].params.scope.headingRangeFiltered' }]);
    assert.deepEqual(result.value.events, baseline.value.events.slice(1));
  }
});
