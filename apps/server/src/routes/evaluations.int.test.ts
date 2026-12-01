import '../test/pgliteEnv';
import { bearer } from '../test/fakeClerk';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { clubs, notifications, playerGuardians, players, playersToTeams, teams, users } from '../db/schema';
import { closeDb, createSchema } from '../test/pgliteDb';
import { serve } from '../test/serve';
import evaluationRoutes from './evaluations';

/**
 * Fișa de evoluție: a coach fills in sheets for the teams they manage only,
 * families see what is published (never drafts, never other children),
 * publishing tells each family once, goals are capped at 3 open, admins edit
 * the club's criteria and other clubs see nothing.
 */

const admin = bearer('user_adm', 'adm@club.ro');
const coach14 = bearer('user_c14', 'c14@club.ro');
const coach12 = bearer('user_c12', 'c12@club.ro');
const anaAuth = bearer('user_ana', 'ana@club.ro');
const parentAuth = bearer('user_par', 'par@club.ro');
const accountantAuth = bearer('user_acc', 'acc@club.ro');
const strangerAuth = bearer('user_str', 'str@other.ro');

let api: Awaited<ReturnType<typeof serve>>;
let clubId = 0;
let u12 = 0; let u14 = 0; let otherTeam = 0;
let anaUserId = 0; let parentId = 0;
let ana = 0; let mihai = 0; let luca = 0; let stranger = 0;

const PERIOD = 'Toamnă 2026';

async function account(email: string, uid: string, role: 'admin' | 'coach' | 'player' | 'parent' | 'accountant', club = clubId) {
    const [row] = await db.insert(users).values({ email, name: email.split('@')[0], role, status: 'active', clubId: club, clerkUserId: uid }).returning();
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

before(async () => {
    await createSchema();
    const [club] = await db.insert(clubs).values({ name: 'Club', normalizedName: 'club' }).returning();
    clubId = club.id;
    const [other] = await db.insert(clubs).values({ name: 'Alt club', normalizedName: 'alt club' }).returning();

    await account('adm@club.ro', 'user_adm', 'admin');
    const coach14Id = await account('c14@club.ro', 'user_c14', 'coach');
    const coach12Id = await account('c12@club.ro', 'user_c12', 'coach');
    anaUserId = await account('ana@club.ro', 'user_ana', 'player');
    parentId = await account('par@club.ro', 'user_par', 'parent');
    await account('acc@club.ro', 'user_acc', 'accountant');
    await account('str@other.ro', 'user_str', 'admin', other.id);

    u14 = await team('U14', 'A14000', coach14Id);
    u12 = await team('U12', 'A12000', coach12Id);
    otherTeam = await team('Alt U14', 'B14000', null, other.id);

    ana = await player('Ana', u14, { userId: anaUserId, email: 'ana@club.ro' });
    mihai = await player('Mihai', u14);
    luca = await player('Luca', u12);
    stranger = await player('Străin', otherTeam);
    await db.insert(playerGuardians).values([{ playerId: mihai, userId: parentId }, { playerId: luca, userId: parentId }]);

    api = await serve({ '/api/evaluations': evaluationRoutes });
});

after(async () => {
    await api.close();
    await closeDb();
});

const call = (method: string, path: string, auth: string, body?: unknown, headers?: Record<string, string>) =>
    api.call(method, `/api/evaluations${path}`, { auth, body, headers });

let criteria: Array<{ id: number; label: string }> = [];

test('the club starts with five criteria; only staff who evaluate read them', async () => {
    const res = await call('GET', '/criteria', coach14);
    assert.equal(res.status, 200);
    criteria = res.body.criteria;
    assert.deepEqual(criteria.map((item) => item.label), ['Dribling', 'Aruncare', 'Pase și vedere', 'Apărare', 'Efort și atitudine']);
    assert.equal((await call('GET', '/criteria', accountantAuth)).status, 403);
    assert.equal((await call('GET', '/criteria', anaAuth)).status, 403);
});

test('a coach sees and writes only the teams they manage', async () => {
    const teamsRes = await call('GET', '/teams', coach14);
    assert.deepEqual(teamsRes.body.teams.map((row: { name: string }) => row.name), ['U14']);
    assert.ok(teamsRes.body.periods.length >= 1);
    assert.equal((await call('GET', `/teams/${u12}?period=${encodeURIComponent(PERIOD)}`, coach14)).status, 403);
    assert.equal((await call('GET', `/teams/${otherTeam}?period=${encodeURIComponent(PERIOD)}`, coach14)).status, 404);
    assert.equal((await call('PUT', `/teams/${u14}/players/${luca}`, coach14, { period: PERIOD, scores: {} })).status, 404);
    const adminTeams = await call('GET', '/teams', admin);
    assert.deepEqual(adminTeams.body.teams.map((row: { name: string }) => row.name), ['U12', 'U14']);
});

test('a draft is saved, then published; families are told once per child', async () => {
    const [dribling, aruncare] = criteria;
    const saved = await call('PUT', `/teams/${u14}/players/${mihai}`, coach14, {
        period: PERIOD, scores: { [dribling.id]: 3, [aruncare.id]: 2 }, summary: 'Mai sigur pe stânga.',
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.evaluation.status, 'draft');
    assert.equal((await call('PUT', `/teams/${u14}/players/${mihai}`, coach14, { period: PERIOD, scores: { 99999: 2 } })).status, 400);
    assert.equal((await call('PUT', `/teams/${u14}/players/${mihai}`, coach14, { period: PERIOD, scores: { [dribling.id]: 7 } })).status, 400);
    // Ana: an empty draft is not published.
    await call('PUT', `/teams/${u14}/players/${ana}`, coach14, { period: PERIOD, scores: {}, summary: '' });

    // Families see nothing while it is a draft.
    const before = await call('GET', '/me', parentAuth, undefined, { 'X-BCMS-Child': String(mihai) });
    assert.equal(before.status, 200);
    assert.equal(before.body.evaluations.length, 0);

    const published = await call('POST', `/teams/${u14}/publish`, coach14, { period: PERIOD });
    assert.equal(published.status, 200);
    assert.equal(published.body.published, 1);
    assert.equal(published.body.skipped, 1);
    const notices = await db.select().from(notifications).where(and(eq(notifications.userId, parentId), eq(notifications.type, 'evaluation_published')));
    assert.equal(notices.length, 1);
    assert.equal(notices[0].playerId, mihai);
    assert.equal((await call('POST', `/teams/${u14}/publish`, coach14, { period: PERIOD })).status, 409);

    const after = await call('GET', '/me', parentAuth, undefined, { 'X-BCMS-Child': String(mihai) });
    assert.equal(after.body.player.id, mihai);
    assert.equal(after.body.evaluations.length, 1);
    assert.equal(after.body.evaluations[0].summary, 'Mai sigur pe stânga.');
    assert.equal(after.body.evaluations[0].teamName, 'U14');
    assert.equal(after.body.criteria.length, 5);

    // The other child of the same parent has nothing; Ana's draft stays hidden from Ana.
    const lucaView = await call('GET', '/me', parentAuth, undefined, { 'X-BCMS-Child': String(luca) });
    assert.equal(lucaView.body.evaluations.length, 0);
    const anaView = await call('GET', '/me', anaAuth);
    assert.equal(anaView.body.player.id, ana);
    assert.equal(anaView.body.evaluations.length, 0);
    // A child id that is not the parent's falls back to their own child.
    const foreign = await call('GET', '/me', parentAuth, undefined, { 'X-BCMS-Child': String(stranger) });
    assert.notEqual(foreign.body.player.id, stranger);
});

test('the sheet of the last period shows beside the next one', async () => {
    const [dribling] = criteria;
    await call('PUT', `/teams/${u14}/players/${mihai}`, coach14, { period: 'Primăvară 2027', scores: { [dribling.id]: 4 } });
    const res = await call('GET', `/teams/${u14}?period=${encodeURIComponent('Primăvară 2027')}`, coach14);
    assert.equal(res.status, 200);
    const row = res.body.players.find((item: { id: number }) => item.id === mihai);
    assert.equal(row.evaluation.scores[dribling.id], 4);
    assert.equal(row.previous.period, PERIOD);
    assert.equal(row.previous.scores[dribling.id], 3);
    assert.deepEqual(res.body.players.map((item: { name: string }) => item.name), ['Ana Pop', 'Mihai Pop']);
    const removed = await call('DELETE', `/teams/${u14}/players/${mihai}?period=${encodeURIComponent('Primăvară 2027')}`, coach14);
    assert.equal(removed.status, 200);
});

test('goals: at most 3 open; only staff of the player change them', async () => {
    const ids: number[] = [];
    for (const title of ['20 de aruncări libere pe zi', 'Layup cu stânga', 'Apărare om la om']) {
        const res = await call('POST', `/players/${mihai}/goals`, coach14, { title, dueDate: '2027-01-31' });
        assert.equal(res.status, 200);
        ids.push(res.body.goal.id);
    }
    assert.equal((await call('POST', `/players/${mihai}/goals`, coach14, { title: 'Al patrulea' })).status, 409);
    assert.equal((await call('POST', `/players/${mihai}/goals`, coach12, { title: 'Nu e echipa mea' })).status, 404);
    assert.equal((await call('POST', `/players/${mihai}/goals`, strangerAuth, { title: 'Alt club' })).status, 404);
    assert.equal((await call('PATCH', `/goals/${ids[0]}`, coach12, { status: 'achieved' })).status, 404);

    const achieved = await call('PATCH', `/goals/${ids[1]}`, coach14, { status: 'achieved' });
    assert.equal(achieved.body.goal.status, 'achieved');
    assert.ok(achieved.body.goal.achievedAt);
    await call('PATCH', `/goals/${ids[2]}`, coach14, { status: 'dropped' });

    const view = await call('GET', '/me', parentAuth, undefined, { 'X-BCMS-Child': String(mihai) });
    assert.deepEqual(view.body.goals.map((goal: { status: string }) => goal.status).sort(), ['achieved', 'open']);
    assert.equal((await call('DELETE', `/goals/${ids[2]}`, admin)).status, 200);
});

test('admins rename, add and archive criteria; coaches cannot', async () => {
    assert.equal((await call('PUT', '/criteria', coach14, { criteria: [{ label: 'X' }] })).status, 403);
    assert.equal((await call('PUT', '/criteria', admin, { criteria: [] })).status, 400);
    const next = [
        { id: criteria[0].id, label: 'Dribling și control' },
        { id: criteria[1].id, label: 'Aruncare' },
        { label: 'Viteză' },
    ];
    const res = await call('PUT', '/criteria', admin, { criteria: next });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.criteria.map((item: { label: string }) => item.label), ['Dribling și control', 'Aruncare', 'Viteză']);
    // Old sheets still name archived criteria for families.
    const view = await call('GET', '/me', parentAuth, undefined, { 'X-BCMS-Child': String(mihai) });
    assert.ok(view.body.criteria.some((item: { label: string; archived: boolean }) => item.label === 'Apărare' && item.archived));
    // Another club's admin sees its own defaults, not these.
    const foreign = await call('GET', '/criteria', strangerAuth);
    assert.equal(foreign.body.criteria[0].label, 'Dribling');
});
