import { test } from 'node:test';
import { strict as assert } from 'node:assert';

import { childStateLabel, defaultDeparture, departureLabel, freeSeatsLabel, fromLocalInput, staffBucket, taskFillLabel, telHref, toLocalInput } from './logistics';

test('free seats read as Romanian counts', () => {
  assert.equal(freeSeatsLabel({ seats: 3, taken: 3 }), 'plină');
  assert.equal(freeSeatsLabel({ seats: 3, taken: 2 }), '1 loc liber');
  assert.equal(freeSeatsLabel({ seats: 8, taken: 1 }), '7 locuri libere');
});

test('a datetime-local value round-trips through the local zone', () => {
  const local = toLocalInput(new Date(2026, 11, 13, 7, 30));
  assert.equal(local, '2026-12-13T07:30');
  assert.equal(toLocalInput(fromLocalInput(local)), local);
  assert.equal(fromLocalInput(''), null);
  assert.equal(fromLocalInput('13.12.2026 07:30'), null);
});

test('a new car leaves an hour before the event by default', () => {
  const start = new Date(2026, 11, 13, 11, 0).toISOString();
  assert.equal(defaultDeparture(start), '2026-12-13T10:00');
  assert.equal(defaultDeparture(null), '');
});

test('the departure shows the time alone on the event day', () => {
  const start = new Date(2026, 11, 13, 11, 0).toISOString();
  assert.equal(departureLabel(new Date(2026, 11, 13, 7, 30).toISOString(), start), '07:30');
  assert.match(departureLabel(new Date(2026, 11, 12, 18, 0).toISOString(), start), /12 dec\.?, 18:00$/);
  assert.equal(departureLabel(null, start), '');
});

test('the family card says where the child stands', () => {
  const rides = [{ id: 4, label: 'Mașina Popescu' }];
  assert.equal(childStateLabel({ firstName: 'Andrei', mode: 'ride', rideId: 4 }, rides), 'Andrei are loc în „Mașina Popescu”.');
  assert.equal(childStateLabel({ firstName: 'Andrei', mode: 'own', rideId: null }, rides), 'Andrei merge pe cont propriu.');
  assert.equal(childStateLabel({ firstName: 'Andrei', mode: 'none', rideId: null }, rides), 'Andrei nu are încă transport.');
});

test('the overview buckets match the server', () => {
  assert.equal(staffBucket({ response: 'not_going', mode: 'ride' }), 'not_going');
  assert.equal(staffBucket({ response: null, mode: 'ride' }), 'ride');
  assert.equal(staffBucket({ response: 'going', mode: 'own' }), 'own');
  assert.equal(staffBucket({ response: 'maybe', mode: 'none' }), 'missing');
  assert.equal(staffBucket({ response: null, mode: 'none' }), 'unanswered');
});

test('task places and phone links', () => {
  assert.equal(taskFillLabel({ slots: 2, filled: 1 }), '1 din 2');
  assert.equal(telHref('0722 222 222'), 'tel:0722222222');
  assert.equal(telHref('+40 (722) 222-222'), 'tel:+40722222222');
});

test('each role opens transport in its own shell', async () => {
  const { transportPath } = await import('./logistics');
  assert.equal(transportPath('parent', 7), '/transport/7');
  assert.equal(transportPath('player', 7), '/transport/7');
  assert.equal(transportPath('coach', 7), '/coach/transport/7');
  assert.equal(transportPath('admin', 7), '/admin/transport/7');
});
