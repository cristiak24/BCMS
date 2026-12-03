import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_SEATS,
    countTransport,
    firstNameOf,
    initials,
    logisticsOpen,
    needsTransport,
    parseChoice,
    parseRideInput,
    parseTaskInput,
    seatsFit,
} from './logisticsRules';

const START = '2026-12-13T09:00:00.000Z';
const NOW = new Date('2026-12-10T10:00:00.000Z');

test('logistics stay open until the start, never on a cancelled event', () => {
    assert.equal(logisticsOpen({ startTime: START }, NOW), true);
    assert.equal(logisticsOpen({ startTime: START }, new Date('2026-12-13T09:00:00.000Z')), false);
    assert.equal(logisticsOpen({ startTime: START, status: 'cancelled' }, NOW), false);
    assert.equal(logisticsOpen({ startTime: 'nu e dată' }, NOW), false);
});

test('a car needs seats, a departure place and a time in the two days before', () => {
    const ok = parseRideInput({ seats: 3, departurePlace: '  Sala   Polivalentă ', departureAt: '2026-12-13T05:30:00.000Z', note: '' }, START);
    assert.deepEqual(ok, { ok: true, value: { label: null, seats: 3, departurePlace: 'Sala Polivalentă', departureAt: '2026-12-13T05:30:00.000Z', note: null } });
    assert.equal(parseRideInput({ seats: 0, departurePlace: 'Sala' }, START).ok, false);
    assert.equal(parseRideInput({ seats: MAX_SEATS + 1, departurePlace: 'Sala' }, START).ok, false);
    assert.equal(parseRideInput({ seats: 2.5, departurePlace: 'Sala' }, START).ok, false);
    assert.equal(parseRideInput({ seats: 2, departurePlace: ' ' }, START).ok, false);
    // After the start, or more than two days before it.
    assert.equal(parseRideInput({ seats: 2, departurePlace: 'Sala', departureAt: '2026-12-13T10:00:00.000Z' }, START).ok, false);
    assert.equal(parseRideInput({ seats: 2, departurePlace: 'Sala', departureAt: '2026-12-10T08:00:00.000Z' }, START).ok, false);
    assert.equal(parseRideInput({ seats: 2, departurePlace: 'Sala', departureAt: 'mâine' }, START).ok, false);
    // No time is fine.
    assert.equal(parseRideInput({ seats: 2, departurePlace: 'Sala', departureAt: null }, START).ok, true);
});

test('a choice is a seat, on their own, or nothing', () => {
    assert.deepEqual(parseChoice({ mode: 'ride', rideId: 4 }), { ok: true, value: { playerId: null, choice: { mode: 'ride', rideId: 4 } } });
    assert.deepEqual(parseChoice({ mode: 'own', playerId: 7 }), { ok: true, value: { playerId: 7, choice: { mode: 'own' } } });
    assert.deepEqual(parseChoice({ mode: 'none' }), { ok: true, value: { playerId: null, choice: { mode: 'none' } } });
    assert.equal(parseChoice({ mode: 'ride' }).ok, false);
    assert.equal(parseChoice({ mode: 'taxi' }).ok, false);
    assert.equal(parseChoice({ mode: 'own', playerId: -1 }).ok, false);
});

test('a task has a title and 1–10 places', () => {
    assert.deepEqual(parseTaskInput({ title: ' Masa  oficială ', slots: 2 }), { ok: true, value: { title: 'Masa oficială', slots: 2 } });
    assert.equal(parseTaskInput({ title: 'Ab', slots: 2 }).ok, false);
    assert.equal(parseTaskInput({ title: 'Apă', slots: 0 }).ok, false);
    assert.equal(parseTaskInput({ title: 'Apă', slots: 11 }).ok, false);
});

test('other families see initials and first names only', () => {
    assert.equal(initials('Andrei', 'Popescu'), 'A. P.');
    assert.equal(initials('ștefan', null), 'Ș.');
    assert.equal(initials(null, null, 'Maria Ioana Dinu'), 'M. I.');
    assert.equal(initials(null, null, ''), '?');
    assert.equal(firstNameOf('Ioana Popescu'), 'Ioana');
    assert.equal(firstNameOf(null), '?');
});

test('the overview counts who still has no way to get there', () => {
    const counts = countTransport([
        { response: 'going', mode: 'ride' },
        { response: 'going', mode: 'own' },
        { response: 'going', mode: 'none' },
        { response: 'maybe', mode: 'none' },
        { response: 'not_going', mode: 'ride' },
        { response: null, mode: 'none' },
        { response: null, mode: 'ride' },
    ]);
    assert.deepEqual(counts, { inRide: 2, own: 1, missing: 2, notGoing: 1, unanswered: 1 });
    assert.equal(needsTransport({ response: 'going', mode: 'none' }), true);
    assert.equal(needsTransport({ response: 'maybe', mode: 'none' }), true);
    assert.equal(needsTransport({ response: null, mode: 'none' }), false);
    assert.equal(needsTransport({ response: 'going', mode: 'own' }), false);
});

test('a car never shrinks below the children in it', () => {
    assert.equal(seatsFit(3, 3), true);
    assert.equal(seatsFit(2, 3), false);
});
