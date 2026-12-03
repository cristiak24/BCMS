import '../test/pgliteEnv';
import { bearer } from '../test/fakeClerk';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { clubs, eventResponses, events, notifications, playerGuardians, players, playersToTeams, teams, users } from '../db/schema';
import { closeDb, createSchema } from '../test/pgliteDb';
import { serve } from '../test/serve';
import logisticsRoutes from './logistics';

/**
 * Deplasări: the team's coach opens transport (families told once), a parent
 * offers a car and seats their own child, a full car refuses the next seat,
 * other families see initials and no phone, staff see who is still without
 * transport and remind them, a cancelled car tells the families in it, tasks
 * fill up, and nothing changes on a started event or from outside the team.
 */

const admin = bearer('user_adm', 'adm@club.ro');
const coach14 = bearer('user_c14', 'c14@club.ro');
const coach12 = bearer('user_c12', 'c12@club.ro');
const parentA = bearer('user_pa', 'pa@club.ro');
const parentB = bearer('user_pb', 'pb@club.ro');
const anaAuth = bearer('user_ana', 'ana@club.ro');
const accountant = bearer('user_acc', 'acc@club.ro');
const stranger = bearer('user_str', 'str@other.ro');

let api: Awaited<ReturnType<typeof serve>>;
let clubId = 0;
let u14 = 0;
let parentAId = 0; let parentBId = 0; let anaUserId = 0;
let mihai = 0; let ioana = 0; let ana = 0;
let match = 0; let past = 0;

const DAY = 24 * 60 * 60 * 1000;

async function account(email: string, uid: string, role: 'admin' | 'coach' | 'player' | 'parent' | 'accountant', club = clubId, phone: string | null = null) {
    const [row] = await db.insert(users).values({ email, name: `${email.split('@')[0].toUpperCase()} Test`, role, status: 'active', clubId: club, clerkUserId: uid, phone }).returning();
    return row.id;
}

async function team(name: string, code: string, coachId: number | null, club = clubId) {
    const [row] = await db.insert(teams).values({
        frbTeamId: '', name, frbLeagueId: '', leagueName: 'Liga', frbSeasonId: '', seasonName: '2026', inviteCode: code, clubId: club, coachId,
    }).returning();
    return row.id;
}

async function player(firstName: string, lastName: string, teamId: number, extra: Partial<typeof players.$inferInsert> = {}) {
    const [row] = await db.insert(players).values({ firstName, lastName, name: `${firstName} ${lastName}`, teamId, status: 'active', ...extra }).returning();
    await db.insert(playersToTeams).values({ playerId: row.id, teamId });
    return row.id;
}

async function event(teamId: number, offsetMs: number) {
    const start = new Date(Date.now() + offsetMs);
    const [row] = await db.insert(events).values({
        type: 'match', title: 'U14 vs. CSU Cluj', teamId, location: 'Cluj',
        startTime: start.toISOString(), endTime: new Date(start.getTime() + 2 * 60 * 60 * 1000).toISOString(),
    }).returning();
    return row.id;
}

async function noticesOf(userId: number, type: string) {
    return db.select().from(notifications).where(and(eq(notifications.userId, userId), eq(notifications.type, type)));
}

before(async () => {
    await createSchema();
    const [club] = await db.insert(clubs).values({ name: 'Club', normalizedName: 'club' }).returning();
    clubId = club.id;
    const [other] = await db.insert(clubs).values({ name: 'Alt club', normalizedName: 'alt club' }).returning();

    await account('adm@club.ro', 'user_adm', 'admin');
    const coach14Id = await account('c14@club.ro', 'user_c14', 'coach');
    const coach12Id = await account('c12@club.ro', 'user_c12', 'coach');
    parentAId = await account('pa@club.ro', 'user_pa', 'parent', clubId, '0711 111 111');
    parentBId = await account('pb@club.ro', 'user_pb', 'parent', clubId, '0722 222 222');
    anaUserId = await account('ana@club.ro', 'user_ana', 'player');
    await account('acc@club.ro', 'user_acc', 'accountant');
    await account('str@other.ro', 'user_str', 'admin', other.id);

    u14 = await team('U14', 'A14000', coach14Id);
    await team('U12', 'A12000', coach12Id);

    mihai = await player('Mihai', 'Popescu', u14);
    ioana = await player('Ioana', 'Dinu', u14);
    ana = await player('Ana', 'Pop', u14, { userId: anaUserId, email: 'ana@club.ro' });
    await db.insert(playerGuardians).values([{ playerId: mihai, userId: parentAId }, { playerId: ioana, userId: parentBId }]);

    match = await event(u14, 3 * DAY);
    past = await event(u14, -DAY);

    api = await serve({ '/api/logistics': logisticsRoutes });
});

after(async () => {
    await api?.close();
    await closeDb();
});

test('only the team\'s staff open transport, and families hear about it once', async () => {
    const before = await api.call('GET', `/api/logistics/events/${match}`, { auth: parentA });
    assert.equal(before.status, 200);
    assert.equal(before.body.transportOpen, false);
    assert.deepEqual(before.body.rides, []);
    assert.equal(before.body.staff, null);
    assert.equal(before.body.family.children[0].name, 'Mihai Popescu');

    assert.equal((await api.call('PUT', `/api/logistics/events/${match}/transport`, { auth: parentA, body: { open: true } })).status, 403);
    assert.equal((await api.call('GET', `/api/logistics/events/${match}`, { auth: coach12 })).status, 403);
    assert.equal((await api.call('GET', `/api/logistics/events/${match}`, { auth: accountant })).status, 403);
    assert.equal((await api.call('GET', `/api/logistics/events/${match}`, { auth: stranger })).status, 403);

    const opened = await api.call('PUT', `/api/logistics/events/${match}/transport`, { auth: coach14, body: { open: true } });
    assert.equal(opened.status, 200);
    assert.ok(opened.body.notified >= 3);
    // Closing and opening again doesn't tell anyone twice.
    await api.call('PUT', `/api/logistics/events/${match}/transport`, { auth: coach14, body: { open: false } });
    const again = await api.call('PUT', `/api/logistics/events/${match}/transport`, { auth: admin, body: { open: true } });
    assert.equal(again.body.notified, 0);
    assert.equal((await noticesOf(parentAId, 'transport_open')).length, 1);
    assert.equal((await noticesOf(anaUserId, 'transport_open')).length, 1);
});

test('a parent offers a car and seats their child; a full car refuses the next seat', async () => {
    // Players don't drive.
    assert.equal((await api.call('POST', `/api/logistics/events/${match}/rides`, { auth: anaAuth, body: { seats: 2, departurePlace: 'Sala' } })).status, 403);
    assert.equal((await api.call('POST', `/api/logistics/events/${match}/rides`, { auth: parentA, body: { seats: 0, departurePlace: 'Sala' } })).status, 400);

    const created = await api.call('POST', `/api/logistics/events/${match}/rides`, {
        auth: parentA,
        body: { seats: 2, departurePlace: 'Sala Polivalentă', note: 'Ne întoarcem după meci', bring: [mihai, ioana] },
    });
    assert.equal(created.status, 201);
    const rideId = created.body.id;
    // One car per parent and event.
    assert.equal((await api.call('POST', `/api/logistics/events/${match}/rides`, { auth: parentA, body: { seats: 2, departurePlace: 'Sala' } })).status, 409);

    // Ioana's parent takes the second seat, Ana finds the car full.
    assert.equal((await api.call('PUT', `/api/logistics/events/${match}/choice`, { auth: parentB, body: { mode: 'ride', rideId } })).status, 200);
    const full = await api.call('PUT', `/api/logistics/events/${match}/choice`, { auth: anaAuth, body: { mode: 'ride', rideId } });
    assert.equal(full.status, 409);
    assert.equal(full.body.errorCode, 'RIDE_FULL');
    // A family books only its own child.
    assert.equal((await api.call('PUT', `/api/logistics/events/${match}/choice`, { auth: parentB, body: { mode: 'own', playerId: mihai } })).status, 403);
    // The car can't shrink below the two children in it.
    assert.equal((await api.call('PUT', `/api/logistics/rides/${rideId}`, { auth: parentA, body: { seats: 1, departurePlace: 'Sala' } })).status, 409);
    assert.equal((await api.call('PUT', `/api/logistics/rides/${rideId}`, { auth: parentB, body: { seats: 3, departurePlace: 'Sala' } })).status, 403);
    assert.equal((await api.call('PUT', `/api/logistics/rides/${rideId}`, { auth: parentA, body: { seats: 3, departurePlace: 'Sala Polivalentă' } })).status, 200);
});

test('names and phones: initials for other families, full details only inside the car', async () => {
    const driver = await api.call('GET', `/api/logistics/events/${match}`, { auth: parentA });
    const [ride] = driver.body.rides;
    assert.equal(ride.mine, true);
    assert.deepEqual(ride.passengers.map((row: any) => row.name), ['Ioana Dinu', 'Mihai Popescu']);
    assert.equal(ride.passengers.find((row: any) => row.name === 'Ioana Dinu').bookedByPhone, '0722 222 222');

    const booked = await api.call('GET', `/api/logistics/events/${match}`, { auth: parentB });
    assert.equal(booked.body.rides[0].driverPhone, '0711 111 111');
    assert.deepEqual(booked.body.rides[0].passengers.map((row: any) => row.name), ['Ioana Dinu', 'M. P.']);
    assert.equal(booked.body.rides[0].passengers[1].bookedByPhone, null);
    assert.equal(booked.body.family.children[0].mode, 'ride');

    const outside = await api.call('GET', `/api/logistics/events/${match}`, { auth: anaAuth });
    assert.equal(outside.body.rides[0].driverPhone, null);
    assert.deepEqual(outside.body.rides[0].passengers.map((row: any) => row.name), ['I. D.', 'M. P.']);
    assert.equal(outside.body.family.canOffer, false);
});

test('staff see who is still without transport and remind only them, once in 12 hours', async () => {
    await db.insert(eventResponses).values([
        { eventId: match, playerId: ana, status: 'going' },
        { eventId: match, playerId: mihai, status: 'going' },
    ]);
    const view = await api.call('GET', `/api/logistics/events/${match}`, { auth: coach14 });
    assert.equal(view.status, 200);
    assert.deepEqual(view.body.staff.counts, { inRide: 2, own: 0, missing: 1, notGoing: 0, unanswered: 0 });
    assert.equal(view.body.rides[0].passengers[0].name, 'Ioana Dinu');

    // Another coach who only reads: no reminder.
    const reminded = await api.call('POST', `/api/logistics/events/${match}/remind`, { auth: coach14 });
    assert.equal(reminded.status, 200);
    assert.equal(reminded.body.players, 1);
    assert.equal((await noticesOf(anaUserId, 'transport_reminder')).length, 1);
    assert.equal((await noticesOf(parentAId, 'transport_reminder')).length, 0);
    assert.equal((await api.call('POST', `/api/logistics/events/${match}/remind`, { auth: admin })).status, 429);

    // Ana gets there on her own: no longer missing.
    assert.equal((await api.call('PUT', `/api/logistics/events/${match}/choice`, { auth: anaAuth, body: { mode: 'own' } })).status, 200);
    const after = await api.call('GET', `/api/logistics/events/${match}`, { auth: admin });
    assert.equal(after.body.staff.counts.missing, 0);
    assert.equal(after.body.staff.counts.own, 1);
});

test('a cancelled car tells the families in it, not the driver', async () => {
    const view = await api.call('GET', `/api/logistics/events/${match}`, { auth: parentA });
    const rideId = view.body.rides[0].id;
    assert.equal((await api.call('DELETE', `/api/logistics/rides/${rideId}`, { auth: parentB })).status, 403);
    const deleted = await api.call('DELETE', `/api/logistics/rides/${rideId}`, { auth: parentA });
    assert.equal(deleted.status, 200);
    assert.equal((await noticesOf(parentBId, 'ride_cancelled')).length, 1);
    assert.equal((await noticesOf(parentAId, 'ride_cancelled')).length, 0);
    const left = await api.call('GET', `/api/logistics/events/${match}`, { auth: parentB });
    assert.equal(left.body.family.children[0].mode, 'none');
    assert.equal(left.body.family.canOffer, true);
});

test('tasks fill up; only parents of the team sign up', async () => {
    assert.equal((await api.call('POST', `/api/logistics/events/${match}/tasks`, { auth: parentA, body: { title: 'Masa oficială', slots: 1 } })).status, 403);
    const created = await api.call('POST', `/api/logistics/events/${match}/tasks`, { auth: coach14, body: { title: 'Masa oficială', slots: 1 } });
    assert.equal(created.status, 201);
    const taskId = created.body.id;

    assert.equal((await api.call('PUT', `/api/logistics/tasks/${taskId}/signup`, { auth: anaAuth, body: { on: true } })).status, 403);
    assert.equal((await api.call('PUT', `/api/logistics/tasks/${taskId}/signup`, { auth: parentA, body: { on: true } })).status, 200);
    const full = await api.call('PUT', `/api/logistics/tasks/${taskId}/signup`, { auth: parentB, body: { on: true } });
    assert.equal(full.status, 409);
    assert.equal(full.body.errorCode, 'TASK_FULL');

    const family = await api.call('GET', `/api/logistics/events/${match}`, { auth: parentB });
    assert.deepEqual(family.body.tasks[0].volunteers, [{ name: 'PA', phone: null, mine: false }]);
    const staff = await api.call('GET', `/api/logistics/events/${match}`, { auth: coach14 });
    assert.deepEqual(staff.body.tasks[0].volunteers, [{ name: 'PA Test', phone: '0711 111 111', mine: false }]);

    assert.equal((await api.call('PUT', `/api/logistics/tasks/${taskId}/signup`, { auth: parentA, body: { on: false } })).status, 200);
    assert.equal((await api.call('PUT', `/api/logistics/tasks/${taskId}/signup`, { auth: parentB, body: { on: true } })).status, 200);
});

test('nothing changes once the event has started', async () => {
    const closed = await api.call('PUT', `/api/logistics/events/${past}/transport`, { auth: coach14, body: { open: true } });
    assert.equal(closed.status, 409);
    assert.equal(closed.body.errorCode, 'LOGISTICS_CLOSED');
    assert.equal((await api.call('POST', `/api/logistics/events/${past}/tasks`, { auth: admin, body: { title: 'Apă', slots: 2 } })).status, 409);
    const read = await api.call('GET', `/api/logistics/events/${past}`, { auth: parentA });
    assert.equal(read.status, 200);
    assert.equal(read.body.open, false);
});
