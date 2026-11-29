import { and, desc, eq, gt, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { db } from '../db';
import {
    announcementReads,
    announcementTeams,
    announcements,
    notifications,
    playerGuardians,
    players,
    playersToTeams,
    teams,
    users,
} from '../db/schema';
import { recipientsForPlayers, notifyAnnouncement } from './notifications';
import { resolveSelfPlayer, teamIdsOfPlayers, guardianChildren } from './selfPlayer';
import {
    VISIBLE_DAYS,
    familyState,
    isAdminRole,
    isStaffRole,
    previewOf,
    viewerSees,
    type ReceiptState,
    type Viewer,
} from './announcementRules';

/**
 * Announcements (Val 5) — who receives one, who sees one, and sending the
 * scheduled ones. The rules themselves are in announcementRules.ts.
 */

export type AnnouncementRow = typeof announcements.$inferSelect;

type Caller = { id: number; role: string; email?: string | null; clubId?: number | null };

/** The club's teams, for scope checks and labels. */
export async function clubTeams(clubId: number) {
    return db.select({ id: teams.id, name: teams.name, coachId: teams.coachId, isActive: teams.isActive })
        .from(teams).where(eq(teams.clubId, clubId));
}

/** The teams that make team announcements visible to this account. */
export async function viewerFor(caller: Caller, clubId: number): Promise<Viewer> {
    const role = String(caller.role);
    let teamIds: number[] = [];
    if (role === 'coach') {
        teamIds = (await clubTeams(clubId)).filter((team) => team.coachId === caller.id).map((team) => team.id);
    } else if (role === 'parent') {
        const children = await guardianChildren(caller.id);
        teamIds = await teamIdsOfPlayers(children.filter((child) => (child.status ?? 'active') !== 'inactive').map((child) => child.id));
    } else if (role === 'player') {
        const self = await resolveSelfPlayer(caller);
        if (self && (self.status ?? 'active') !== 'inactive') teamIds = await teamIdsOfPlayers([self.id]);
    }
    return { userId: caller.id, role, teamIds };
}

export async function teamsOfAnnouncements(ids: number[]) {
    const byId = new Map<number, number[]>();
    ids.forEach((id) => byId.set(id, []));
    if (!ids.length) return byId;
    const rows = await db.select().from(announcementTeams).where(inArray(announcementTeams.announcementId, ids));
    rows.forEach((row) => byId.get(row.announcementId)?.push(row.teamId));
    return byId;
}

/** Active players of the given teams (primary team or membership). */
async function playersOfTeams(teamIds: number[]) {
    if (!teamIds.length) return [];
    const [direct, members] = await Promise.all([
        db.select({ id: players.id, teamId: players.teamId, status: players.status, firstName: players.firstName, lastName: players.lastName, name: players.name, number: players.number })
            .from(players).where(inArray(players.teamId, teamIds)),
        db.select({ id: players.id, teamId: playersToTeams.teamId, status: players.status, firstName: players.firstName, lastName: players.lastName, name: players.name, number: players.number })
            .from(playersToTeams).innerJoin(players, eq(players.id, playersToTeams.playerId))
            .where(inArray(playersToTeams.teamId, teamIds)),
    ]);
    const byId = new Map<number, { id: number; name: string; number: number | null; teamIds: number[] }>();
    for (const row of [...direct, ...members]) {
        if ((row.status ?? 'active') === 'inactive' || row.teamId == null) continue;
        const name = [row.firstName, row.lastName].filter(Boolean).join(' ').trim() || row.name?.trim() || 'Jucător';
        const entry = byId.get(row.id) ?? { id: row.id, name, number: row.number ?? null, teamIds: [] };
        if (!entry.teamIds.includes(row.teamId)) entry.teamIds.push(row.teamId);
        byId.set(row.id, entry);
    }
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name, 'ro'));
}

export type AudienceFamily = { playerId: number; name: string; number: number | null; teamIds: number[]; accountIds: number[] };
export type AudiencePerson = { userId: number; name: string; role: string };

export type Audience = {
    /** One row per player (not for „Doar staff”). */
    families: AudienceFamily[];
    /** Accounts reached other than through a player: staff, members on no team. */
    people: AudiencePerson[];
    /** Every account that receives it. */
    userIds: Set<number>;
    /** A parent's child on the announcement, for the push link. */
    childOf: Map<number, number>;
};

/**
 * Who an announcement reaches, worked out now (so a family that joined later
 * is included). Only active accounts; pending and disabled ones never.
 */
export async function resolveAudience(input: { clubId: number; scope: string; audience: string; teamIds: number[] }): Promise<Audience> {
    const allTeams = await clubTeams(input.clubId);
    const teamIds = input.scope === 'club'
        ? allTeams.map((team) => team.id)
        : input.teamIds.filter((id) => allTeams.some((team) => team.id === id));

    const families: AudienceFamily[] = [];
    const childOf = new Map<number, number>();
    const candidateIds = new Set<number>();

    if (input.audience !== 'staff') {
        const roster = await playersOfTeams(teamIds);
        const playerIds = roster.map((player) => player.id);
        const [byPlayer, guardianRows] = await Promise.all([
            recipientsForPlayers(playerIds),
            playerIds.length
                ? db.select({ playerId: playerGuardians.playerId, userId: playerGuardians.userId }).from(playerGuardians).where(inArray(playerGuardians.playerId, playerIds))
                : Promise.resolve([] as Array<{ playerId: number; userId: number }>),
        ]);
        const guardiansOf = new Map<number, Set<number>>();
        guardianRows.forEach((row) => guardiansOf.set(row.playerId, (guardiansOf.get(row.playerId) ?? new Set()).add(row.userId)));
        for (const player of roster) {
            const all = Array.from(byPlayer.get(player.id) ?? []);
            const accounts = input.audience === 'parents' ? all.filter((id) => guardiansOf.get(player.id)?.has(id)) : all;
            accounts.forEach((id) => candidateIds.add(id));
            families.push({ playerId: player.id, name: player.name, number: player.number, teamIds: player.teamIds, accountIds: accounts });
        }
    }

    // Accounts reached directly: club members by role, the teams' coaches.
    const directIds = new Set<number>();
    if (input.scope === 'club') {
        const members = await db.select({ id: users.id, role: users.role }).from(users)
            .where(and(eq(users.clubId, input.clubId), eq(users.status, 'active'), ne(users.role, 'superadmin')));
        members.forEach((member) => {
            const role = String(member.role);
            const included = input.audience === 'everyone'
                || (input.audience === 'parents' && role === 'parent')
                || (input.audience === 'staff' && isStaffRole(role));
            if (included) directIds.add(member.id);
        });
    }
    allTeams.filter((team) => teamIds.includes(team.id) && team.coachId != null)
        .forEach((team) => { if (input.scope === 'teams') directIds.add(team.coachId!); });
    directIds.forEach((id) => candidateIds.add(id));

    const accounts = candidateIds.size
        ? await db.select({ id: users.id, name: users.name, role: users.role, status: users.status }).from(users)
            .where(inArray(users.id, Array.from(candidateIds)))
        : [];
    const active = new Map(accounts.filter((row) => row.status === 'active').map((row) => [row.id, row]));

    for (const family of families) {
        family.accountIds = family.accountIds.filter((id) => active.has(id));
        family.accountIds.forEach((id) => {
            if (active.get(id)?.role === 'parent' && !childOf.has(id)) childOf.set(id, family.playerId);
        });
    }
    const familyAccounts = new Set(families.flatMap((family) => family.accountIds));
    const people: AudiencePerson[] = Array.from(directIds)
        .filter((id) => active.has(id) && !familyAccounts.has(id))
        .map((id) => ({ userId: id, name: active.get(id)!.name, role: String(active.get(id)!.role) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ro'));

    const userIds = new Set<number>([...familyAccounts, ...people.map((person) => person.userId)]);
    return { families, people, userIds, childOf };
}

/** Counts for the composer: people, players, players nobody can be told about. */
export function audienceCounts(audience: Audience) {
    return {
        people: audience.userIds.size,
        players: audience.families.length,
        playersWithoutAccount: audience.families.filter((family) => !family.accountIds.length).length,
        staff: audience.people.length,
    };
}

export type Receipts = {
    families: Array<{ playerId: number; name: string; number: number | null; state: ReceiptState; by: { name: string; role: string; at: string | null } | null; accounts: number }>;
    people: Array<{ userId: number; name: string; role: string; state: ReceiptState; at: string | null }>;
    totals: { confirmed: number; opened: number; unread: number; noAccount: number; total: number };
};

/**
 * Who has read and confirmed. Families roll up per player; „Doar staff” per
 * person. `onlyPlayers` limits the families to what a coach may see.
 */
export async function receiptsFor(row: AnnouncementRow, teamIds: number[], onlyPlayers?: (family: AudienceFamily) => boolean): Promise<Receipts> {
    const audience = await resolveAudience({ clubId: row.clubId, scope: row.scope, audience: row.audience, teamIds });
    const readRows = await db.select().from(announcementReads).where(eq(announcementReads.announcementId, row.id));
    const reads = new Map(readRows.map((read) => [read.userId, read]));
    const readerIds = readRows.map((read) => read.userId);
    const readers = readerIds.length
        ? await db.select({ id: users.id, name: users.name, role: users.role }).from(users).where(inArray(users.id, readerIds))
        : [];
    const readerOf = new Map(readers.map((reader) => [reader.id, reader]));

    const families = audience.families.filter((family) => (onlyPlayers ? onlyPlayers(family) : true)).map((family) => {
        const state = familyState(family.accountIds, reads, row.requiresAck);
        // Who answered: the first to confirm, else the first to open.
        const candidates = family.accountIds.map((id) => reads.get(id)).filter(Boolean) as Array<typeof readRows[number]>;
        const best = candidates.filter((read) => read.ackedAt).sort((a, b) => String(a.ackedAt).localeCompare(String(b.ackedAt)))[0]
            ?? candidates.sort((a, b) => String(a.readAt).localeCompare(String(b.readAt)))[0];
        const reader = best ? readerOf.get(best.userId) : undefined;
        return {
            playerId: family.playerId,
            name: family.name,
            number: family.number,
            state,
            by: reader ? { name: reader.name, role: String(reader.role), at: String(best!.ackedAt ?? best!.readAt) } : null,
            accounts: family.accountIds.length,
        };
    });
    const people = row.audience === 'staff' ? audience.people.map((person) => {
        const read = reads.get(person.userId);
        const state: ReceiptState = familyState([person.userId], reads, row.requiresAck);
        return { ...person, state, at: read ? String(read.ackedAt ?? read.readAt) : null };
    }) : [];

    const states = row.audience === 'staff' ? people.map((person) => person.state) : families.map((family) => family.state);
    return {
        families,
        people,
        totals: {
            confirmed: states.filter((state) => state === 'confirmed').length,
            opened: states.filter((state) => state === 'opened').length,
            unread: states.filter((state) => state === 'unread').length,
            noAccount: states.filter((state) => state === 'no_account').length,
            total: states.length,
        },
    };
}

/**
 * Accounts still to remind: every account of a family nobody confirmed for,
 * every staff member who did not confirm. Never the author.
 */
export async function unconfirmedRecipients(row: AnnouncementRow, teamIds: number[]) {
    const audience = await resolveAudience({ clubId: row.clubId, scope: row.scope, audience: row.audience, teamIds });
    const acked = new Set((await db.select({ userId: announcementReads.userId }).from(announcementReads)
        .where(and(eq(announcementReads.announcementId, row.id), sql`${announcementReads.ackedAt} is not null`)))
        .map((read) => read.userId));
    const out = new Map<number, number | null>();
    for (const family of audience.families) {
        if (family.accountIds.some((id) => acked.has(id))) continue;
        family.accountIds.forEach((id) => { if (!out.has(id)) out.set(id, audience.childOf.get(id) ?? null); });
    }
    audience.people.forEach((person) => { if (!acked.has(person.userId) && !out.has(person.userId)) out.set(person.userId, null); });
    if (row.authorUserId != null) out.delete(row.authorUserId);
    return Array.from(out, ([userId, childId]) => ({ userId, childId }));
}

/**
 * The announcements of a club a caller may see, newest first with pinned ones
 * on top. Members get sent ones from the last 90 days plus pinned ones;
 * authors and admins also their scheduled ones.
 */
export async function visibleAnnouncements(caller: Caller, clubId: number, now: Date = new Date()) {
    const viewer = await viewerFor(caller, clubId);
    const since = new Date(now.getTime() - VISIBLE_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const nowIso = now.toISOString();
    const rows = await db.select().from(announcements)
        .where(and(
            eq(announcements.clubId, clubId),
            isNull(announcements.deletedAt),
            or(gt(announcements.sendAt, since), gt(announcements.pinnedUntil, nowIso)),
        ))
        .orderBy(desc(announcements.sendAt), desc(announcements.id));
    const teamsOf = await teamsOfAnnouncements(rows.map((row) => row.id));
    const visible = rows.filter((row) => viewerSees({ ...row, teamIds: teamsOf.get(row.id) ?? [] }, viewer, now));
    return { viewer, rows: visible, teamsOf };
}

/** One announcement, if the caller may see it (and it isn't withdrawn). */
export async function visibleAnnouncement(caller: Caller, clubId: number, id: number, now: Date = new Date()) {
    const [row] = await db.select().from(announcements)
        .where(and(eq(announcements.id, id), eq(announcements.clubId, clubId), isNull(announcements.deletedAt))).limit(1);
    if (!row) return null;
    const viewer = await viewerFor(caller, clubId);
    const teamIds = (await teamsOfAnnouncements([row.id])).get(row.id) ?? [];
    if (!viewerSees({ ...row, teamIds }, viewer, now)) return null;
    return { row, teamIds, viewer };
}

/** Marks read (and its notices); idempotent. */
export async function markRead(announcementId: number, userId: number, ack: boolean) {
    const now = new Date().toISOString();
    const insert = db.insert(announcementReads).values({ announcementId, userId, readAt: now, ackedAt: ack ? now : null });
    if (ack) {
        // The first confirmation stays; the first read time too.
        await insert.onConflictDoUpdate({
            target: [announcementReads.announcementId, announcementReads.userId],
            set: { ackedAt: sql`coalesce(${announcementReads.ackedAt}, ${now}::timestamp)` },
        });
    } else {
        await insert.onConflictDoNothing();
    }
    await db.update(notifications).set({ isRead: true })
        .where(and(eq(notifications.userId, userId), eq(notifications.announcementId, announcementId), eq(notifications.isRead, false)));
    const [read] = await db.select().from(announcementReads)
        .where(and(eq(announcementReads.announcementId, announcementId), eq(announcementReads.userId, userId))).limit(1);
    return read;
}

/** Sends the notices of one announcement whose time has come. */
async function sendNotices(row: AnnouncementRow) {
    const teamIds = (await teamsOfAnnouncements([row.id])).get(row.id) ?? [];
    const audience = await resolveAudience({ clubId: row.clubId, scope: row.scope, audience: row.audience, teamIds });
    const recipients = Array.from(audience.userIds)
        .filter((id) => id !== row.authorUserId)
        .map((userId) => ({ userId, childId: audience.childOf.get(userId) ?? null }));
    return notifyAnnouncement({ announcementId: row.id, type: 'announcement', title: row.title, message: previewOf(row.body), recipients });
}

let running: Promise<number> | null = null;

/**
 * Sends every announcement whose time has come, each exactly once: the row
 * is claimed by setting sent_at in the same UPDATE that finds it, so two
 * servers (or two requests) can't both send it. Never throws.
 */
export function dispatchDueAnnouncements(now: Date = new Date()): Promise<number> {
    // One run at a time; a call during a run waits for it, then looks again
    // (an announcement created meanwhile isn't left for the next tick).
    if (running) return running.then(() => dispatchDueAnnouncements(now));
    running = (async () => {
        try {
            const nowIso = now.toISOString();
            const due = await db.update(announcements)
                .set({ sentAt: nowIso })
                .where(and(isNull(announcements.sentAt), isNull(announcements.deletedAt), lte(announcements.sendAt, nowIso)))
                .returning();
            let sent = 0;
            for (const row of due) {
                try {
                    sent += await sendNotices(row);
                } catch (error) {
                    console.error('[announcements] sending failed for', row.id, error);
                }
            }
            return sent;
        } catch (error) {
            console.error('[announcements] dispatch failed:', error);
            return 0;
        } finally {
            running = null;
        }
    })();
    return running;
}

const DISPATCH_INTERVAL_MS = 5 * 60 * 1000;

/** At start-up and every 5 minutes while the server is awake. */
export function startAnnouncementDispatcher() {
    void dispatchDueAnnouncements();
    const timer = setInterval(() => { void dispatchDueAnnouncements(); }, DISPATCH_INTERVAL_MS);
    timer.unref?.();
    return timer;
}

/** For the list and the home card: is this caller an author here? */
export function writesAnnouncements(role: unknown) {
    return isAdminRole(role) || role === 'coach';
}
