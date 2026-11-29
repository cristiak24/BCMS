/**
 * Club money, read one way for every screen.
 *
 *  - getClubFeeSettings: the club's fee settings row (by `club_id`).
 *  - playerFees / clubBalances: what each player owes, from lib/feeSchedule.ts,
 *    so Plăți, Finanțe, Dashboard, Lot and team stats can no longer disagree.
 *  - collectedInRange: money that actually came in (paid rows by date).
 */
import { and, asc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import { db } from '../db';
import { attendance, events, financialSettings, playerPayments, players, playersToTeams, teams, users } from '../db/schema';
import { teamlessPlayer } from '../lib/teamlessPlayer';
import { computePlayerLedger, summarizeFees, type ComputedFee, type FeeEvent, type FeeInput, type FeeSettings, type FeeTotals, type LedgerRow } from '../lib/feeSchedule';
import { DEFAULT_PAYMENT_DUE_DAY } from '../lib/financeDefaults';
import { isPaidStatus } from '../lib/paymentLedger';

export type ClubSettingsRow = typeof financialSettings.$inferSelect;

/** The database, or an open transaction (PGlite would deadlock on a mix of both). */
export type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

const ATTENDED = new Set(['present', 'prezent', 'late']);

export function toFeeSettings(row: Pick<ClubSettingsRow, 'monthlyPlayerFee' | 'trainingLevy' | 'facilityFee' | 'paymentDueDay' | 'billingStartMonth'> | null): FeeSettings {
    return {
        monthlyPlayerFee: Number(row?.monthlyPlayerFee ?? 0) || 0,
        trainingLevy: Number(row?.trainingLevy ?? 0) || 0,
        facilityFee: Number(row?.facilityFee ?? 0) || 0,
        paymentDueDay: Number(row?.paymentDueDay ?? DEFAULT_PAYMENT_DUE_DAY) || DEFAULT_PAYMENT_DUE_DAY,
        billingStartMonth: row?.billingStartMonth ?? null,
    };
}

/** The club's settings row, created with neutral (zero) fees on first use. */
export async function getClubFeeSettings(clubId: number, exec: DbExecutor = db): Promise<ClubSettingsRow> {
    const [existing] = await exec.select().from(financialSettings).where(eq(financialSettings.clubId, clubId)).limit(1);
    if (existing) return existing;

    await exec
        .insert(financialSettings)
        .values({ clubId, monthlyPlayerFee: 0, trainingLevy: 0, facilityFee: 0, autoAdjust: 1, paymentDueDay: DEFAULT_PAYMENT_DUE_DAY })
        .onConflictDoNothing({ target: financialSettings.clubId });
    const [created] = await exec.select().from(financialSettings).where(eq(financialSettings.clubId, clubId)).limit(1);
    return created;
}

type PlayerRow = typeof players.$inferSelect;

/**
 * Monthly fees are billed only to an active player who is on at least one
 * active team of the club. A player taken off every team, or left only on a
 * deactivated team, is not billed (user decision, 2026-10-16); what they
 * already owe through club requests and events they took part in remains.
 */
function billsRecurring(player: { status: string | null }, activeTeamCount: number) {
    return String(player.status ?? 'active').trim().toLowerCase() !== 'inactive' && activeTeamCount > 0;
}

/** Fee events a player can owe: all of an active team's; only past ones of a deactivated team. */
function billableEvents(rows: FeeEvent[], teamActive: boolean, now: Date) {
    if (teamActive) return rows;
    return rows.filter((event) => event.startTime != null && new Date(event.startTime).getTime() < now.getTime());
}

function toLedgerRow(row: typeof playerPayments.$inferSelect): LedgerRow {
    return {
        id: row.id,
        status: row.status,
        feeIds: row.feeIds,
        month: row.month,
        year: row.year,
        amount: row.amount,
        description: row.description,
        date: row.date,
        createdAt: row.createdAt,
    };
}

function toFeeEvent(row: typeof events.$inferSelect): FeeEvent {
    return {
        id: row.id,
        title: row.title,
        description: row.description,
        amount: row.amount,
        status: row.status,
        type: row.type,
        startTime: row.startTime,
    };
}

/** Team ids per player (legacy players.team_id + memberships). */
async function teamIdsByPlayer(playerRows: Array<{ id: number; teamId: number | null }>, exec: DbExecutor = db) {
    const map = new Map<number, Set<number>>();
    playerRows.forEach((player) => map.set(player.id, new Set(player.teamId != null ? [player.teamId] : [])));
    const ids = playerRows.map((player) => player.id);
    if (ids.length) {
        const memberships = await exec
            .select({ playerId: playersToTeams.playerId, teamId: playersToTeams.teamId })
            .from(playersToTeams)
            .where(inArray(playersToTeams.playerId, ids));
        memberships.forEach((row) => map.get(row.playerId)?.add(row.teamId));
    }
    return map;
}

/** Fee events of the given teams, and which of the past ones each player attended. */
async function loadFeeEvents(teamIds: number[], playerIds: number[], exec: DbExecutor = db) {
    if (!teamIds.length) return { events: [] as Array<typeof events.$inferSelect>, attendedByPlayer: new Map<number, Set<number>>() };
    const eventRows = await exec
        .select()
        .from(events)
        .where(and(inArray(events.teamId, teamIds), sql`${events.amount} > 0`));
    const attendedByPlayer = new Map<number, Set<number>>();
    const eventIds = eventRows.map((event) => event.id);
    if (eventIds.length && playerIds.length) {
        const rows = await exec
            .select({ playerId: attendance.playerId, eventId: attendance.eventId, status: attendance.status })
            .from(attendance)
            .where(and(inArray(attendance.eventId, eventIds), inArray(attendance.playerId, playerIds)));
        for (const row of rows) {
            if (row.eventId == null || !ATTENDED.has(String(row.status ?? '').trim().toLowerCase())) continue;
            const set = attendedByPlayer.get(row.playerId) ?? new Set<number>();
            set.add(row.eventId);
            attendedByPlayer.set(row.playerId, set);
        }
    }
    return { events: eventRows, attendedByPlayer };
}

export type PlayerFeeResult = {
    fees: ComputedFee[];
    totals: FeeTotals;
    /** Advance paid beyond every fee owed. */
    credit: number;
    rows: Array<typeof playerPayments.$inferSelect>;
    /** What the calculation read — planPayment() takes the same input. */
    input: FeeInput;
};

type FeePlayer = { id: number; teamId: number | null; createdAt: string | null; status: string | null };

/** One player's fees — the player's own Plăți page and desk payments. */
export async function playerFees(player: FeePlayer, clubId: number | null, now = new Date(), exec: DbExecutor = db): Promise<PlayerFeeResult> {
    const settings = clubId != null ? toFeeSettings(await getClubFeeSettings(clubId, exec)) : toFeeSettings(null);
    const teamIds = Array.from((await teamIdsByPlayer([player], exec)).get(player.id) ?? []);
    // Only this club's teams can bill the player.
    const clubTeams = teamIds.length && clubId != null
        ? await exec.select({ id: teams.id, isActive: teams.isActive }).from(teams).where(and(inArray(teams.id, teamIds), eq(teams.clubId, clubId)))
        : [];
    const clubTeamIds = clubTeams.map((row) => row.id);
    const activeTeamIds = new Set(clubTeams.filter((row) => row.isActive).map((row) => row.id));
    const loadRows = () => exec.select().from(playerPayments).where(eq(playerPayments.playerId, player.id));
    const [rows, feeEvents] = exec === db
        ? await Promise.all([loadRows(), loadFeeEvents(clubTeamIds, [player.id])])
        // A transaction runs one statement at a time.
        : [await loadRows(), await loadFeeEvents(clubTeamIds, [player.id], exec)];
    const input: FeeInput = {
        settings,
        rows: rows.map(toLedgerRow),
        events: feeEvents.events.flatMap((event) => billableEvents([toFeeEvent(event)], event.teamId != null && activeTeamIds.has(event.teamId), now)),
        attendedEventIds: feeEvents.attendedByPlayer.get(player.id) ?? new Set(),
        playerSince: player.createdAt ?? null,
        now,
        billRecurring: billsRecurring(player, activeTeamIds.size),
    };
    const { fees, credit } = computePlayerLedger(input);
    return { fees, totals: summarizeFees(fees), credit, rows, input };
}

export type ClubPlayer = {
    player: PlayerRow;
    teamIds: number[];
    teamName: string | null;
    /** The player's teams that are active (none → no monthly fees). */
    activeTeamIds: number[];
};

/**
 * Players on the club's books: on one of its teams, or (club-wide view only)
 * linked by email to one of its accounts while on no team yet. Inactive
 * players stay in — an archived player can still owe money.
 */
/** Club-level rows a caller already read in the same request (the roster does). */
export type ClubPreload = {
    clubTeams?: Array<{ id: number; name: string; isActive: boolean | null }>;
    /** Trimmed, lower-cased emails of the club's accounts. */
    clubEmails?: string[];
};

export async function clubPlayers(clubId: number, teamId: number | null = null, preload: ClubPreload = {}): Promise<ClubPlayer[]> {
    const teamRows = preload.clubTeams
        ?? await db.select({ id: teams.id, name: teams.name, isActive: teams.isActive }).from(teams).where(eq(teams.clubId, clubId));
    const scopedTeams = teamId != null ? teamRows.filter((team) => team.id === teamId) : teamRows;
    const teamName = new Map(scopedTeams.map((team) => [team.id, team.name]));
    const teamIds = scopedTeams.map((team) => team.id);

    // One query (Val 4): on a team (legacy column or membership) or — club-wide
    // only — linked by email while on no team. It used to be three.
    const conditions = [];
    if (teamIds.length) {
        conditions.push(
            inArray(players.teamId, teamIds),
            inArray(players.id, db.select({ id: playersToTeams.playerId }).from(playersToTeams).where(inArray(playersToTeams.teamId, teamIds))),
        );
    }
    if (teamId == null) {
        const emails = preload.clubEmails
            ?? (await db.select({ email: users.email }).from(users).where(eq(users.clubId, clubId)))
                .map((user) => user.email.trim().toLowerCase())
                .filter(Boolean);
        // Only players on no team: another club's player is never ours (lib/teamlessPlayer.ts).
        if (emails.length) conditions.push(and(inArray(sql<string>`lower(trim(${players.email}))`, emails), teamlessPlayer)!);
    }
    const byId = new Map<number, PlayerRow>();
    if (conditions.length) {
        const rows = await db.select().from(players).where(or(...conditions)).orderBy(asc(players.id));
        rows.forEach((player) => byId.set(player.id, player));
    }

    const teamsOf = await teamIdsByPlayer(Array.from(byId.values()));
    const clubTeamSet = new Set(teamRows.map((team) => team.id));
    const activeTeamSet = new Set(teamRows.filter((team) => team.isActive).map((team) => team.id));
    return Array.from(byId.values()).map((player) => {
        const ids = Array.from(teamsOf.get(player.id) ?? []).filter((id) => clubTeamSet.has(id));
        const scoped = ids.find((id) => teamName.has(id));
        return {
            player,
            teamIds: ids,
            teamName: scoped != null ? teamName.get(scoped) ?? null : null,
            activeTeamIds: ids.filter((id) => activeTeamSet.has(id)),
        };
    });
}

export type PlayerBalance = {
    playerId: number;
    playerName: string;
    teamName: string | null;
    status: string;
    fees: ComputedFee[];
    /** Advance paid beyond every fee owed. */
    credit: number;
} & FeeTotals;

export function playerDisplayName(player: Pick<PlayerRow, 'name' | 'firstName' | 'lastName' | 'email'>) {
    const parts = `${player.firstName ?? ''} ${player.lastName ?? ''}`.trim();
    return parts || player.name || player.email || 'Jucător';
}

type BalancesOptions = { teamId?: number | null; now?: Date; preload?: ClubPreload };

/*
 * Lot and Finanțe each ask for the same balances twice at once (the page and
 * its summary), and the calculation is the heaviest read of the API. One
 * computation per club (and team) is shared while it runs and for a couple of
 * seconds after. Any write request drops it (middleware/balancesInvalidation.ts,
 * at its start and when it finishes), so a screen reloaded after a payment,
 * an edit or a new event never gets the old numbers.
 */
const BALANCES_SHARE_MS = 2_000;
let balancesGeneration = 0;
const sharedBalances = new Map<string, { generation: number; expiresAt: number; promise: Promise<PlayerBalance[]> }>();

/** Forget every shared balances result (a write happened). */
export function invalidateClubBalances() {
    balancesGeneration += 1;
    sharedBalances.clear();
}

/** What every player of the club (or of one team) owes, in one pass. */
export async function clubBalances(clubId: number, options: BalancesOptions = {}): Promise<PlayerBalance[]> {
    // A caller asking about another moment (tests, previews) gets its own run.
    const startedAt = Date.now();
    if (options.now && Math.abs(options.now.getTime() - startedAt) > 1_000) return computeClubBalances(clubId, options);

    const key = `${clubId}|${options.teamId ?? ''}`;
    let entry = sharedBalances.get(key);
    if (!entry || entry.generation !== balancesGeneration || entry.expiresAt <= startedAt) {
        const promise = computeClubBalances(clubId, options);
        entry = { generation: balancesGeneration, expiresAt: startedAt + BALANCES_SHARE_MS, promise };
        sharedBalances.set(key, entry);
        promise.catch(() => {
            if (sharedBalances.get(key)?.promise === promise) sharedBalances.delete(key);
        });
    }
    // Callers sort and filter what they get: each gets its own copy.
    return structuredClone(await entry.promise);
}

async function computeClubBalances(clubId: number, options: BalancesOptions): Promise<PlayerBalance[]> {
    const now = options.now ?? new Date();
    const roster = await clubPlayers(clubId, options.teamId ?? null, options.preload);
    if (!roster.length) return [];
    const playerIds = roster.map((entry) => entry.player.id);
    const allTeamIds = Array.from(new Set(roster.flatMap((entry) => entry.teamIds)));

    const [settingsRow, paymentRows, feeEvents] = await Promise.all([
        getClubFeeSettings(clubId),
        db.select().from(playerPayments).where(inArray(playerPayments.playerId, playerIds)),
        loadFeeEvents(allTeamIds, playerIds),
    ]);
    const settings = toFeeSettings(settingsRow);
    const rowsByPlayer = new Map<number, LedgerRow[]>();
    paymentRows.forEach((row) => {
        const list = rowsByPlayer.get(row.playerId) ?? [];
        list.push(toLedgerRow(row));
        rowsByPlayer.set(row.playerId, list);
    });
    const eventsByTeam = new Map<number, FeeEvent[]>();
    feeEvents.events.forEach((event) => {
        if (event.teamId == null) return;
        const list = eventsByTeam.get(event.teamId) ?? [];
        list.push(toFeeEvent(event));
        eventsByTeam.set(event.teamId, list);
    });

    return roster.map(({ player, teamIds, teamName, activeTeamIds }) => {
        const active = new Set(activeTeamIds);
        const playerEvents = new Map<number, FeeEvent>();
        teamIds.forEach((id) => billableEvents(eventsByTeam.get(id) ?? [], active.has(id), now).forEach((event) => playerEvents.set(event.id, event)));
        const { fees, credit } = computePlayerLedger({
            settings,
            rows: rowsByPlayer.get(player.id) ?? [],
            events: Array.from(playerEvents.values()),
            attendedEventIds: feeEvents.attendedByPlayer.get(player.id) ?? new Set(),
            playerSince: player.createdAt ?? null,
            now,
            billRecurring: billsRecurring(player, active.size),
        });
        return {
            playerId: player.id,
            playerName: playerDisplayName(player),
            teamName,
            status: player.status ?? 'active',
            fees,
            credit,
            ...summarizeFees(fees),
        };
    });
}

/** Money received between two dates (paid rows, by payment date). */
export async function collectedInRange(playerIds: number[], start: Date, end: Date) {
    if (!playerIds.length) return 0;
    const rows = await db
        .select({ amount: playerPayments.amount, status: playerPayments.status })
        .from(playerPayments)
        .where(and(
            inArray(playerPayments.playerId, playerIds),
            gte(playerPayments.date, start.toISOString()),
            lte(playerPayments.date, end.toISOString()),
        ));
    return rows.filter((row) => isPaidStatus(row.status)).reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
}
