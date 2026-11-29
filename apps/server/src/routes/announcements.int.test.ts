import '../test/pgliteEnv';
import { bearer } from '../test/fakeClerk';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import {
    announcementReads,
    announcements,
    clubDocuments,
    clubs,
    notifications,
    playerGuardians,
    players,
    playersToTeams,
    teams,
    users,
} from '../db/schema';
import { closeDb, createSchema } from '../test/pgliteDb';
import { serve } from '../test/serve';
import announcementRoutes from './announcements';
import notificationRoutes from './notificationRoutes';
import { buildPayload, pushKindsForRole } from '../lib/push';

/**
 * Announcements (Val 5): who receives and sees them, „Am citit” rolled up per
 * player, a coach limited to their own teams, scheduling, reminders, edits,
 * withdrawal and the link with the bell.
 */

const admin = bearer('user_adm', 'adm@club.ro');
const coach14 = bearer('user_c14', 'c14@club.ro');
const coach12 = bearer('user_c12', 'c12@club.ro');
const anaAuth = bearer('user_ana', 'ana@club.ro');
const lucaAuth = bearer('user_luca', 'luca@club.ro');
const parentAuth = bearer('user_par', 'par@club.ro');
const parent2Auth = bearer('user_par2', 'par2@club.ro');
const accountantAuth = bearer('user_acc', 'acc@club.ro');
const loneParentAuth = bearer('user_lone', 'lone@club.ro');
const strangerAuth = bearer('user_str', 'str@other.ro');
const pendingAuth = bearer('user_pen', 'pen@club.ro');

let api: Awaited<ReturnType<typeof serve>>;
let clubId = 0;
let u12 = 0; let u14 = 0; let otherTeam = 0;
let adminId = 0; let coach14Id = 0; let coach12Id = 0; let anaUserId = 0; let lucaUserId = 0;
let parentId = 0; let parent2Id = 0; let accountantId = 0; let loneParentId = 0; let disabledId = 0;
let mihai = 0; let luca = 0; let dan = 0;
let publicDoc = 0; let staffDoc = 0; let foreignDoc = 0;

async function account(email: string, uid: string, role: 'admin' | 'coach' | 'player' | 'parent' | 'accountant', extra: Partial<typeof users.$inferInsert> = {}) {
    const [row] = await db.insert(users).values({ email, name: email.split('@')[0], role, status: 'active', clubId, clerkUserId: uid, ...extra }).returning();
    return row.id;
}

async function team(name: string, code: string, coachId: number | null, club = clubId) {
    const [row] = await db.insert(teams).values({
        frbTeamId: '', name, frbLeagueId: '', leagueName: 'Liga', frbSeasonId: '', seasonName: '2026', inviteCode: code, clubId: club, coachId,
    }).returning();
    return row.id;
}

async function player(firstName: string, teamId: number, extra: Partial<typeof players.$inferInsert> = {}) {
    const [row] = await db.insert(players).values({ firstName, lastName: 'Pop', name: `${firstName} Pop`, teamId, status: 'active', ...extra }).returning();
    await db.insert(playersToTeams).values({ playerId: row.id, teamId });
    return row.id;
}

async function noticesOf(announcementId: number) {
    return db.select().from(notifications).where(eq(notifications.announcementId, announcementId));
}

before(async () => {
    await createSchema();
    const [club] = await db.insert(clubs).values({ name: 'Club', normalizedName: 'club' }).returning();
    clubId = club.id;
    const [other] = await db.insert(clubs).values({ name: 'Alt club', normalizedName: 'alt club' }).returning();

    adminId = await account('adm@club.ro', 'user_adm', 'admin');
    coach14Id = await account('c14@club.ro', 'user_c14', 'coach');
    coach12Id = await account('c12@club.ro', 'user_c12', 'coach');
    anaUserId = await account('ana@club.ro', 'user_ana', 'player');
    lucaUserId = await account('luca@club.ro', 'user_luca', 'player');
    parentId = await account('par@club.ro', 'user_par', 'parent');
    parent2Id = await account('par2@club.ro', 'user_par2', 'parent');
    accountantId = await account('acc@club.ro', 'user_acc', 'accountant');
    // A parent whose child is on no team yet: sees only club announcements.
    loneParentId = await account('lone@club.ro', 'user_lone', 'parent');
    await account('pen@club.ro', 'user_pen', 'parent', { status: 'pending' });
    disabledId = await account('off@club.ro', 'user_off', 'parent', { status: 'disabled' });
    await db.insert(users).values({ email: 'str@other.ro', name: 'Străin', role: 'admin', status: 'active', clubId: other.id, clerkUserId: 'user_str' });

    u14 = await team('U14', 'A14000', coach14Id);
    u12 = await team('U12', 'A12000', coach12Id);
    otherTeam = await team('Alt U14', 'B14000', null, other.id);

    await player('Ana', u14, { userId: anaUserId, email: 'ana@club.ro' });
    mihai = await player('Mihai', u14);
    luca = await player('Luca', u12, { userId: lucaUserId, email: 'luca@club.ro' });
    dan = await player('Dan', u14); // nobody linked: „Fără cont”
    await player('Retras', u14, { status: 'inactive' });
    const [loneChild] = await db.insert(players).values({ firstName: 'Ioan', lastName: 'Pop', name: 'Ioan Pop', status: 'active' }).returning();
    // Maria (parent) has Mihai on U14 and Luca on U12; Radu (parent2) is Mihai's other parent.
    await db.insert(playerGuardians).values([
        { playerId: mihai, userId: parentId },
        { playerId: luca, userId: parentId },
        { playerId: mihai, userId: parent2Id },
        { playerId: mihai, userId: disabledId },
        { playerId: loneChild.id, userId: loneParentId },
    ]);

    const doc = (title: string, visibility: string, club = clubId) => db.insert(clubDocuments)
        .values({ clubId: club, title, fileName: `${title}.pdf`, mimeType: 'application/pdf', sizeBytes: 4, data: Buffer.from('%PDF'), visibility })
        .returning().then((rows) => rows[0].id);
    publicDoc = await doc('Cabinete', 'all');
    staffDoc = await doc('Salarii', 'staff');
    foreignDoc = await doc('Străin', 'all', other.id);

    api = await serve({ '/api/announcements': announcementRoutes, '/api/notifications': notificationRoutes });
});

after(async () => {
    await api.close();
    await closeDb();
});

const post = (auth: string, body: unknown) => api.call('POST', '/api/announcements', { auth, body });
const list = (auth: string, query = '') => api.call('GET', `/api/announcements${query}`, { auth });
const titlesOf = (response: { body: { items: Array<{ title: string }> } }) => response.body.items.map((item) => item.title);

let clubWide = 0;
let u14Note = 0;

test('an admin writes to the whole club: one notice per active account, never the author', async () => {
    const created = await post(admin, {
        scope: 'club', audience: 'everyone', title: 'Vizele expiră pe 15 decembrie', body: 'Programați-vă din timp.',
        requiresAck: true, documentId: publicDoc,
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    clubWide = created.body.id;
    assert.equal(created.body.signedAs, 'club');
    assert.equal(created.body.document.title, 'Cabinete');
    assert.equal(created.body.scheduled, false);

    const notices = await noticesOf(clubWide);
    const told = new Set(notices.map((row) => row.userId));
    for (const id of [coach14Id, coach12Id, anaUserId, lucaUserId, parentId, parent2Id, accountantId, loneParentId]) {
        assert.ok(told.has(id), `account ${id} is told`);
    }
    assert.equal(told.has(adminId), false, 'not the author');
    assert.equal(told.has(disabledId), false, 'not a disabled account');
    assert.equal(notices.length, told.size, 'one notice per account (Maria has two children)');
    assert.ok(notices.every((row) => row.type === 'announcement' && row.title === 'Vizele expiră pe 15 decembrie'));
    const [stranger] = await db.select().from(users).where(eq(users.email, 'str@other.ro'));
    assert.equal(told.has(stranger.id), false, 'another club hears nothing');
});

test('a coach writes only to the teams they coach, to players and parents', async () => {
    assert.equal((await post(coach14, { scope: 'teams', audience: 'everyone', teamIds: [u12], title: 'Altă echipă', body: 'x' })).status, 403);
    assert.equal((await post(coach14, { scope: 'teams', audience: 'everyone', teamIds: [otherTeam], title: 'Alt club', body: 'x' })).status, 403);
    assert.equal((await post(coach14, { scope: 'club', audience: 'everyone', title: 'Tot clubul', body: 'x' })).status, 400);
    assert.equal((await post(coach14, { scope: 'teams', audience: 'staff', teamIds: [u14], title: 'Staff', body: 'x' })).status, 400);
    assert.equal((await post(accountantAuth, { scope: 'club', audience: 'everyone', title: 'Contabil', body: 'x' })).status, 403);
    assert.equal((await post(parentAuth, { scope: 'teams', audience: 'everyone', teamIds: [u14], title: 'Părinte', body: 'x' })).status, 403);

    const created = await post(coach14, {
        scope: 'teams', audience: 'everyone', teamIds: [u14], title: 'Joi la Sala Olimpia', body: 'Vestiarul 2.', requiresAck: true,
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    u14Note = created.body.id;
    assert.equal(created.body.signedAs, 'coach');
    const told = new Set((await noticesOf(u14Note)).map((row) => row.userId));
    assert.deepEqual([...told].sort((a, b) => a - b), [anaUserId, parentId, parent2Id].sort((a, b) => a - b));
    const [mariaNotice] = (await noticesOf(u14Note)).filter((row) => row.userId === parentId);
    // The push link of a parent selects the child on the team.
    const payload = buildPayload({ userId: parentId, notificationId: mariaNotice.id, type: 'announcement', title: 'x', announcementId: u14Note, childId: mihai }, 'parent');
    assert.equal(payload.url, `/announcements?a=${u14Note}&child=${mihai}&n=${mariaNotice.id}`);
    assert.equal(payload.tag, `ann${u14Note}`);
    assert.equal(buildPayload({ userId: 1, type: 'announcement', title: 'x', announcementId: 4 }, 'coach').url, '/coach/announcements?a=4');
    assert.equal(buildPayload({ userId: 1, type: 'announcement', title: 'x', announcementId: 4 }, 'accountant').url, '/admin/announcements?a=4');
    assert.ok(pushKindsForRole('accountant').includes('announcement'));
});

test('documents: in the club, and „doar staff” ones only for staff announcements', async () => {
    const base = { scope: 'club', title: 'Cu document', body: 'x' };
    assert.equal((await post(admin, { ...base, audience: 'everyone', documentId: staffDoc })).status, 403);
    assert.equal((await post(admin, { ...base, audience: 'everyone', documentId: foreignDoc })).status, 403);
    const staffOnly = await post(admin, { ...base, audience: 'staff', title: 'Ședință staff', documentId: staffDoc });
    assert.equal(staffOnly.status, 201);
    const told = new Set((await noticesOf(staffOnly.body.id)).map((row) => row.userId));
    assert.deepEqual([...told].sort((a, b) => a - b), [coach14Id, coach12Id, accountantId].sort((a, b) => a - b));
});

test('who sees what: teams, children, roles, a member on no team', async () => {
    assert.deepEqual(titlesOf(await list(anaAuth)), ['Joi la Sala Olimpia', 'Vizele expiră pe 15 decembrie']);
    assert.deepEqual(titlesOf(await list(lucaAuth)), ['Vizele expiră pe 15 decembrie'], 'U12 does not see U14');
    assert.deepEqual(titlesOf(await list(parentAuth)), ['Joi la Sala Olimpia', 'Vizele expiră pe 15 decembrie'], 'a child on U14');
    assert.deepEqual(titlesOf(await list(loneParentAuth)), ['Vizele expiră pe 15 decembrie'], 'no team: the club only');
    assert.deepEqual(titlesOf(await list(accountantAuth)), ['Ședință staff', 'Vizele expiră pe 15 decembrie']);
    assert.deepEqual(titlesOf(await list(coach12)), ['Ședință staff', 'Vizele expiră pe 15 decembrie']);
    assert.equal((await list(admin)).body.items.length, 3);
    assert.equal((await list(strangerAuth)).body.items.length, 0);
    assert.equal((await list(pendingAuth)).status, 403, 'pending accounts are refused');

    assert.equal((await api.call('GET', `/api/announcements/${u14Note}`, { auth: lucaAuth })).status, 404);
    assert.equal((await api.call('GET', `/api/announcements/${u14Note}`, { auth: strangerAuth })).status, 404);
    const one = await api.call('GET', `/api/announcements/${u14Note}`, { auth: parentAuth });
    assert.equal(one.status, 200);
    assert.equal(one.body.teams[0].name, 'U14');
    assert.equal(one.body.canManage, false);
    assert.equal(one.body.read, false);
});

test('„Doar părinți” skips player accounts', async () => {
    const created = await post(coach14, { scope: 'teams', audience: 'parents', teamIds: [u14], title: 'Ședință cu părinții', body: 'Luni la 19.' });
    assert.equal(created.status, 201);
    const told = new Set((await noticesOf(created.body.id)).map((row) => row.userId));
    assert.deepEqual([...told].sort((a, b) => a - b), [parentId, parent2Id].sort((a, b) => a - b));
    assert.equal(titlesOf(await list(anaAuth)).includes('Ședință cu părinții'), false);
    assert.equal(titlesOf(await list(parentAuth)).includes('Ședință cu părinții'), true);
});

test('read and „Am citit”: rolled up per player, any parent confirms for the child', async () => {
    const before = await api.call('GET', `/api/announcements/${u14Note}/receipts`, { auth: coach14 });
    assert.equal(before.status, 200);
    assert.deepEqual(before.body.totals, { confirmed: 0, opened: 0, unread: 2, noAccount: 1, total: 3 });

    const read = await api.call('POST', `/api/announcements/${u14Note}/read`, { auth: parent2Auth });
    assert.equal(read.status, 200);
    assert.ok(read.body.readAt);
    assert.equal(read.body.ackedAt, null);
    const [notice] = (await noticesOf(u14Note)).filter((row) => row.userId === parent2Id);
    assert.equal(notice.isRead, true, 'opening it reads its notice');

    const ack = await api.call('POST', `/api/announcements/${u14Note}/ack`, { auth: parentAuth });
    assert.equal(ack.status, 200);
    assert.ok(ack.body.ackedAt);
    const again = await api.call('POST', `/api/announcements/${u14Note}/ack`, { auth: parentAuth });
    assert.equal(again.body.ackedAt, ack.body.ackedAt, 'the first confirmation stays');

    const after = await api.call('GET', `/api/announcements/${u14Note}/receipts`, { auth: coach14 });
    const mihaiRow = after.body.families.find((row: { playerId: number }) => row.playerId === mihai);
    assert.equal(mihaiRow.state, 'confirmed');
    assert.equal(mihaiRow.by.role, 'parent');
    assert.equal(after.body.families.find((row: { playerId: number }) => row.playerId === dan).state, 'no_account');
    assert.deepEqual(after.body.totals, { confirmed: 1, opened: 0, unread: 1, noAccount: 1, total: 3 });

    assert.equal((await api.call('GET', `/api/announcements/${u14Note}/receipts`, { auth: parentAuth })).status, 403);
    assert.equal((await api.call('GET', `/api/announcements/${u14Note}/receipts`, { auth: coach12 })).status, 403);
    assert.equal((await api.call('GET', `/api/announcements/${u14Note}/receipts`, { auth: admin })).status, 200);
    assert.equal((await api.call('POST', `/api/announcements/${u14Note}/ack`, { auth: lucaAuth })).status, 404, 'not theirs');

    const noAck = await post(admin, { scope: 'club', audience: 'everyone', title: 'Echipamentul a sosit', body: 'La secretariat.' });
    assert.equal((await api.call('POST', `/api/announcements/${noAck.body.id}/ack`, { auth: anaAuth })).status, 409);
});

test('opening the notice from the bell reads the announcement', async () => {
    const [notice] = (await noticesOf(clubWide)).filter((row) => row.userId === anaUserId);
    const opened = await api.call('POST', `/api/notifications/${notice.id}/read`, { auth: anaAuth });
    assert.equal(opened.status, 200);
    const [read] = await db.select().from(announcementReads)
        .where(and(eq(announcementReads.announcementId, clubWide), eq(announcementReads.userId, anaUserId)));
    assert.ok(read, 'an announcement read row');
    assert.equal(read.ackedAt, null, 'reading is not confirming');
});

test('reminders go only to families nobody confirmed for, once per 12 hours', async () => {
    const reminded = await api.call('POST', `/api/announcements/${u14Note}/remind`, { auth: coach14 });
    assert.equal(reminded.status, 200, JSON.stringify(reminded.body));
    const reminders = (await noticesOf(u14Note)).filter((row) => row.type === 'announcement_reminder');
    assert.deepEqual(reminders.map((row) => row.userId), [anaUserId], 'Mihai is confirmed by Maria, so Radu is not reminded');
    assert.ok(reminders[0].title.startsWith('Amintire: '));
    const again = await api.call('POST', `/api/announcements/${u14Note}/remind`, { auth: coach14 });
    assert.equal(again.status, 429);
    assert.equal(again.body.errorCode, 'REMIND_COOLDOWN');
    assert.equal((await api.call('POST', `/api/announcements/${u14Note}/remind`, { auth: coach12 })).status, 403);
});

test('scheduled: hidden from members until its time, then sent once', async () => {
    const at = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const created = await post(admin, { scope: 'teams', audience: 'everyone', teamIds: [u12], title: 'Program de sărbători', body: 'Pauză 24–27.', sendAt: at });
    assert.equal(created.status, 201);
    assert.equal(created.body.scheduled, true);
    const id = created.body.id;
    assert.equal((await noticesOf(id)).length, 0);
    assert.equal(titlesOf(await list(lucaAuth)).includes('Program de sărbători'), false);
    assert.equal(titlesOf(await list(admin)).includes('Program de sărbători'), true, 'the admin sees it scheduled');

    // Before its time it may change completely, e.g. move to another team.
    const moved = await api.call('PATCH', `/api/announcements/${id}`, { auth: admin, body: { teamIds: [u14] } });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    await api.call('PATCH', `/api/announcements/${id}`, { auth: admin, body: { teamIds: [u12] } });

    // Its time comes: the next read sends it.
    await db.update(announcements).set({ sendAt: new Date(Date.now() - 1000).toISOString() }).where(eq(announcements.id, id));
    assert.equal(titlesOf(await list(lucaAuth)).includes('Program de sărbători'), true);
    await list(lucaAuth);
    const told = (await noticesOf(id)).map((row) => row.userId).sort((a, b) => a - b);
    assert.deepEqual(told, [coach12Id, lucaUserId, parentId].sort((a, b) => a - b), 'sent once, to U12');
});

test('edits after sending: wording, pin and document only; the bell follows; no new notice', async () => {
    const before = (await noticesOf(u14Note)).length;
    const locked = await api.call('PATCH', `/api/announcements/${u14Note}`, { auth: coach14, body: { audience: 'parents' } });
    assert.equal(locked.status, 409);
    const edited = await api.call('PATCH', `/api/announcements/${u14Note}`, { auth: coach14, body: { title: 'Joi la Sala Olimpia, ora 18:30' } });
    assert.equal(edited.status, 200);
    assert.ok(edited.body.editedAt);
    const notices = await noticesOf(u14Note);
    assert.equal(notices.length, before);
    assert.ok(notices.filter((row) => row.type === 'announcement').every((row) => row.title === 'Joi la Sala Olimpia, ora 18:30'));
    assert.equal((await api.call('PATCH', `/api/announcements/${u14Note}`, { auth: coach12, body: { title: 'Nu e al meu' } })).status, 403);
    assert.equal((await api.call('PATCH', `/api/announcements/${u14Note}`, { auth: admin, body: { body: 'Vestiarul 3.' } })).status, 200, 'an admin may edit');
});

test('at most 3 pinned per club', async () => {
    for (const title of ['Fixat 1', 'Fixat 2', 'Fixat 3']) {
        assert.equal((await post(admin, { scope: 'club', audience: 'everyone', title, body: 'x', pinDays: 7 })).status, 201);
    }
    const fourth = await post(admin, { scope: 'club', audience: 'everyone', title: 'Fixat 4', body: 'x', pinDays: 3 });
    assert.equal(fourth.status, 409);
    assert.equal(fourth.body.errorCode, 'PIN_LIMIT');
    const items = (await list(anaAuth)).body.items;
    assert.deepEqual(items.slice(0, 3).map((item: { pinned: boolean }) => item.pinned), [true, true, true], 'pinned first');
});

test('the home summary: pinned or unread for members, unread count', async () => {
    const summary = await api.call('GET', '/api/announcements/summary', { auth: lucaAuth });
    assert.equal(summary.status, 200);
    assert.ok(summary.body.items.length <= 3);
    assert.ok(summary.body.unreadCount >= 1);
    assert.equal(summary.body.canWrite, false);
    const coachSummary = await api.call('GET', '/api/announcements/summary', { auth: coach14 });
    assert.equal(coachSummary.body.canWrite, true);
    assert.equal(coachSummary.body.latestOwn.title, 'Ședință cu părinții', 'the coach\'s latest sent');
    assert.ok(coachSummary.body.latestOwn.progress.total >= 1, 'with its progress');
    const adminSummary = await api.call('GET', '/api/announcements/summary', { auth: admin });
    assert.equal(adminSummary.body.items.length, 3, 'the admin: the club\'s latest three');
    assert.equal(adminSummary.body.latestOwn, null);
});

test('the composer counts who it reaches', async () => {
    const counts = await api.call('POST', '/api/announcements/audience', { auth: coach14, body: { scope: 'teams', audience: 'everyone', teamIds: [u14] } });
    assert.equal(counts.status, 200);
    assert.deepEqual(counts.body, { people: 3, players: 3, playersWithoutAccount: 1, staff: 0 });
    assert.equal((await api.call('POST', '/api/announcements/audience', { auth: coach14, body: { scope: 'teams', audience: 'everyone', teamIds: [u12] } })).status, 403);
});

test('withdrawing removes it and its notices; an old link answers 404', async () => {
    assert.equal((await api.call('DELETE', `/api/announcements/${u14Note}`, { auth: coach12 })).status, 403);
    const withdrawn = await api.call('DELETE', `/api/announcements/${u14Note}`, { auth: coach14 });
    assert.equal(withdrawn.status, 200);
    assert.equal((await noticesOf(u14Note)).length, 0);
    const gone = await api.call('GET', `/api/announcements/${u14Note}`, { auth: parentAuth });
    assert.equal(gone.status, 404);
    assert.equal(gone.body.errorCode, 'NOT_FOUND');
});

test('at most 10 announcements per author in 24 hours', async () => {
    let status = 201;
    for (let index = 0; index < 12 && status === 201; index += 1) {
        status = (await post(coach12, { scope: 'teams', audience: 'everyone', teamIds: [u12], title: `Anunț ${index}`, body: 'x' })).status;
    }
    assert.equal(status, 429);
});
