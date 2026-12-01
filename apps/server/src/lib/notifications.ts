import { db } from '../db';
import { notifications, playerGuardians, players, playersToTeams, teams, users } from '../db/schema';
import { and, eq, gte, inArray, ne, sql } from 'drizzle-orm';
import { sendNotificationEmails } from './mailer';
import { roundMoney } from './money';
import { toDate } from './dateUtils';
import { queuePush, type PushItem } from './push';

const NOTE_PREVIEW_MAX_LENGTH = 300;

function truncateNote(note: string) {
    if (note.length <= NOTE_PREVIEW_MAX_LENGTH) {
        return note;
    }
    return `${note.slice(0, NOTE_PREVIEW_MAX_LENGTH)}…`;
}

/**
 * Accounts that should hear about a player: the player's own sign-in (matched
 * by email, as everywhere else) and every linked parent. Parents used to be
 * left out entirely, so a child without an account meant nobody was told.
 */
export async function recipientsForPlayers(playerIds: number[]) {
    const byPlayer = new Map<number, Set<number>>();
    if (!playerIds.length) return byPlayer;
    playerIds.forEach((id) => byPlayer.set(id, new Set()));

    const [playerRows, guardianRows, membershipRows] = await Promise.all([
        db.select({ id: players.id, email: players.email, userId: players.userId, teamClubId: teams.clubId })
            .from(players).leftJoin(teams, eq(teams.id, players.teamId)).where(inArray(players.id, playerIds)),
        db.select({ playerId: playerGuardians.playerId, userId: playerGuardians.userId }).from(playerGuardians).where(inArray(playerGuardians.playerId, playerIds)),
        db.select({ playerId: playersToTeams.playerId, clubId: teams.clubId })
            .from(playersToTeams).innerJoin(teams, eq(teams.id, playersToTeams.teamId)).where(inArray(playersToTeams.playerId, playerIds)),
    ]);
    // The clubs each player's teams belong to.
    const clubsOf = new Map<number, Set<number>>();
    const addClub = (playerId: number, clubId: number | null) => {
        if (clubId == null) return;
        const set = clubsOf.get(playerId) ?? new Set<number>();
        set.add(Number(clubId));
        clubsOf.set(playerId, set);
    };
    playerRows.forEach((row) => addClub(row.id, row.teamClubId));
    membershipRows.forEach((row) => addClub(row.playerId, row.clubId));

    const emails = playerRows.map((row) => row.email?.trim().toLowerCase()).filter((email): email is string => Boolean(email));
    const accounts = emails.length
        ? await db.select({ id: users.id, email: users.email, clubId: users.clubId }).from(users)
            .where(and(inArray(sql<string>`lower(${users.email})`, emails), ne(users.status, 'disabled')))
        : [];
    const accountByEmail = new Map(accounts.map((account) => [account.email.trim().toLowerCase(), account]));

    playerRows.forEach((row) => {
        // The claimed account first; the email match covers records not yet claimed.
        if (row.userId != null) {
            byPlayer.get(row.id)?.add(row.userId);
            return;
        }
        const account = row.email ? accountByEmail.get(row.email.trim().toLowerCase()) : undefined;
        if (!account) return;
        // An email match counts only inside the player's own club: a member of
        // another club whose address sits on this record hears nothing about
        // it. A player on no team has no club yet (lib/teamlessPlayer.ts).
        const playerClubs = clubsOf.get(row.id);
        if (playerClubs && (account.clubId == null || !playerClubs.has(Number(account.clubId)))) return;
        byPlayer.get(row.id)?.add(account.id);
    });
    guardianRows.forEach((row) => byPlayer.get(row.playerId)?.add(row.userId));
    return byPlayer;
}

type NewNotification = {
    type: string;
    title: string;
    message: string;
    eventId?: number | null;
    playerId?: number | null;
};

type Row = typeof notifications.$inferInsert;

/**
 * Save in-app notifications and queue their push copies (Val 3B). `childOf`
 * names the child each row is about, so a parent's tap selects that child.
 */
async function insertAndPush(rows: Row[], childOf: (row: Row, index: number) => number | null | undefined = (row) => row.playerId) {
    const saved = await db.insert(notifications).values(rows).returning({ id: notifications.id });
    const items: PushItem[] = rows.map((row, index) => ({
        userId: row.userId,
        notificationId: saved[index]?.id ?? null,
        type: row.type,
        title: row.title,
        eventId: row.eventId ?? null,
        childId: childOf(row, index) ?? null,
        announcementId: row.announcementId ?? null,
    }));
    queuePush(items);
}

/** The same message by email (respecting each account's email opt-out). */
function emailRows(rows: Array<typeof notifications.$inferInsert>, path: string) {
    return sendNotificationEmails(rows.map((row) => ({
        userId: row.userId,
        subject: row.title,
        title: row.title,
        body: row.message,
        path,
    })));
}

async function notifyPlayers(playerIds: number[], build: (playerId: number) => NewNotification, emailPath?: string, excludeUserIds: number[] = []) {
    const recipients = await recipientsForPlayers(playerIds);
    const excluded = new Set(excludeUserIds);
    const rows: Array<typeof notifications.$inferInsert> = [];
    const children: number[] = [];
    const seen = new Set<string>();
    for (const [playerId, userIds] of recipients) {
        const content = build(playerId);
        for (const userId of userIds) {
            if (excluded.has(userId)) continue;
            // A parent of two children on the same team hears about one event once.
            const key = `${userId}:${content.eventId ?? ''}:${content.type}:${content.eventId ? '' : playerId}`;
            if (seen.has(key)) continue;
            seen.add(key);
            rows.push({ userId, ...content });
            children.push(playerId);
        }
    }
    if (rows.length) {
        await insertAndPush(rows, (_row, index) => children[index]);
        if (emailPath) await emailRows(rows, emailPath);
    }
    return rows.length;
}

/** Coach feedback on a session — to the player and their parents. */
export async function createFeedbackNotification({
    playerId,
    eventId,
    eventTitle,
    note,
}: {
    playerId: number;
    eventId: number;
    eventTitle: string;
    note: string;
}) {
    await notifyPlayers([playerId], () => ({
        type: 'player_feedback',
        title: 'Feedback nou',
        message: `Feedback la „${eventTitle}”: ${truncateNote(note)}`,
        eventId,
        playerId,
    }));
}

async function teamPlayerIds(teamId: number) {
    const [direct, members] = await Promise.all([
        db.select({ id: players.id, status: players.status }).from(players).where(eq(players.teamId, teamId)),
        db.select({ id: players.id, status: players.status }).from(playersToTeams).innerJoin(players, eq(players.id, playersToTeams.playerId)).where(eq(playersToTeams.teamId, teamId)),
    ]);
    return Array.from(new Set([...direct, ...members].filter((row) => (row.status ?? 'active') !== 'inactive').map((row) => row.id)));
}

function formatWhen(value: string) {
    // Raw DB text is UTC; `new Date()` would read it in the process zone.
    const date = toDate(value);
    return !date
        ? value
        : new Intl.DateTimeFormat('ro-RO', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' }).format(date);
}

/**
 * Tell a team's families that an upcoming session was cancelled or moved.
 * Past events are left alone — nobody needs to hear about last week.
 */
export async function notifyEventChange(params: {
    kind: 'cancelled' | 'rescheduled';
    teamId: number | null;
    eventId: number | null;
    title: string;
    startTime: string;
    location?: string | null;
}) {
    if (params.teamId == null || (toDate(params.startTime)?.getTime() ?? 0) < Date.now()) return 0;
    const playerIds = await teamPlayerIds(params.teamId);
    const when = formatWhen(params.startTime);
    return notifyPlayers(playerIds, () => params.kind === 'cancelled'
        ? { type: 'event_cancelled', title: 'Eveniment anulat', message: `„${params.title}” din ${when} a fost anulat.`, eventId: params.eventId }
        : {
            type: 'event_changed',
            title: 'Program modificat',
            message: `„${params.title}” are loc acum ${when}${params.location ? `, la ${params.location}` : ''}.`,
            eventId: params.eventId,
        }, '/schedule');
}

/**
 * „Eveniment nou” (Val 3B): an event created by hand in the app, for a team,
 * still ahead. Matches imported from the FRB never come through here — the
 * season sync would bring dozens at once. In the app (and as push), not by email.
 */
export async function notifyEventCreated(params: {
    teamId: number | null;
    eventId: number;
    title: string;
    startTime: string;
    status?: string | null;
    location?: string | null;
}) {
    if (params.teamId == null || params.status === 'cancelled' || (toDate(params.startTime)?.getTime() ?? 0) < Date.now()) return 0;
    const playerIds = await teamPlayerIds(params.teamId);
    const when = formatWhen(params.startTime);
    return notifyPlayers(playerIds, () => ({
        type: 'event_created',
        title: 'Eveniment nou',
        message: `„${params.title}” pe ${when}${params.location ? `, la ${params.location}` : ''}.`,
        eventId: params.eventId,
    }));
}

/** "150 RON", "152,50 RON" — Romanian decimals in a sentence. */
function formatRon(amount: number) {
    return `${new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 2 }).format(roundMoney(amount))} RON`;
}

/**
 * A payment the club recorded (desk or online) — a receipt in the app. It names
 * the child: a parent of two or three players could not tell whose fee it was.
 */
export async function notifyPaymentRecorded(playerId: number, amount: number, label: string) {
    const [player] = await db.select({ firstName: players.firstName, name: players.name })
        .from(players).where(eq(players.id, playerId)).limit(1);
    const childName = player ? (player.firstName?.trim() || player.name?.trim() || '') : '';
    return notifyPlayers([playerId], () => ({
        type: 'payment_recorded',
        title: childName ? `Plată înregistrată · ${childName}` : 'Plată înregistrată',
        message: `Am înregistrat plata de ${formatRon(amount)}${childName ? ` pentru ${childName}` : ''}${label ? ` (${label})` : ''}. Mulțumim!`,
        playerId,
    }));
}

const REMINDER_COOLDOWN_DAYS = 7;

/**
 * Payment reminders for the given players (and their parents). A family that
 * got one in the last week is skipped, so pressing the button twice doesn't
 * spam anyone. Returns how many accounts were actually notified.
 */
/**
 * A payment reminder goes only to families with something past due (audit
 * P1-8): money that is owed but not yet due is „de plată”, not „restanță”,
 * and a player added today must not get a „memento de plată”.
 */
export async function sendPaymentReminders(balances: Array<{ playerId: number; playerName: string; outstanding: number; overdue: number }>) {
    const owing = balances.filter((row) => row.overdue > 0);
    if (!owing.length) return { notified: 0, skipped: 0 };
    const recipients = await recipientsForPlayers(owing.map((row) => row.playerId));
    const allUserIds = Array.from(new Set(Array.from(recipients.values()).flatMap((set) => Array.from(set))));
    const since = new Date(Date.now() - REMINDER_COOLDOWN_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const recent = allUserIds.length
        ? await db.select({ userId: notifications.userId, playerId: notifications.playerId }).from(notifications)
            .where(and(inArray(notifications.userId, allUserIds), eq(notifications.type, 'payment_reminder'), gte(notifications.createdAt, since)))
        : [];
    const recentKeys = new Set(recent.map((row) => `${row.userId}:${row.playerId}`));

    const rows: Array<typeof notifications.$inferInsert> = [];
    let skipped = 0;
    for (const row of owing) {
        for (const userId of recipients.get(row.playerId) ?? []) {
            if (recentKeys.has(`${userId}:${row.playerId}`)) {
                skipped += 1;
                continue;
            }
            const overdue = roundMoney(row.overdue);
            const outstanding = roundMoney(row.outstanding);
            rows.push({
                userId,
                type: 'payment_reminder',
                title: 'Plată restantă',
                message: `${row.playerName}: ${overdue} RON restanți${outstanding > overdue ? ` (${outstanding} RON de plată în total)` : ''}. Poți plăti din secțiunea Plăți.`,
                playerId: row.playerId,
            });
        }
    }
    if (rows.length) {
        await insertAndPush(rows);
        await emailRows(rows, '/payments');
    }
    return { notified: rows.length, skipped };
}

/**
 * „Amintește-le” (Val 3): the players who haven't answered yet, and their
 * parents, are asked to confirm. In the app only. The text doesn't name the
 * child: a parent of two players on the team gets one message per event.
 */
export async function notifyResponseReminder(params: { playerIds: number[]; eventId: number; title: string; startTime: string }) {
    if (!params.playerIds.length) return 0;
    const when = formatWhen(params.startTime);
    return notifyPlayers(params.playerIds, () => ({
        type: 'rsvp_reminder',
        title: 'Confirmă participarea',
        message: `„${params.title}” de ${when} așteaptă răspunsul: vii, nu vii sau poate.`,
        eventId: params.eventId,
    }));
}

/**
 * A player (or parent) answered „Nu vin”: the team's coach and the coach on
 * the event are told, in the app. Admins only when the team has no coach.
 * Once per player and event — see lib/eventResponses.ts shouldNotifyDecline.
 */
export async function notifyResponseDeclined(params: {
    clubId: number;
    coachIds: Array<number | null | undefined>;
    eventId: number;
    playerId: number;
    playerName: string;
    noun: string;
    startTime: string;
    reason: string | null;
}) {
    let userIds = Array.from(new Set(params.coachIds.filter((id): id is number => id != null).map(Number)));
    if (userIds.length) {
        // Only staff still active in this club.
        userIds = (await db.select({ id: users.id }).from(users)
            .where(and(inArray(users.id, userIds), eq(users.clubId, params.clubId), ne(users.status, 'disabled'))))
            .map((row) => row.id);
    }
    if (!userIds.length) {
        userIds = (await db.select({ id: users.id }).from(users)
            .where(and(eq(users.clubId, params.clubId), eq(users.role, 'admin'), eq(users.status, 'active'))))
            .map((row) => row.id);
    }
    if (!userIds.length) return 0;
    const message = `${params.playerName} nu vine la ${params.noun} de ${formatWhen(params.startTime)}.${params.reason ? ` Motiv: ${truncateNote(params.reason)}` : ''}`;
    await insertAndPush(userIds.map((userId) => ({
        userId,
        type: 'rsvp_declined',
        title: 'Absență anunțată',
        message,
        eventId: params.eventId,
        playerId: params.playerId,
    })));
    return userIds.length;
}

/**
 * An announcement's notices (Val 5): one per account, with its push. `childId`
 * is a child of a parent on one of the announcement's teams, so the tap
 * selects that child. Returns how many accounts were told.
 */
export async function notifyAnnouncement(params: {
    announcementId: number;
    type: 'announcement' | 'announcement_reminder';
    title: string;
    message: string;
    recipients: Array<{ userId: number; childId: number | null }>;
}) {
    if (!params.recipients.length) return 0;
    const rows: Row[] = params.recipients.map((recipient) => ({
        userId: recipient.userId,
        type: params.type,
        title: params.title,
        message: params.message,
        announcementId: params.announcementId,
    }));
    // Large clubs: a few hundred rows per insert.
    for (let start = 0; start < rows.length; start += 500) {
        const chunk = rows.slice(start, start + 500);
        const children = params.recipients.slice(start, start + 500);
        await insertAndPush(chunk, (_row, index) => children[index]?.childId ?? null);
    }
    return rows.length;
}

/**
 * Deplasări (Val 6): to the families of the given players, in the app (and
 * push). `excludeUserIds` leaves out whoever made the change — a driver who
 * cancels their own car doesn't need telling.
 */
export async function notifyTransport(params: {
    type: 'transport_open' | 'transport_reminder' | 'ride_cancelled' | 'transport_removed';
    playerIds: number[];
    eventId: number;
    title: string;
    startTime: string;
    rideLabel?: string;
    excludeUserIds?: number[];
}) {
    if (!params.playerIds.length) return 0;
    const when = formatWhen(params.startTime);
    const ride = params.rideLabel ?? 'mașină';
    const content = {
        transport_open: {
            title: 'Transport pentru deplasare',
            message: `Pentru „${params.title}” de ${when} poți oferi locuri în mașină sau poți rezerva unul.`,
        },
        transport_reminder: {
            title: 'Cum ajungeți la eveniment?',
            message: `„${params.title}” de ${when}: rezervă un loc într-o mașină sau alege „Pe cont propriu”.`,
        },
        ride_cancelled: {
            title: 'O mașină nu mai merge',
            message: `„${ride}” nu mai merge la „${params.title}”. Alege altă mașină sau „Pe cont propriu”.`,
        },
        transport_removed: {
            title: 'Locul din mașină a fost anulat',
            message: `Locul în „${ride}” pentru „${params.title}” a fost anulat. Alege altă mașină sau „Pe cont propriu”.`,
        },
    }[params.type];
    return notifyPlayers(params.playerIds, () => ({ type: params.type, ...content, eventId: params.eventId }), undefined, params.excludeUserIds ?? []);
}

/**
 * Fișa de evoluție: a coach published evaluations. The player and their
 * parents are told in the app, once per child; no push and no email.
 */
export async function notifyEvaluationPublished(params: { playerIds: number[]; period: string }) {
    if (!params.playerIds.length) return 0;
    return notifyPlayers(params.playerIds, (playerId) => ({
        type: 'evaluation_published',
        title: 'Fișa de evoluție',
        message: `Antrenorul a publicat evaluarea „${params.period}”.`,
        playerId,
    }));
}
