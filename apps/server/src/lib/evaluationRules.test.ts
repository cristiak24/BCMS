import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
    hasAnyScore,
    isComplete,
    parseCriteria,
    parseDueDate,
    parsePeriod,
    parseScores,
    parseSummary,
    periodFor,
    periodSuggestions,
} from './evaluationRules';

test('a period is trimmed free text of 2–40 characters', () => {
    assert.deepEqual(parsePeriod('  Toamnă   2026 '), { ok: true, value: 'Toamnă 2026' });
    assert.equal(parsePeriod('x').ok, false);
    assert.equal(parsePeriod('a'.repeat(41)).ok, false);
});

test('levels are 1–4 on known criteria; 0 or null means not rated', () => {
    assert.deepEqual(parseScores({ 1: 3, 2: 0, 3: null }, [1, 2, 3]), { ok: true, value: { 1: 3 } });
    assert.equal(parseScores({ 9: 2 }, [1, 2]).ok, false);
    assert.equal(parseScores({ 1: 5 }, [1]).ok, false);
    assert.equal(parseScores([1], [1]).ok, false);
});

test('a message is at most 600 characters', () => {
    assert.deepEqual(parseSummary('  Bine  '), { ok: true, value: 'Bine' });
    assert.equal(parseSummary('a'.repeat(601)).ok, false);
});

test('criteria: 1–8 distinct names', () => {
    assert.equal(parseCriteria([]).ok, false);
    assert.equal(parseCriteria([{ label: 'Apărare' }, { label: 'apărare' }]).ok, false);
    assert.equal(parseCriteria(Array.from({ length: 9 }, (_, i) => ({ label: `C${i}x` }))).ok, false);
    assert.deepEqual(parseCriteria([{ id: 4, label: ' Dribling ' }, { label: 'Viteză' }]), {
        ok: true, value: [{ id: 4, label: 'Dribling' }, { id: null, label: 'Viteză' }],
    });
});

test('a due date is a real calendar day', () => {
    assert.deepEqual(parseDueDate(''), { ok: true, value: null });
    assert.deepEqual(parseDueDate('2027-01-31'), { ok: true, value: '2027-01-31' });
    assert.equal(parseDueDate('2027-02-30').ok, false);
});

test('rated and complete', () => {
    assert.equal(hasAnyScore({}), false);
    assert.equal(hasAnyScore({ 1: 2 }), true);
    assert.equal(isComplete({ 1: 2, 2: 4 }, [1, 2]), true);
    assert.equal(isComplete({ 1: 2 }, [1, 2]), false);
});

test('periods follow the season; December closes the autumn', () => {
    assert.equal(periodFor(new Date(Date.UTC(2026, 10, 30))), 'Toamnă 2026');
    assert.equal(periodFor(new Date(Date.UTC(2026, 11, 5))), 'Toamnă 2026');
    assert.equal(periodFor(new Date(Date.UTC(2027, 0, 10))), 'Iarnă 2027');
    assert.equal(periodFor(new Date(Date.UTC(2027, 3, 1))), 'Primăvară 2027');
    assert.deepEqual(periodSuggestions(new Date(Date.UTC(2026, 10, 30)), ['Toamnă 2026', 'Primăvară 2026']), ['Toamnă 2026', 'Primăvară 2026']);
});
