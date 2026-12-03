import { Router, type Response } from 'express';
import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { db } from '../db';
import {
    eventLogistics,
    eventResponses,
    eventRides,
    eventTaskSignups,
    eventTasks,
    eventTransport,
    events,
    playerGuardians,
    players,
    playersToTeams,
    teams,
    users,
} from '../db/schema';
import { authenticate, type AuthenticatedRequest } from '../middleware/auth';
import { toDate, toIso } from '../lib/dateUtils';
import { coachManagesEvent, coachReadsEvent } from '../lib/coachScope';
import { resolveSelfPlayer } from '../lib/selfPlayer';
import { notifyTransport } from '../lib/notifications';
import { auditRequest } from '../services/auditService';
import {
    LOGISTICS_CLOSED_MESSAGE,
    MAX_RIDES_PER_EVENT,
    MAX_TASKS_PER_EVENT,
    TRANSPORT_REMINDER_COOLDOWN_MS,
    TRANSPORT_TERMS,
    countTransport,
    firstNameOf,
    initials,
    logisticsOpen,
    needsTransport,
    parseChoice,
    parseRideInput,
    parseTaskInput,
    seatsFit,
    type TransportMode,
} from '../lib/logisticsRules';

/**
 * Deplasări (Val 6) — lib/logisticsRules.ts has the rules.
 *
 *  GET    /events/:eventId              staff who read the event; families of its team
 *  PUT    /events/:eventId/transport    staff who manage it: open/close the transport list
 *  POST   /events/:eventId/remind       staff who manage it: families still without transport
 *  POST   /events/:eventId/rides        a parent on the team (one car), staff who manage it
 *  PUT    /rides/:rideId                the driver, staff who manage the event
 *  DELETE /rides/:rideId                the driver, staff who manage the event
 *  PUT    /events/:eventId/choice       a family for its own children; staff for any player
 *  DELETE /rides/:rideId/passengers/:playerId   the driver, staff who manage the event
 *  POST   /events/:eventId/tasks        staff who manage it
 *  DELETE /tasks/:taskId                staff who manage it
 *  PUT    /tasks/:taskId/signup         a parent on the team
 *
 * Accountants and club staff accounts get 403: they don't read events either.
 */

const router = Router();
router.use(authenticate);

type EventRow = typeof events.$inferSelect;
type TeamRow = typeof teams.$inferSelect;
type PlayerRow = typeof players.$inferSelect;

type Viewer =
    | { kind: 'staff'; manages: boolean }
    | { kind: 'family'; children: PlayerRow[] };

type Context = { event: EventRow; team: TeamRow; viewer: Viewer };

function playerName(player: { firstName: string | null; lastName: string | null; name?: string | null }) {
    return [player.firstName, player.lastName].filter(Boolean).join(' ').trim() || player.name?.trim() || 'Jucător';
}

function positiveId(value: unknown) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function isActive(player: PlayerRow) {
    return (player.status ?? 'active') !== 'inactive';
}

/** Active players of a team (primary team or membership), by name. */
async function teamRoster(teamId: number) {
    const [direct, members] = await Promise.all([
        db.select().from(players).where(eq(players.teamId, teamId)),
        db.select({ player: players }).from(playersToTeams)
            .innerJoin(players, eq(players.id, playersToTeams.playerId))
            .where(eq(playersToTeams.teamId, teamId)),
    ]);
    const byId = new Map<number, PlayerRow>();
    [...direct, ...members.map((row) => row.player)].forEach((player) => { if (isActive(player)) byId.set(player.id, player); });
    return Array.from(byId.values()).sort((a, b) => playerName(a).localeCompare(playerName(b), 'ro'));
}

/** The caller's own children (a parent) or own record (a player) on this team. */
async function familyOnTeam(req: AuthenticatedRequest, teamId: number) {
    const role = req.user?.role;
    let candidates: PlayerRow[] = [];
    if (role === 'parent') {
        candidates = await db.select({ player: players }).from(playerGuardians)
            .innerJoin(players, eq(players.id, playerGuardians.playerId))
            .where(eq(playerGuardians.userId, Number(req.user!.id)))
            .orderBy(asc(playerGuardians.id))
            .then((rows) => rows.map((row) => row.player));
    } else if (role === 'player') {
        const self = await resolveSelfPlayer(req.user);
        candidates = self ? [self] : [];
    }
    candidates = candidates.filter(isActive);
    if (!candidates.length) return [];
    const ids = candidates.map((player) => player.id);
    const memberships = await db.select({ playerId: playersToTeams.playerId }).from(playersToTeams)
        .where(and(inArray(playersToTeams.playerId, ids), eq(playersToTeams.teamId, teamId)));
    const members = new Set(memberships.map((row) => row.playerId));
    return candidates.filter((player) => player.teamId === teamId || members.has(player.id));
}

/** The event, its team in the caller's club, and what the caller is to it. */
async function loadContext(req: AuthenticatedRequest, rawId: unknown): Promise<{ status: number; error: string } | { status: 200; ctx: Context }> {
    const eventId = positiveId(rawId);
    if (!eventId) return { status: 400, error: 'Eveniment invalid.' };
    const [event] = await db.select().from(events).where(eq(events.id, eventId)).limit(1);
    if (!event) return { status: 404, error: 'Evenimentul nu mai există.' };
    if (event.teamId == null) return { status: 403, error: 'Acces interzis.' };
    const [team] = await db.select().from(teams).where(eq(teams.id, event.teamId)).limit(1);
    const role = req.user?.role;
    const clubId = req.user?.clubId == null ? null : Number(req.user.clubId);
    if (!team || (role !== 'superadmin' && (clubId == null || team.clubId !== clubId))) {
        return { status: 403, error: 'Acces interzis.' };
    }
    if (role === 'admin' || role === 'superadmin') return { status: 200, ctx: { event, team, viewer: { kind: 'staff', manages: true } } };
    if (role === 'coach') {
        if (!coachReadsEvent(team.coachId, event.coachId, req.user?.id)) {
            return { status: 403, error: 'Poți vedea deplasarea doar la echipele pe care le antrenezi.' };
        }
        return { status: 200, ctx: { event, team, viewer: { kind: 'staff', manages: coachManagesEvent(team.coachId, event.coachId, req.user?.id) } } };
    }
    if (role === 'parent' || role === 'player') {
        const children = await familyOnTeam(req, team.id);
        if (!children.length) return { status: 403, error: 'Acces interzis.' };
        return { status: 200, ctx: { event, team, viewer: { kind: 'family', children } } };
    }
    return { status: 403, error: 'Acces interzis.' };
}

async function contextOr(req: AuthenticatedRequest, res: Response, rawId: unknown) {
    const loaded = await loadContext(req, rawId);
    if (loaded.status !== 200 || !('ctx' in loaded)) {
        res.status(loaded.status).json({ error: (loaded as { error: string }).error });
        return null;
    }
    return loaded.ctx;
}

function manages(ctx: Context) {
    return ctx.viewer.kind === 'staff' && ctx.viewer.manages;
}

async function logisticsRow(eventId: number) {
    const [row] = await db.select().from(eventLogistics).where(eq(eventLogistics.eventId, eventId)).limit(1);
    return row ?? null;
}

function fail(res: Response, error: unknown, where: string) {
    console.error(`[logistics] ${where} failed:`, error);
    if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
}

/** Signals a refusal from inside a transaction (rolled back, then answered). */
class Refusal extends Error {
    constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}

// ── Read ────────────────────────────────────────────────────────────────

router.get('/events/:eventId', async (req: AuthenticatedRequest, res) => {
    try {
        const ctx = await contextOr(req, res, req.params.eventId);
        if (!ctx) return;
        const { event, team, viewer } = ctx;
        const userId = Number(req.user!.id);
        const isStaff = viewer.kind === 'staff';
        const logistics = await logisticsRow(event.id);
        const transportOpen = Boolean(logistics?.transportOpen);
        const showTransport = transportOpen || isStaff;

        const [rides, choices, tasks, signups] = await Promise.all([
            showTransport
                ? db.select({ ride: eventRides, driverName: users.name, driverPhone: users.phone }).from(eventRides)
                    .innerJoin(users, eq(users.id, eventRides.driverUserId))
                    .where(eq(eventRides.eventId, event.id))
                    .orderBy(asc(eventRides.createdAt), asc(eventRides.id))
                : [],
            showTransport
                ? db.select({ row: eventTransport, player: players, setByName: users.name, setByPhone: users.phone }).from(eventTransport)
                    .innerJoin(players, eq(players.id, eventTransport.playerId))
                    .leftJoin(users, eq(users.id, eventTransport.setBy))
                    .where(eq(eventTransport.eventId, event.id))
                : [],
            db.select().from(eventTasks).where(eq(eventTasks.eventId, event.id)).orderBy(asc(eventTasks.id)),
            db.select({ taskId: eventTaskSignups.taskId, userId: eventTaskSignups.userId, name: users.name, phone: users.phone, createdAt: eventTaskSignups.createdAt })
                .from(eventTaskSignups)
                .innerJoin(eventTasks, eq(eventTasks.id, eventTaskSignups.taskId))
                .innerJoin(users, eq(users.id, eventTaskSignups.userId))
                .where(eq(eventTasks.eventId, event.id))
                .orderBy(asc(eventTaskSignups.createdAt)),
        ]);

        const myChildIds = new Set(viewer.kind === 'family' ? viewer.children.map((child) => child.id) : []);
        const myRideIds = new Set(choices.filter((choice) => myChildIds.has(choice.row.playerId) && choice.row.rideId != null).map((choice) => choice.row.rideId!));

        const rideRows = rides.map(({ ride, driverName, driverPhone }) => {
            const mine = ride.driverUserId === userId;
            const inside = choices.filter((choice) => choice.row.rideId === ride.id);
            // Phone numbers only between a driver and the families in the car (and staff).
            const sharesPhone = isStaff || mine || myRideIds.has(ride.id);
            return {
                id: ride.id,
                label: ride.label,
                seats: ride.seats,
                taken: inside.length,
                departurePlace: ride.departurePlace,
                departureAt: toIso(ride.departureAt),
                note: ride.note,
                mine,
                driverName,
                driverPhone: sharesPhone ? driverPhone ?? null : null,
                canEdit: mine || manages(ctx),
                passengers: inside
                    .sort((a, b) => playerName(a.player).localeCompare(playerName(b.player), 'ro'))
                    .map((choice) => {
                        const own = myChildIds.has(choice.row.playerId);
                        const named = isStaff || mine || own;
                        return {
                            playerId: choice.row.playerId,
                            name: named ? playerName(choice.player) : initials(choice.player.firstName, choice.player.lastName, choice.player.name),
                            mine: own,
                            // The driver and staff can reach whoever booked the seat.
                            bookedByName: isStaff || mine ? choice.setByName ?? null : null,
                            bookedByPhone: isStaff || mine ? choice.setByPhone ?? null : null,
                        };
                    }),
            };
        });

        const choiceOf = new Map(choices.map((choice) => [choice.row.playerId, choice.row]));
        const modeOf = (playerId: number): { mode: TransportMode; rideId: number | null } => {
            const row = choiceOf.get(playerId);
            if (!row) return { mode: 'none', rideId: null };
            return row.rideId == null ? { mode: 'own', rideId: null } : { mode: 'ride', rideId: row.rideId };
        };

        let family = null;
        let staff = null;
        if (viewer.kind === 'family') {
            const answers = await db.select({ playerId: eventResponses.playerId, status: eventResponses.status }).from(eventResponses)
                .where(and(eq(eventResponses.eventId, event.id), inArray(eventResponses.playerId, viewer.children.map((child) => child.id))));
            const answerOf = new Map(answers.map((row) => [row.playerId, row.status]));
            family = {
                canOffer: req.user?.role === 'parent' && transportOpen && !rides.some(({ ride }) => ride.driverUserId === userId),
                canVolunteer: req.user?.role === 'parent',
                children: viewer.children.map((child) => ({
                    playerId: child.id,
                    name: playerName(child),
                    firstName: child.firstName ?? playerName(child).split(' ')[0],
                    response: answerOf.get(child.id) ?? null,
                    ...modeOf(child.id),
                })),
            };
        } else {
            const roster = await teamRoster(team.id);
            const ids = roster.map((player) => player.id);
            const answers = ids.length
                ? await db.select({ playerId: eventResponses.playerId, status: eventResponses.status }).from(eventResponses)
                    .where(and(eq(eventResponses.eventId, event.id), inArray(eventResponses.playerId, ids)))
                : [];
            const answerOf = new Map(answers.map((row) => [row.playerId, row.status]));
            const rows = roster.map((player) => ({
                playerId: player.id,
                name: playerName(player),
                number: player.number ?? null,
                response: answerOf.get(player.id) ?? null,
                ...modeOf(player.id),
            }));
            staff = {
                canManage: viewer.manages,
                lastRemindedAt: toIso(logistics?.lastRemindedAt),
                counts: countTransport(rows),
                players: rows,
            };
        }

        const signupsOf = (taskId: number) => signups.filter((row) => row.taskId === taskId);
        res.json({
            event: {
                id: event.id,
                title: event.title,
                type: event.type,
                startTime: toIso(event.startTime),
                endTime: toIso(event.endTime),
                location: event.location,
                status: event.status,
                teamId: team.id,
                teamName: team.name,
            },
            open: logisticsOpen(event),
            transportOpen,
            terms: TRANSPORT_TERMS,
            canManage: manages(ctx),
            rides: rideRows,
            family,
            staff,
            tasks: tasks.map((task) => {
                const people = signupsOf(task.id);
                return {
                    id: task.id,
                    title: task.title,
                    slots: task.slots,
                    filled: people.length,
                    mine: people.some((row) => row.userId === userId),
                    volunteers: people.map((row) => ({
                        name: isStaff ? row.name : firstNameOf(row.name),
                        phone: isStaff ? row.phone ?? null : null,
                        mine: row.userId === userId,
                    })),
                };
            }),
        });
    } catch (error) {
        fail(res, error, 'read');
    }
});

// ── Staff: open the list, remind ────────────────────────────────────────

router.put('/events/:eventId/transport', async (req: AuthenticatedRequest, res) => {
    try {
        const ctx = await contextOr(req, res, req.params.eventId);
        if (!ctx) return;
        if (!manages(ctx)) return res.status(403).json({ error: 'Doar antrenorul echipei sau adminul pornește transportul.' });
        if (typeof req.body?.open !== 'boolean') return res.status(400).json({ error: 'Spune dacă transportul e deschis.' });
        if (!logisticsOpen(ctx.event)) return res.status(409).json({ error: LOGISTICS_CLOSED_MESSAGE, errorCode: 'LOGISTICS_CLOSED' });
        const open: boolean = req.body.open;
        const previous = await logisticsRow(ctx.event.id);
        const now = new Date().toISOString();
        const firstOpen = open && !previous?.openedAt;
        await db.insert(eventLogistics)
            .values({ eventId: ctx.event.id, transportOpen: open, openedBy: open ? Number(req.user!.id) : null, openedAt: open ? now : null, updatedAt: now })
            .onConflictDoUpdate({
                target: eventLogistics.eventId,
                set: { transportOpen: open, updatedAt: now, ...(firstOpen ? { openedBy: Number(req.user!.id), openedAt: now } : {}) },
            });
        let notified = 0;
        // Families hear about it once, the first time the list opens.
        if (firstOpen) {
            const roster = await teamRoster(ctx.team.id);
            notified = await notifyTransport({
                type: 'transport_open',
                playerIds: roster.map((player) => player.id),
                eventId: ctx.event.id,
                title: ctx.event.title,
                startTime: String(ctx.event.startTime),
            });
        }
        await auditRequest(req, {
            action: open ? 'event.transport_opened' : 'event.transport_closed',
            entityType: 'event',
            entityId: ctx.event.id,
            clubId: ctx.team.clubId ?? null,
            metadata: { notified },
        });
        res.json({ transportOpen: open, notified });
    } catch (error) {
        fail(res, error, 'transport toggle');
    }
});

router.post('/events/:eventId/remind', async (req: AuthenticatedRequest, res) => {
    try {
        const ctx = await contextOr(req, res, req.params.eventId);
        if (!ctx) return;
        if (!manages(ctx)) return res.status(403).json({ error: 'Poți trimite amintiri doar la echipele pe care le antrenezi.' });
        if (!logisticsOpen(ctx.event)) return res.status(409).json({ error: LOGISTICS_CLOSED_MESSAGE, errorCode: 'LOGISTICS_CLOSED' });
        const logistics = await logisticsRow(ctx.event.id);
        if (!logistics?.transportOpen) return res.status(409).json({ error: 'Pornește întâi transportul pentru acest eveniment.' });
        const last = toDate(logistics.lastRemindedAt);
        if (last && Date.now() - last.getTime() < TRANSPORT_REMINDER_COOLDOWN_MS) {
            const nextAt = new Date(last.getTime() + TRANSPORT_REMINDER_COOLDOWN_MS);
            const time = new Intl.DateTimeFormat('ro-RO', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' });
            return res.status(429).json({
                error: `O amintire a plecat deja la ${time.format(last)}. Următoarea se poate trimite după ${time.format(nextAt)}.`,
                errorCode: 'REMINDER_COOLDOWN',
                nextAt: nextAt.toISOString(),
            });
        }
        const roster = await teamRoster(ctx.team.id);
        const ids = roster.map((player) => player.id);
        const [answers, choices] = ids.length
            ? await Promise.all([
                db.select({ playerId: eventResponses.playerId, status: eventResponses.status }).from(eventResponses)
                    .where(and(eq(eventResponses.eventId, ctx.event.id), inArray(eventResponses.playerId, ids))),
                db.select({ playerId: eventTransport.playerId }).from(eventTransport).where(eq(eventTransport.eventId, ctx.event.id)),
            ])
            : [[], []];
        const answerOf = new Map(answers.map((row) => [row.playerId, row.status]));
        const set = new Set(choices.map((row) => row.playerId));
        const pending = ids.filter((id) => needsTransport({ response: answerOf.get(id) ?? null, mode: set.has(id) ? 'own' : 'none' }));
        if (!pending.length) return res.json({ players: 0, notifications: 0 });
        const sent = await notifyTransport({
            type: 'transport_reminder',
            playerIds: pending,
            eventId: ctx.event.id,
            title: ctx.event.title,
            startTime: String(ctx.event.startTime),
        });
        await db.update(eventLogistics).set({ lastRemindedAt: new Date().toISOString() }).where(eq(eventLogistics.eventId, ctx.event.id));
        await auditRequest(req, {
            action: 'event.transport_reminded',
            entityType: 'event',
            entityId: ctx.event.id,
            clubId: ctx.team.clubId ?? null,
            metadata: { players: pending.length, notifications: sent },
        });
        res.json({ players: pending.length, notifications: sent });
    } catch (error) {
        fail(res, error, 'remind');
    }
});

// ── Cars ────────────────────────────────────────────────────────────────

router.post('/events/:eventId/rides', async (req: AuthenticatedRequest, res) => {
    try {
        const ctx = await contextOr(req, res, req.params.eventId);
        if (!ctx) return;
        const isParent = ctx.viewer.kind === 'family' && req.user?.role === 'parent';
        if (!isParent && !manages(ctx)) return res.status(403).json({ error: 'Doar părinții din echipă și staff-ul pot oferi locuri.' });
        if (!logisticsOpen(ctx.event)) return res.status(409).json({ error: LOGISTICS_CLOSED_MESSAGE, errorCode: 'LOGISTICS_CLOSED' });
        const logistics = await logisticsRow(ctx.event.id);
        if (!logistics?.transportOpen) return res.status(409).json({ error: 'Transportul nu e pornit pentru acest eveniment.' });
        const parsed = parseRideInput(req.body, ctx.event.startTime);
        if (!parsed.ok) return res.status(400).json({ error: parsed.error });

        const userId = Number(req.user!.id);
        const existing = await db.select({ id: eventRides.id, driverUserId: eventRides.driverUserId }).from(eventRides).where(eq(eventRides.eventId, ctx.event.id));
        if (existing.length >= MAX_RIDES_PER_EVENT) return res.status(409).json({ error: `Un eveniment poate avea cel mult ${MAX_RIDES_PER_EVENT} de mașini.` });
        if (isParent && existing.some((ride) => ride.driverUserId === userId)) {
            return res.status(409).json({ error: 'Ai oferit deja o mașină pentru acest eveniment. Schimbă locurile din ea.' });
        }

        // The driver's own children on the team may ride along right away.
        const bring: number[] = Array.isArray(req.body?.bring) ? req.body.bring.map(Number).filter((id: number) => Number.isInteger(id) && id > 0) : [];
        const ownIds = new Set(ctx.viewer.kind === 'family' ? ctx.viewer.children.map((child) => child.id) : []);
        const seatsFor = bring.filter((id) => ownIds.has(id));
        if (seatsFor.length > parsed.value.seats) return res.status(400).json({ error: 'Ai mai mulți copii decât locuri.' });

        const label = parsed.value.label ?? req.user?.name ?? 'Mașină';
        const now = new Date().toISOString();
        const ride = await db.transaction(async (tx) => {
            const [created] = await tx.insert(eventRides).values({
                eventId: ctx.event.id,
                clubId: Number(ctx.team.clubId),
                driverUserId: userId,
                label: label.slice(0, 80),
                seats: parsed.value.seats,
                departurePlace: parsed.value.departurePlace,
                departureAt: parsed.value.departureAt,
                note: parsed.value.note,
                createdAt: now,
                updatedAt: now,
            }).returning();
            for (const playerId of seatsFor) {
                await tx.insert(eventTransport)
                    .values({ eventId: ctx.event.id, playerId, rideId: created.id, setBy: userId, updatedAt: now })
                    .onConflictDoUpdate({ target: [eventTransport.eventId, eventTransport.playerId], set: { rideId: created.id, setBy: userId, updatedAt: now } });
            }
            return created;
        });
        res.status(201).json({ id: ride.id });
    } catch (error) {
        fail(res, error, 'ride create');
    }
});

async function loadRide(req: AuthenticatedRequest, res: Response) {
    const rideId = positiveId(req.params.rideId);
    if (!rideId) { res.status(400).json({ error: 'Mașină invalidă.' }); return null; }
    const [ride] = await db.select().from(eventRides).where(eq(eventRides.id, rideId)).limit(1);
    if (!ride) { res.status(404).json({ error: 'Mașina nu mai există.' }); return null; }
    const ctx = await contextOr(req, res, ride.eventId);
    if (!ctx) return null;
    const isDriver = ride.driverUserId === Number(req.user!.id);
    return { ride, ctx, isDriver, canEdit: isDriver || manages(ctx) };
}

router.put('/rides/:rideId', async (req: AuthenticatedRequest, res) => {
    try {
        const loaded = await loadRide(req, res);
        if (!loaded) return;
        const { ride, ctx, canEdit } = loaded;
        if (!canEdit) return res.status(403).json({ error: 'Doar șoferul și staff-ul pot schimba mașina.' });
        if (!logisticsOpen(ctx.event)) return res.status(409).json({ error: LOGISTICS_CLOSED_MESSAGE, errorCode: 'LOGISTICS_CLOSED' });
        const parsed = parseRideInput(req.body, ctx.event.startTime);
        if (!parsed.ok) return res.status(400).json({ error: parsed.error });
        const [{ value: taken }] = await db.select({ value: count() }).from(eventTransport).where(eq(eventTransport.rideId, ride.id));
        if (!seatsFit(parsed.value.seats, Number(taken))) {
            return res.status(409).json({ error: `În mașină sunt deja ${taken} copii. Scoate pe cineva înainte să reduci locurile.` });
        }
        await db.update(eventRides).set({
            label: (parsed.value.label ?? ride.label).slice(0, 80),
            seats: parsed.value.seats,
            departurePlace: parsed.value.departurePlace,
            departureAt: parsed.value.departureAt,
            note: parsed.value.note,
            updatedAt: new Date().toISOString(),
        }).where(eq(eventRides.id, ride.id));
        res.json({ id: ride.id });
    } catch (error) {
        fail(res, error, 'ride update');
    }
});

router.delete('/rides/:rideId', async (req: AuthenticatedRequest, res) => {
    try {
        const loaded = await loadRide(req, res);
        if (!loaded) return;
        const { ride, ctx, canEdit, isDriver } = loaded;
        if (!canEdit) return res.status(403).json({ error: 'Doar șoferul și staff-ul pot anula mașina.' });
        if (!logisticsOpen(ctx.event)) return res.status(409).json({ error: LOGISTICS_CLOSED_MESSAGE, errorCode: 'LOGISTICS_CLOSED' });
        const inside = await db.select({ playerId: eventTransport.playerId }).from(eventTransport).where(eq(eventTransport.rideId, ride.id));
        await db.delete(eventRides).where(eq(eventRides.id, ride.id));
        const notified = await notifyTransport({
            type: 'ride_cancelled',
            playerIds: inside.map((row) => row.playerId),
            eventId: ctx.event.id,
            title: ctx.event.title,
            startTime: String(ctx.event.startTime),
            rideLabel: ride.label,
            excludeUserIds: [Number(req.user!.id), ride.driverUserId],
        });
        if (!isDriver) {
            await auditRequest(req, {
                action: 'event.ride_deleted',
                entityType: 'event',
                entityId: ctx.event.id,
                clubId: ctx.team.clubId ?? null,
                metadata: { ride: ride.label, passengers: inside.length },
            });
        }
        res.json({ deleted: true, notified });
    } catch (error) {
        fail(res, error, 'ride delete');
    }
});

router.delete('/rides/:rideId/passengers/:playerId', async (req: AuthenticatedRequest, res) => {
    try {
        const loaded = await loadRide(req, res);
        if (!loaded) return;
        const { ride, ctx, canEdit } = loaded;
        const playerId = positiveId(req.params.playerId);
        if (!playerId) return res.status(400).json({ error: 'Jucător invalid.' });
        if (!canEdit) return res.status(403).json({ error: 'Doar șoferul și staff-ul pot scoate pe cineva din mașină.' });
        if (!logisticsOpen(ctx.event)) return res.status(409).json({ error: LOGISTICS_CLOSED_MESSAGE, errorCode: 'LOGISTICS_CLOSED' });
        const removed = await db.delete(eventTransport)
            .where(and(eq(eventTransport.rideId, ride.id), eq(eventTransport.playerId, playerId)))
            .returning({ playerId: eventTransport.playerId });
        if (!removed.length) return res.status(404).json({ error: 'Copilul nu mai e în această mașină.' });
        await notifyTransport({
            type: 'transport_removed',
            playerIds: [playerId],
            eventId: ctx.event.id,
            title: ctx.event.title,
            startTime: String(ctx.event.startTime),
            rideLabel: ride.label,
            excludeUserIds: [Number(req.user!.id)],
        });
        res.json({ removed: true });
    } catch (error) {
        fail(res, error, 'passenger remove');
    }
});

// ── A child's way there ─────────────────────────────────────────────────

router.put('/events/:eventId/choice', async (req: AuthenticatedRequest, res) => {
    try {
        const ctx = await contextOr(req, res, req.params.eventId);
        if (!ctx) return;
        const parsed = parseChoice(req.body);
        if (!parsed.ok) return res.status(400).json({ error: parsed.error });
        if (!logisticsOpen(ctx.event)) return res.status(409).json({ error: LOGISTICS_CLOSED_MESSAGE, errorCode: 'LOGISTICS_CLOSED' });
        const logistics = await logisticsRow(ctx.event.id);
        if (!logistics?.transportOpen) return res.status(409).json({ error: 'Transportul nu e pornit pentru acest eveniment.' });

        // Whose child: a family only for its own; staff who manage, any player of the team.
        let playerId: number | null = null;
        if (ctx.viewer.kind === 'family') {
            const own = ctx.viewer.children;
            playerId = parsed.value.playerId ?? (own.length === 1 ? own[0].id : null);
            if (playerId == null) return res.status(400).json({ error: 'Alege copilul.' });
            if (!own.some((child) => child.id === playerId)) return res.status(403).json({ error: 'Poți alege doar pentru copilul tău.' });
        } else {
            if (!manages(ctx)) return res.status(403).json({ error: 'Poți schimba transportul doar la echipele pe care le antrenezi.' });
            playerId = parsed.value.playerId;
            if (playerId == null) return res.status(400).json({ error: 'Alege jucătorul.' });
            const roster = await teamRoster(ctx.team.id);
            if (!roster.some((player) => player.id === playerId)) return res.status(400).json({ error: 'Jucătorul nu e în echipa evenimentului.' });
        }

        const { choice } = parsed.value;
        const userId = Number(req.user!.id);
        const now = new Date().toISOString();
        if (choice.mode === 'none') {
            await db.delete(eventTransport).where(and(eq(eventTransport.eventId, ctx.event.id), eq(eventTransport.playerId, playerId)));
            return res.json({ mode: 'none', rideId: null });
        }
        if (choice.mode === 'own') {
            await db.insert(eventTransport)
                .values({ eventId: ctx.event.id, playerId, rideId: null, setBy: userId, updatedAt: now })
                .onConflictDoUpdate({ target: [eventTransport.eventId, eventTransport.playerId], set: { rideId: null, setBy: userId, updatedAt: now } });
            return res.json({ mode: 'own', rideId: null });
        }

        // A seat: the car is locked while its seats are counted, so two
        // families can't take the last one at the same time.
        const seatPlayer = playerId;
        await db.transaction(async (tx) => {
            const [ride] = await tx.select().from(eventRides).where(eq(eventRides.id, choice.rideId)).for('update').limit(1);
            if (!ride || ride.eventId !== ctx.event.id) throw new Refusal(404, 'Mașina nu mai există.');
            const inside = await tx.select({ playerId: eventTransport.playerId }).from(eventTransport).where(eq(eventTransport.rideId, ride.id));
            if (inside.some((row) => row.playerId === seatPlayer)) return;
            if (inside.length >= ride.seats) throw new Refusal(409, 'Mașina s-a umplut între timp. Alege alta.', 'RIDE_FULL');
            await tx.insert(eventTransport)
                .values({ eventId: ctx.event.id, playerId: seatPlayer, rideId: ride.id, setBy: userId, updatedAt: now })
                .onConflictDoUpdate({ target: [eventTransport.eventId, eventTransport.playerId], set: { rideId: ride.id, setBy: userId, updatedAt: now } });
        });
        res.json({ mode: 'ride', rideId: choice.rideId });
    } catch (error) {
        if (error instanceof Refusal) return res.status(error.status).json({ error: error.message, ...(error.code ? { errorCode: error.code } : {}) });
        fail(res, error, 'choice');
    }
});

// ── Help at the match ───────────────────────────────────────────────────

router.post('/events/:eventId/tasks', async (req: AuthenticatedRequest, res) => {
    try {
        const ctx = await contextOr(req, res, req.params.eventId);
        if (!ctx) return;
        if (!manages(ctx)) return res.status(403).json({ error: 'Doar antrenorul echipei sau adminul cere ajutor.' });
        if (!logisticsOpen(ctx.event)) return res.status(409).json({ error: LOGISTICS_CLOSED_MESSAGE, errorCode: 'LOGISTICS_CLOSED' });
        const parsed = parseTaskInput(req.body);
        if (!parsed.ok) return res.status(400).json({ error: parsed.error });
        const [{ value: existing }] = await db.select({ value: count() }).from(eventTasks).where(eq(eventTasks.eventId, ctx.event.id));
        if (Number(existing) >= MAX_TASKS_PER_EVENT) return res.status(409).json({ error: `Un eveniment poate avea cel mult ${MAX_TASKS_PER_EVENT} sarcini.` });
        const [task] = await db.insert(eventTasks).values({
            eventId: ctx.event.id,
            clubId: Number(ctx.team.clubId),
            title: parsed.value.title,
            slots: parsed.value.slots,
            createdBy: Number(req.user!.id),
        }).returning();
        res.status(201).json({ id: task.id });
    } catch (error) {
        fail(res, error, 'task create');
    }
});

async function loadTask(req: AuthenticatedRequest, res: Response) {
    const taskId = positiveId(req.params.taskId);
    if (!taskId) { res.status(400).json({ error: 'Sarcină invalidă.' }); return null; }
    const [task] = await db.select().from(eventTasks).where(eq(eventTasks.id, taskId)).limit(1);
    if (!task) { res.status(404).json({ error: 'Sarcina nu mai există.' }); return null; }
    const ctx = await contextOr(req, res, task.eventId);
    if (!ctx) return null;
    return { task, ctx };
}

router.delete('/tasks/:taskId', async (req: AuthenticatedRequest, res) => {
    try {
        const loaded = await loadTask(req, res);
        if (!loaded) return;
        if (!manages(loaded.ctx)) return res.status(403).json({ error: 'Doar antrenorul echipei sau adminul șterge sarcini.' });
        await db.delete(eventTasks).where(eq(eventTasks.id, loaded.task.id));
        res.json({ deleted: true });
    } catch (error) {
        fail(res, error, 'task delete');
    }
});

router.put('/tasks/:taskId/signup', async (req: AuthenticatedRequest, res) => {
    try {
        const loaded = await loadTask(req, res);
        if (!loaded) return;
        const { task, ctx } = loaded;
        if (!(ctx.viewer.kind === 'family' && req.user?.role === 'parent')) {
            return res.status(403).json({ error: 'Se pot înscrie părinții din echipă.' });
        }
        if (typeof req.body?.on !== 'boolean') return res.status(400).json({ error: 'Spune dacă te înscrii.' });
        if (!logisticsOpen(ctx.event)) return res.status(409).json({ error: LOGISTICS_CLOSED_MESSAGE, errorCode: 'LOGISTICS_CLOSED' });
        const userId = Number(req.user!.id);
        if (!req.body.on) {
            await db.delete(eventTaskSignups).where(and(eq(eventTaskSignups.taskId, task.id), eq(eventTaskSignups.userId, userId)));
            return res.json({ on: false });
        }
        await db.transaction(async (tx) => {
            await tx.select({ id: eventTasks.id }).from(eventTasks).where(eq(eventTasks.id, task.id)).for('update');
            const people = await tx.select({ userId: eventTaskSignups.userId }).from(eventTaskSignups).where(eq(eventTaskSignups.taskId, task.id));
            if (people.some((row) => row.userId === userId)) return;
            if (people.length >= task.slots) throw new Refusal(409, 'Locurile s-au ocupat între timp.', 'TASK_FULL');
            await tx.insert(eventTaskSignups).values({ taskId: task.id, userId });
        });
        res.json({ on: true });
    } catch (error) {
        if (error instanceof Refusal) return res.status(error.status).json({ error: error.message, ...(error.code ? { errorCode: error.code } : {}) });
        fail(res, error, 'task signup');
    }
});

export default router;
