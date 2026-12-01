import { test } from 'node:test';
import { strict as assert } from 'node:assert';

import { levelLabel, periodFor, ratedCount, sheetState, trend } from './evaluations';

test('levels have names, never numbers', () => {
  assert.deepEqual([1, 2, 3, 4].map(levelLabel), ['Început', 'În lucru', 'Sigur', 'Model']);
  assert.equal(levelLabel(null), 'Fără nivel');
});

test('the trend against the last sheet', () => {
  assert.equal(trend(3, 2), 'up');
  assert.equal(trend(2, 3), 'down');
  assert.equal(trend(2, 2), 'same');
  assert.equal(trend(2, null), null);
});

test('a sheet is empty, a draft or published', () => {
  assert.equal(sheetState(null, [1, 2]), 'empty');
  assert.equal(sheetState({ status: 'draft', scores: {} }, [1, 2]), 'empty');
  assert.equal(sheetState({ status: 'draft', scores: { 1: 2 } }, [1, 2]), 'draft');
  assert.equal(sheetState({ status: 'published', scores: { 1: 2 } }, [1, 2]), 'published');
  assert.equal(ratedCount({ 1: 2, 2: 4, 9: 1 }, [1, 2]), 2);
});

test('the period follows the season', () => {
  assert.equal(periodFor(new Date(2026, 10, 30)), 'Toamnă 2026');
  assert.equal(periodFor(new Date(2026, 11, 2)), 'Toamnă 2026');
  assert.equal(periodFor(new Date(2027, 0, 10)), 'Iarnă 2027');
});
