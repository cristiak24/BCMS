import '../test/pgliteEnv';
import { bearer } from '../test/fakeClerk';
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { db, pglite } from '../db';
import { clubs, financialSettings, playerGuardians, players, playersToTeams, teams, users } from '../db/schema';
import { closeDb, createSchema } from '../test/pgliteDb';
import { serve } from '../test/serve';
import financeRoutes from './finance';
import playerRoutes from './playerRoutes';
import { clubBalances, clubPlayers, invalidateClubBalances } from '../services/clubFinance';

/**
 * Val 4 (server performance, 2026-11):
 *  - Lot and Finanțe ask for the club's balances twice at once; one
 *    computation is shared, and any write request drops it.
 *  - a roster request runs fewer queries (teams read once, the two link
 *    lookups as one UNION, club teams/emails handed to the balances, the
 *    club's players in one query, missing player records in one query).
 */

const ADMIN = bearer('user_adm', 'adm@club.ro');
let api: Awaited<ReturnType<typeof serve>>;
let clubId = 0;
let teamA = 0;
let ana = 0;

let queries = 0;
const client = pglite!;
const originalQuery = client.query.bind(client);
const seen: string[] = [];
(client as { query: unknown }).query = (...args: Parameters<typeof client.query>) => { queries += 1; seen.push(String(args[0])); return originalQuery(...args); };

before(async () => {
    await createSchema();
    [{ id: clubId }] = await db.insert(clubs).values({ name: 'Club', normalizedName: 'club' }).returning();
    const [{ id: otherClub }] = await db.insert(clubs).values({ name: 'Alt club', normalizedName: 'alt club' }).returning();
    await db.insert(users).values([
        { email: 'adm@club.ro', name: 'Admin', role: 'admin', status: 'active', clubId, clerkUserId: 'user_adm' },
        { email: 'parent@club.ro', name: 'Părinte', role: 'parent', status: 'active', clubId, clerkUserId: 'user_parent' },
        { email: 'other@alt.ro', name: 'Alt', role: 'parent', status: 'active', clubId: otherClub, clerkUserId: 'user_other' },
    ] as Array<typeof users.$inferInsert>);
    await db.insert(financialSettings).values({ clubId, monthlyPlayerFee: 100, paymentDueDay: 25 });
    const [a, b, foreign] = await db.insert(teams).values(['U12', 'U14', 'Străini'].map((name, index) => ({
        frbTeamId: '', name, frbLeagueId: '', leagueName: 'Liga', frbSeasonId: '', seasonName: '2026', inviteCode: `V4${index}000`, clubId: index === 2 ? otherClub : clubId,
    }))).returning();
    teamA = a.id;
    const insert = async (values: Partial<typeof players.$inferInsert>) => (await db.insert(players).values({ lastName: 'Pop', status: 'active', ...values } as typeof players.$inferInsert).returning())[0].id;
    ana = await insert({ firstName: 'Ana', teamId: a.id });
    const radu = await insert({ firstName: 'Radu', teamId: null });          // membership only
    await db.insert(playersToTeams).values([{ playerId: ana, teamId: a.id }, { playerId: radu, teamId: b.id }]);
    await insert({ firstName: 'Tudor', email: 'parent@club.ro' });          // teamless, linked by a club account's email
    const guarded = await insert({ firstName: 'Ilie' });                    // teamless, linked as a guardian
    const [{ id: parentId }] = await db.select({ id: users.id }).from(users).where(eq(users.email, 'parent@club.ro'));
    await db.insert(playerGuardians).values({ playerId: guarded, userId: parentId } as typeof playerGuardians.$inferInsert);
    await insert({ firstName: 'Străin', teamId: foreign.id, email: 'adm@club.ro' }); // another club's team: never ours
    api = await serve({ '/api/finance': financeRoutes, '/api/players': playerRoutes });
});

beforeEach(() => invalidateClubBalances());

after(async () => {
    await api.close();
    await closeDb();
});

test('clubPlayers: team (column or membership) and email-linked teamless players, in one query; never another club’s', async () => {
    const clubTeams = (await db.select().from(teams)).filter((team) => team.clubId === clubId);
    const before = queries;
    const roster = await clubPlayers(clubId, null, { clubTeams, clubEmails: ['adm@club.ro', 'parent@club.ro'] });
    const names = roster.map((entry) => entry.player.firstName).sort();
    assert.deepEqual(names, ['Ana', 'Radu', 'Tudor']);
    assert.equal(queries - before, 2, 'players + memberships (teams and emails were handed in)');
    const radu = roster.find((entry) => entry.player.firstName === 'Radu')!;
    assert.equal(radu.teamName, 'U14');
});

test('two balances requests at once share one computation, and each gets its own copy', async () => {
    const before = queries;
    const [first, second] = await Promise.all([clubBalances(clubId), clubBalances(clubId)]);
    const once = queries - before;
    assert.deepEqual(first, second);
    assert.notEqual(first, second, 'separate arrays');
    first.sort((x, y) => y.playerId - x.playerId).pop();
    first[0].fees.length = 0;

    const again = queries;
    const third = await clubBalances(clubId);
    assert.equal(queries - again, 0, 'shared for a moment after');
    assert.deepEqual(third, second, 'a caller’s sort or edit never reaches the next one');

    invalidateClubBalances();
    const fresh = queries;
    await clubBalances(clubId);
    assert.equal(queries - fresh, once, 'recomputed after a write');
});

test('a team view and a club view are kept apart; another moment is never shared', async () => {
    const club = await clubBalances(clubId);
    const team = await clubBalances(clubId, { teamId: teamA });
    assert.ok(club.length > team.length);
    assert.deepEqual(team.map((row) => row.playerId), [ana]);
    const later = queries;
    await clubBalances(clubId, { now: new Date('2027-03-01T10:00:00Z') });
    assert.ok(queries > later, 'computed for that date');
});

test('a desk payment shows on the very next balances read', async () => {
    const owed = (await api.call('GET', '/api/finance/admin/balances', { auth: ADMIN })).body.players.find((row: { playerId: number }) => row.playerId === ana);
    assert.ok(owed.outstanding > 0);
    const paid = await api.call('POST', '/api/finance/admin/manual-payment', { auth: ADMIN, body: { playerId: ana, amount: owed.outstanding, method: 'cash' } });
    assert.ok(paid.status === 200 || paid.status === 201, JSON.stringify(paid.body));
    const after = (await api.call('GET', '/api/finance/admin/balances', { auth: ADMIN })).body.players.find((row: { playerId: number }) => row.playerId === ana);
    assert.equal(after.outstanding, 0);
});

test('the Lot page and its summary at once: one balances computation, fewer queries per request', async () => {
    invalidateClubBalances();
    const single = queries;
    const page = await api.call('GET', '/api/players/roster?page=1&pageSize=50', { auth: ADMIN });
    assert.equal(page.status, 200);
    const perRequest = queries - single;
    // 22 before Val 4 on the same data; the budget keeps it from creeping back.
    assert.ok(perRequest <= 16, `roster page ran ${perRequest} queries`);
    const names = page.body.items.map((row: { firstName: string }) => row.firstName).sort();
    assert.deepEqual(names, ['Ana', 'Ilie', 'Radu', 'Tudor']);

    invalidateClubBalances();
    const pair = queries;
    const firstOfPair = seen.length;
    const [list, summary] = await Promise.all([
        api.call('GET', '/api/players/roster?page=1&pageSize=50', { auth: ADMIN }),
        api.call('GET', '/api/players/roster/summary', { auth: ADMIN }),
    ]);
    assert.equal(list.status, 200);
    assert.equal(summary.status, 200);
    const settingsReads = seen.slice(firstOfPair).filter((text) => /from "financial_settings"/.test(text)).length;
    assert.equal(settingsReads, 1, 'the balances were computed once for both');
    assert.ok(queries - pair < perRequest * 2 - 3, `the pair ran ${queries - pair} queries`);
});
