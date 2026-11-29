import '../test/pgliteEnv';
import { bearer } from '../test/fakeClerk';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'net';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db';
import { accessRequests, auditLogs, clubs, financialSettings, invites, playerGuardians, players, playersToTeams, teams, users } from '../db/schema';
import { closeDb, createSchema } from '../test/pgliteDb';
import { serve } from '../test/serve';
import authRoutes from './auth';
import playerRoutes from './playerRoutes';
import teamsRoutes from './teams';
import contactRoutes from './contacts';
import financeRoutes, { stripeWebhookHandler } from './finance';
import manageAccessRoutes from './manageAccess';
import invitationsRoutes from './invitations';
import clubDocumentRoutes, { SHARED_LINK_LIMIT } from './clubDocuments';
import { securityHeaders } from '../middleware/securityHeaders';
import { documentLinkSecret } from '../lib/clubDocuments';
import { EMAIL_UNAVAILABLE_ERROR } from '../controllers/playersController';
import { NO_CLUB_ERROR } from '../lib/manageAccessService';

/**
 * AUDIT-SECURITY-2026-11 (Valul 4): one test per P3.
 *
 *  P3-1  a duplicate player email answers a generic message (no „din lot” for another club's record)
 *  P3-2  a coach gets the invite code of the teams they coach only
 *  P3-3  teammates' internal account ids are stripped from a player's roster
 *  P3-4  the payments page uses the authenticated account, not an email lookup
 *  P3-5  fees and the Stripe club follow the player's team club, not the payer's
 *  P3-6  a bad webhook signature answers JSON
 *  P3-7  no hardcoded Stripe test key stands in for a missing one
 *  P3-8  audit rows record the client IP (CF-Connecting-IP), not the proxy's
 *  P3-9  /club-documents/shared/:token is rate limited; DOCUMENT_LINK_SECRET wins over the fallback
 *  P3-10 a superadmin without a club is refused by /manage-access, nothing written
 *  P3-11 registration/complete validates names, phone and birth date
 *  P3-12 create-admin-invite accepts the console's { name, email, clubName }
 *  P3-13 HSTS contract (no preload: the API host is an onrender.com subdomain)
 *  P3-14 a verified token without an account row reads no club data
 */

const process_env_backup = { pk: process.env.STRIPE_PUBLISHABLE_KEY, sk: process.env.STRIPE_SECRET_KEY, wh: process.env.STRIPE_WEBHOOK_SECRET };
delete process.env.STRIPE_PUBLISHABLE_KEY;
process.env.STRIPE_SECRET_KEY = 'sk_test_p3_only';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_p3_test';

const ADMIN_A = bearer('user_adm_a', 'adm@a.ro');
const COACH = bearer('user_coach', 'coach@a.ro');
const PLAYER = bearer('user_player', 'player@a.ro');
const PARENT_B = bearer('user_parent_b', 'parent@b.ro');
const SUPER = bearer('user_super', 'super@bcms.ro');
const NO_ROW = bearer('user_without_row', 'nobody@a.ro');

let api: Awaited<ReturnType<typeof serve>>;
let clubA = 0;
let clubB = 0;
let superId = 0;
let teamCoach = 0;
let teamOther = 0;
let teamB = 0;

let teammate = 0;
let childA = 0;


const call = (auth: string, method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
    api.call(method, `/api${path}`, { auth, body, headers });

async function team(name: string, code: string, clubId: number, coach: number | null) {
    const [row] = await db.insert(teams).values({
        frbTeamId: '', name, frbLeagueId: '', leagueName: 'Liga', frbSeasonId: '', seasonName: '2026', inviteCode: code, clubId, coachId: coach,
    } as typeof teams.$inferInsert).returning();
    return row.id;
}

async function player(firstName: string, teamIds: number[], extra: Partial<typeof players.$inferInsert> = {}) {
    const [row] = await db.insert(players).values({ firstName, lastName: 'Test', name: `${firstName} Test`, teamId: teamIds[0] ?? null, status: 'active', ...extra } as typeof players.$inferInsert).returning();
    for (const teamId of teamIds) await db.insert(playersToTeams).values({ playerId: row.id, teamId });
    return row.id;
}

before(async () => {
    await createSchema();
    [{ id: clubA }] = await db.insert(clubs).values({ name: 'Club A', normalizedName: 'club a' }).returning();
    [{ id: clubB }] = await db.insert(clubs).values({ name: 'Club B', normalizedName: 'club b' }).returning();
    const user = async (values: Partial<typeof users.$inferInsert>) => (await db.insert(users).values(values as typeof users.$inferInsert).returning())[0].id;
    await user({ email: 'adm@a.ro', name: 'Admin A', role: 'admin', status: 'active', clubId: clubA, clerkUserId: 'user_adm_a' });
    const coachId = await user({ email: 'coach@a.ro', name: 'Antrenor', role: 'coach', status: 'active', clubId: clubA, clerkUserId: 'user_coach' });
    const otherCoachId = await user({ email: 'coach2@a.ro', name: 'Antrenor 2', role: 'coach', status: 'active', clubId: clubA, clerkUserId: 'user_coach2' });
    // The player's account row carries another address than the one in the
    // token: the old email lookup found the decoy account's record (P3-4).
    const playerUserId = await user({ email: 'player-account@a.ro', name: 'Ionel', role: 'player', status: 'active', clubId: clubA, clerkUserId: 'user_player' });
    const decoyUserId = await user({ email: 'player@a.ro', name: 'Decoy', role: 'player', status: 'active', clubId: clubA, clerkUserId: 'user_decoy' });
    const parentBId = await user({ email: 'parent@b.ro', name: 'Părinte B', role: 'parent', status: 'active', clubId: clubB, clerkUserId: 'user_parent_b' });
    superId = await user({ email: 'super@bcms.ro', name: 'Super', role: 'superadmin', status: 'active', clubId: null, clerkUserId: 'user_super' });

    teamCoach = await team('U12', 'AAA111', clubA, coachId);
    teamOther = await team('U14', 'BBB222', clubA, otherCoachId);
    teamB = await team('B U14', 'DDD444', clubB, null);

    await player('Ionel', [teamCoach], { userId: playerUserId, email: 'player-account@a.ro' });
    teammate = await player('Vasile', [teamCoach], { userId: decoyUserId, email: 'player@a.ro' });
    childA = await player('Copil', [teamCoach]);
    await player('Străin', [teamB], { email: 'taken@b.ro' });
    await db.insert(playerGuardians).values({ playerId: childA, userId: parentBId } as typeof playerGuardians.$inferInsert);

    await db.insert(financialSettings).values([
        { clubId: clubA, monthlyPlayerFee: 100 },
        { clubId: clubB, monthlyPlayerFee: 250 },
    ] as Array<typeof financialSettings.$inferInsert>);

    const app = express();
    app.post('/api/finance/stripe/webhook', express.raw({ type: 'application/json' }), stripeWebhookHandler);
    app.use(express.json());
    for (const [path, router] of Object.entries({
        '/api/auth': authRoutes, '/api/players': playerRoutes, '/api/teams': teamsRoutes, '/api/contacts': contactRoutes,
        '/api/finance': financeRoutes, '/api/manage-access': manageAccessRoutes, '/api/invitations': invitationsRoutes,
        '/api/club-documents': clubDocumentRoutes,
    })) app.use(path, router);
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => { const s = app.listen(0, () => resolve(s)); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    api = {
        base,
        close: () => new Promise<void>((resolve) => server.close(() => resolve())),
        async call(method: string, path: string, init: { auth?: string; body?: unknown; headers?: Record<string, string> } = {}) {
            const response = await fetch(`${base}${path}`, {
                method,
                headers: { 'content-type': 'application/json', ...(init.auth ? { authorization: init.auth } : {}), ...init.headers },
                body: init.body === undefined ? undefined : JSON.stringify(init.body),
            });
            const text = await response.text();
            let body: any = text;
            try { body = JSON.parse(text); } catch { /* not JSON */ }
            return { status: response.status, body, headers: response.headers };
        },
    } as Awaited<ReturnType<typeof serve>>;
});

after(async () => {
    await api.close();
    await closeDb();
    if (process_env_backup.pk !== undefined) process.env.STRIPE_PUBLISHABLE_KEY = process_env_backup.pk;
    if (process_env_backup.sk !== undefined) process.env.STRIPE_SECRET_KEY = process_env_backup.sk; else delete process.env.STRIPE_SECRET_KEY;
    if (process_env_backup.wh !== undefined) process.env.STRIPE_WEBHOOK_SECRET = process_env_backup.wh; else delete process.env.STRIPE_WEBHOOK_SECRET;
});

test('P3-1: an email used by another club’s player is refused without saying where it is', async () => {
    const res = await call(ADMIN_A, 'PUT', `/players/${childA}`, { email: 'taken@b.ro' });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, EMAIL_UNAVAILABLE_ERROR);
    assert.doesNotMatch(res.body.error, /lot|club/i);
    const [row] = await db.select({ email: players.email }).from(players).where(eq(players.id, childA));
    assert.equal(row.email, null, 'nothing was written');
    // A free address still goes through.
    assert.equal((await call(ADMIN_A, 'PUT', `/players/${childA}`, { email: 'copil@a.ro' })).status, 200);
});

test('P3-2: a coach gets the invite code of their own team only; the admin gets all', async () => {
    const coach = await call(COACH, 'GET', '/teams');
    assert.equal(coach.status, 200);
    const byId = new Map<number, any>(coach.body.map((t: any) => [t.id, t]));
    assert.equal(byId.get(teamCoach)?.inviteCode, 'AAA111');
    assert.ok(byId.has(teamOther), 'the team list stays club-wide');
    assert.equal(byId.get(teamOther)?.inviteCode, undefined);
    assert.equal((await call(COACH, 'GET', `/teams/${teamOther}`)).body?.inviteCode, undefined);

    const admin = await call(ADMIN_A, 'GET', '/teams');
    const codes = admin.body.map((t: any) => t.inviteCode).sort();
    assert.deepEqual(codes, ['AAA111', 'BBB222']);
});

test('P3-3: a player’s roster carries no teammate account ids', async () => {
    const res = await call(PLAYER, 'GET', '/players/roster');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const mate = res.body.find((row: any) => row.id === teammate);
    assert.ok(mate, 'the teammate is listed');
    assert.equal(mate.userId, null);
    assert.equal(mate.email, null);
});

test('P3-4: the payments page belongs to the authenticated account, not to the token email’s', async () => {
    const res = await call(PLAYER, 'GET', '/finance/player/summary');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.playerName, 'Ionel Test');
    assert.equal(res.body.playerEmail, 'player-account@a.ro');
    assert.equal((await call(NO_ROW, 'GET', '/finance/player/summary')).status, 401);
});

test('P3-5: a club-B parent paying for a club-A child is billed with club A’s fees', async () => {
    const res = await call(PARENT_B, 'GET', '/finance/player/summary');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.playerName, 'Copil Test');
    assert.equal(res.body.outstandingAmount, 100, 'club A’s monthly fee, not club B’s 250');
});

test('P3-6: a bad webhook signature answers JSON, without Stripe’s message', async () => {
    const res = await fetch(`${api.base}/api/finance/stripe/webhook`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=bad' }, body: '{}',
    });
    assert.equal(res.status, 400);
    assert.match(res.headers.get('content-type') ?? '', /application\/json/);
    assert.deepEqual(await res.json(), { error: 'Invalid signature' });
});

test('P3-7: without STRIPE_PUBLISHABLE_KEY no test key is handed out', async () => {
    const summary = await call(PLAYER, 'GET', '/finance/player/summary');
    assert.equal(summary.body.stripe.publishableKey, '');
    const config = await call(ADMIN_A, 'GET', '/finance/stripe/config');
    assert.equal(config.status, 200);
    assert.equal(config.body.publishableKey, '');
    assert.equal(config.body.publishableKeyConfigured, false);
    assert.equal(config.body.mode, 'test', 'from the sk_test_ secret key');
});

test('P3-8: an audit row records CF-Connecting-IP', async () => {
    const [request] = await db.insert(accessRequests).values({
        userId: superId, clubId: clubA, userName: 'X', userEmail: 'x@a.ro', requestedRole: 'coach',
    } as typeof accessRequests.$inferInsert).returning();
    const res = await call(ADMIN_A, 'POST', `/manage-access/requests/${request.id}/deny`, undefined, { 'cf-connecting-ip': '203.0.113.7' });
    assert.ok(res.status === 200 || res.status === 204, JSON.stringify(res.body));
    const rows = await db.select().from(auditLogs).where(eq(auditLogs.entityId, String(request.id)));
    const row = rows.find((r) => r.action.includes('den'));
    assert.ok(row, 'audited');
    assert.equal(row.ipAddress, '203.0.113.7');
});

test('P3-9: shared document links are rate limited per IP', async () => {
    const headers = { 'cf-connecting-ip': '198.51.100.9' };
    for (let i = 0; i < SHARED_LINK_LIMIT; i += 1) {
        const res = await call('', 'GET', '/club-documents/shared/not-a-token', undefined, headers);
        assert.equal(res.status, 410);
    }
    assert.equal((await call('', 'GET', '/club-documents/shared/not-a-token', undefined, headers)).status, 429);
    // Another address is not affected.
    assert.equal((await call('', 'GET', '/club-documents/shared/not-a-token', undefined, { 'cf-connecting-ip': '198.51.100.10' })).status, 410);
});

test('P3-9: DOCUMENT_LINK_SECRET signs on its own; the Clerk-derived key stays the fallback', () => {
    const fallback = documentLinkSecret({ CLERK_SECRET_KEY: 'sk_clerk' } as NodeJS.ProcessEnv);
    const dedicated = documentLinkSecret({ CLERK_SECRET_KEY: 'sk_clerk', DOCUMENT_LINK_SECRET: 'doc-secret' } as NodeJS.ProcessEnv);
    assert.ok(fallback && dedicated);
    assert.notDeepEqual(dedicated, fallback);
    assert.equal(documentLinkSecret({} as NodeJS.ProcessEnv), null);
});

test('P3-10: a superadmin without a club is refused by /manage-access and stays club-less', async () => {
    const clubsBefore = (await db.select({ id: clubs.id }).from(clubs)).length;
    const res = await call(SUPER, 'GET', '/manage-access/requests');
    assert.equal(res.status, 400);
    assert.equal(res.body.error, NO_CLUB_ERROR);
    assert.equal((await call(SUPER, 'GET', '/manage-access/invite-codes')).status, 400);
    const [row] = await db.select({ clubId: users.clubId }).from(users).where(eq(users.id, superId));
    assert.equal(row.clubId, null, 'not attached to the first club');
    assert.equal((await db.select({ id: clubs.id }).from(clubs)).length, clubsBefore, 'no club created');
});

test('P3-11: registration/complete rejects empty names, a junk phone and a junk birth date', async () => {
    const path = '/invitations/registration/complete';
    assert.equal((await call(COACH, 'POST', path, { firstName: '  ', lastName: 'Pop' })).status, 400);
    assert.equal((await call(COACH, 'POST', path, { firstName: 'Ana' })).status, 400);
    assert.equal((await call(COACH, 'POST', path, { firstName: 'Ana', lastName: 'Pop', phone: '<script>' })).status, 400);
    assert.equal((await call(COACH, 'POST', path, { firstName: 'Ana', lastName: 'Pop', phone: { $ne: 1 } })).status, 400);
    assert.equal((await call(COACH, 'POST', path, { firstName: 'Ana', lastName: 'Pop', dateOfBirth: 'ieri' })).status, 400);
    assert.equal((await call(COACH, 'POST', path, { firstName: 'A'.repeat(81), lastName: 'Pop' })).status, 400);
    const ok = await call(COACH, 'POST', path, { firstName: '  Ana ', lastName: 'Pop', phone: '+40 712 345 678' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const [row] = await db.select().from(users).where(eq(users.clerkUserId, 'user_coach'));
    assert.equal(row.firstName, 'Ana');
    assert.equal(row.name, 'Ana Pop');
    assert.equal(row.phone, '+40 712 345 678');
});

test('P3-12: create-admin-invite works with the console form’s { name, email, clubName }', async () => {
    const path = '/auth/superadmin/create-admin-invite';
    const res = await call(SUPER, 'POST', path, { name: 'Admin Nou', email: 'nou@a.ro', clubName: '  club   A ' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.invitation.clubId, clubA);
    assert.equal(res.body.invitation.fullName, 'Admin Nou');
    const [row] = await db.select().from(invites).where(and(eq(invites.email, 'nou@a.ro'), isNull(invites.usedAt)));
    assert.equal(row?.role, 'admin');

    assert.equal((await call(SUPER, 'POST', path, { name: 'X', email: 'x@a.ro', clubName: 'Nu există' })).status, 404);
    assert.equal((await call(SUPER, 'POST', path, { email: 'y@a.ro', clubId: clubA })).status, 400, 'a name is still required');
    assert.equal((await call(ADMIN_A, 'POST', path, { name: 'X', email: 'z@a.ro', clubId: clubA })).status, 403);
});

test('P3-13: HSTS is one year with subdomains, without preload', () => {
    const headers = new Map<string, string>();
    securityHeaders({ path: '/api/teams' } as express.Request, { setHeader: (k: string, v: string) => headers.set(k, v) } as unknown as express.Response, () => undefined);
    assert.equal(headers.get('Strict-Transport-Security'), 'max-age=31536000; includeSubDomains');
});

test('P3-14: a verified token without an account row reads no club data', async () => {
    for (const path of ['/players/roster', '/teams', '/contacts', '/finance/admin/balances', '/manage-access/requests']) {
        const res = await call(NO_ROW, 'GET', path);
        // No data: a refusal, or an empty answer (the roster lists nothing
        // for a caller without a club).
        const lists = Array.isArray(res.body) ? [res.body] : Object.values(res.body ?? {}).filter(Array.isArray);
        const empty = res.status < 400 && lists.length > 0 && lists.every((list) => list.length === 0);
        assert.ok(res.status >= 400 || empty, `${path} answered ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    }
});
