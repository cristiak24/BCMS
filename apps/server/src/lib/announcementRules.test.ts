import test from 'node:test';
import assert from 'node:assert/strict';
import {
    audienceIncludesRole,
    cleanBody,
    familyState,
    isCurrent,
    isPinned,
    nextReminderAt,
    parseAnnouncementInput,
    parseSendAt,
    pinnedUntil,
    previewOf,
    viewerSees,
} from './announcementRules';

const now = new Date('2026-12-01T10:00:00Z');
const valid = { scope: 'teams', audience: 'everyone', teamIds: [3], title: 'Sala Olimpia', body: 'Joi la 18:00.' };

test('a coach writes only to teams, never to the whole club or to staff', () => {
    assert.equal(parseAnnouncementInput(valid, 'coach', now).ok, true);
    assert.equal(parseAnnouncementInput({ ...valid, scope: 'club' }, 'coach', now).ok, false);
    assert.equal(parseAnnouncementInput({ ...valid, audience: 'staff' }, 'coach', now).ok, false);
    assert.equal(parseAnnouncementInput({ ...valid, scope: 'club', audience: 'staff' }, 'admin', now).ok, true);
    for (const role of ['accountant', 'staff', 'parent', 'player']) {
        assert.equal(parseAnnouncementInput(valid, role, now).ok, false, role);
    }
});

test('team ids, title and body are checked; club scope drops team ids', () => {
    assert.equal(parseAnnouncementInput({ ...valid, teamIds: [] }, 'admin', now).ok, false);
    assert.equal(parseAnnouncementInput({ ...valid, teamIds: ['x'] }, 'admin', now).ok, false);
    assert.equal(parseAnnouncementInput({ ...valid, title: ' a ' }, 'admin', now).ok, false);
    assert.equal(parseAnnouncementInput({ ...valid, title: 'x'.repeat(121) }, 'admin', now).ok, false);
    assert.equal(parseAnnouncementInput({ ...valid, body: '   ' }, 'admin', now).ok, false);
    assert.equal(parseAnnouncementInput({ ...valid, body: 'x'.repeat(2001) }, 'admin', now).ok, false);
    const club = parseAnnouncementInput({ ...valid, scope: 'club', teamIds: [1, 2] }, 'admin', now);
    assert.ok(club.ok && club.value.teamIds.length === 0);
    const dedup = parseAnnouncementInput({ ...valid, teamIds: [3, 3, '4'] }, 'admin', now);
    assert.ok(dedup.ok && dedup.value.teamIds.join() === '3,4');
});

test('pins are 3, 7 or 14 days; „Am citit” only when asked for explicitly', () => {
    assert.equal(parseAnnouncementInput({ ...valid, pinDays: 5 }, 'admin', now).ok, false);
    const pinned = parseAnnouncementInput({ ...valid, pinDays: 7, requiresAck: 'yes' }, 'admin', now);
    assert.ok(pinned.ok && pinned.value.pinDays === 7 && pinned.value.requiresAck === false);
    assert.equal(pinnedUntil(7, now)?.toISOString(), '2026-12-08T10:00:00.000Z');
    assert.equal(isPinned({ pinnedUntil: '2026-12-08 10:00:00' }, now), true);
    assert.equal(isPinned({ pinnedUntil: '2026-12-01 09:59:59' }, now), false);
    assert.equal(isPinned({ pinnedUntil: null }, now), false);
});

test('scheduling: 10 minutes to 60 days ahead', () => {
    assert.equal(parseSendAt(null, now).ok, true);
    assert.equal(parseSendAt('2026-12-01T10:05:00Z', now).ok, false);
    assert.equal(parseSendAt('2026-12-01T10:10:00Z', now).ok, true);
    assert.equal(parseSendAt('2027-01-30T10:00:00Z', now).ok, true);
    assert.equal(parseSendAt('2027-01-31T10:00:01Z', now).ok, false);
    assert.equal(parseSendAt('mâine', now).ok, false);
});

test('text: single spaces, at most one empty line, one-line preview', () => {
    assert.equal(cleanBody('  Salut   tuturor \r\n\r\n\r\n\nPe joi.  '), 'Salut tuturor\n\nPe joi.');
    assert.equal(previewOf('a\nb'), 'a b');
    const long = previewOf('x'.repeat(300));
    assert.equal(long.length, 140);
    assert.ok(long.endsWith('…'));
});

test('audiences by role', () => {
    assert.equal(audienceIncludesRole('everyone', 'accountant'), true);
    assert.equal(audienceIncludesRole('parents', 'parent'), true);
    assert.equal(audienceIncludesRole('parents', 'player'), false);
    assert.equal(audienceIncludesRole('parents', 'coach'), false);
    assert.equal(audienceIncludesRole('staff', 'staff'), true);
    assert.equal(audienceIncludesRole('staff', 'parent'), false);
    assert.equal(audienceIncludesRole('staff', 'admin'), true);
});

test('who sees an announcement', () => {
    const sent = { authorUserId: 1, scope: 'teams', audience: 'everyone', sendAt: '2026-12-01 09:00:00', teamIds: [3] };
    const scheduled = { ...sent, sendAt: '2026-12-02 09:00:00' };
    const player = { userId: 5, role: 'player', teamIds: [3] };
    const otherTeam = { userId: 6, role: 'player', teamIds: [4] };
    assert.equal(viewerSees(sent, player, now), true);
    assert.equal(viewerSees(sent, otherTeam, now), false);
    assert.equal(viewerSees(scheduled, player, now), false, 'not before it is sent');
    assert.equal(viewerSees(scheduled, { userId: 1, role: 'coach', teamIds: [3] }, now), true, 'the author sees it scheduled');
    assert.equal(viewerSees(scheduled, { userId: 9, role: 'admin', teamIds: [] }, now), true);
    assert.equal(viewerSees({ ...sent, audience: 'parents' }, player, now), false);
    assert.equal(viewerSees({ ...sent, audience: 'parents' }, { userId: 7, role: 'coach', teamIds: [3] }, now), true, 'the team coach');
    assert.equal(viewerSees({ ...sent, scope: 'club', teamIds: [] }, otherTeam, now), true);
    assert.equal(viewerSees({ ...sent, scope: 'club', audience: 'staff', teamIds: [] }, player, now), false);
    assert.equal(viewerSees({ ...sent, scope: 'club', audience: 'staff', teamIds: [] }, { userId: 8, role: 'accountant', teamIds: [] }, now), true);
    assert.equal(viewerSees(sent, { userId: 8, role: 'accountant', teamIds: [] }, now), false, 'team announcements are for the team');
});

test('current: pinned, or sent in the last 90 days', () => {
    assert.equal(isCurrent({ sendAt: '2026-09-03 10:00:00', pinnedUntil: null }, now), true);
    assert.equal(isCurrent({ sendAt: '2026-09-01 10:00:00', pinnedUntil: null }, now), false);
    assert.equal(isCurrent({ sendAt: '2026-01-01 10:00:00', pinnedUntil: '2026-12-02 00:00:00' }, now), true);
});

test('a family is confirmed by any of its accounts', () => {
    const reads = new Map<number, { ackedAt: unknown }>([[11, { ackedAt: null }], [12, { ackedAt: '2026-12-01 10:02:00' }]]);
    assert.equal(familyState([], reads, true), 'no_account');
    assert.equal(familyState([13], reads, true), 'unread');
    assert.equal(familyState([11], reads, true), 'opened');
    assert.equal(familyState([11, 12], reads, true), 'confirmed');
    assert.equal(familyState([11], reads, false), 'confirmed', 'without „Am citit”, opening is enough');
});

test('reminders: once per 12 hours', () => {
    assert.equal(nextReminderAt(null, now), null);
    assert.equal(nextReminderAt('2026-11-30 21:00:00', now), null);
    assert.equal(nextReminderAt('2026-12-01 09:00:00', now)?.toISOString(), '2026-12-01T21:00:00.000Z');
});
