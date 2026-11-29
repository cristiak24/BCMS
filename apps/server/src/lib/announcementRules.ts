import { toDate } from './dateUtils';

/**
 * Announcements (Val 5) — the pure rules, see announcementRules.test.ts.
 * The database side (recipients, visibility, sending) is lib/announcements.ts.
 *
 * Who writes: an admin to anyone; a coach only to teams they manage
 * (coachManagesTeam), never to the whole club and never to „Doar staff”.
 * Accountants and staff only read (decision A1).
 */

export const ANNOUNCEMENT_SCOPES = ['club', 'teams'] as const;
export type AnnouncementScope = (typeof ANNOUNCEMENT_SCOPES)[number];

export const ANNOUNCEMENT_AUDIENCES = ['everyone', 'parents', 'staff'] as const;
export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];

export const TITLE_MIN = 3;
export const TITLE_MAX = 120;
export const BODY_MAX = 2000;
export const PIN_DAYS = [3, 7, 14] as const;
export const MAX_PINNED = 3;
export const AUTHOR_DAILY_LIMIT = 10;
export const SCHEDULE_MIN_MS = 10 * 60 * 1000;
export const SCHEDULE_MAX_MS = 60 * 24 * 60 * 60 * 1000;
export const REMIND_COOLDOWN_MS = 12 * 60 * 60 * 1000;
/** How far back members see announcements that are no longer pinned (A2). */
export const VISIBLE_DAYS = 90;
export const PREVIEW_LENGTH = 140;

const DAY_MS = 24 * 60 * 60 * 1000;

export const STAFF_ROLES = ['admin', 'superadmin', 'coach', 'accountant', 'staff'] as const;

export function isStaffRole(role: unknown) {
    return (STAFF_ROLES as readonly string[]).includes(String(role));
}

export function isAdminRole(role: unknown) {
    return role === 'admin' || role === 'superadmin';
}

/** Roles that may write announcements at all. */
export function mayWriteAnnouncements(role: unknown) {
    return isAdminRole(role) || role === 'coach';
}

/** Whether an account of this role is in the announcement's audience. */
export function audienceIncludesRole(audience: string, role: unknown) {
    if (isAdminRole(role)) return true;
    if (audience === 'everyone') return true;
    if (audience === 'parents') return role === 'parent';
    if (audience === 'staff') return isStaffRole(role);
    return false;
}

/** Single spaces inside lines, at most one empty line between paragraphs. */
export function cleanBody(raw: string) {
    return raw
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((line) => line.replace(/[ \t]+/g, ' ').trim())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

export function cleanTitle(raw: string) {
    return raw.replace(/\s+/g, ' ').trim();
}

/** The notification line: the body's first characters on one line. */
export function previewOf(body: string) {
    const flat = body.replace(/\s+/g, ' ').trim();
    return flat.length <= PREVIEW_LENGTH ? flat : `${flat.slice(0, PREVIEW_LENGTH - 1).trimEnd()}…`;
}

export type AnnouncementInput = {
    scope: AnnouncementScope;
    audience: AnnouncementAudience;
    teamIds: number[];
    title: string;
    body: string;
    requiresAck: boolean;
    pinDays: number | null;
    sendAt: Date | null;
    documentId: number | null;
};

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function parseTeamIds(raw: unknown): number[] | null {
    if (raw == null) return [];
    if (!Array.isArray(raw)) return null;
    const ids = raw.map((value) => Number(value));
    if (ids.some((id) => !Number.isInteger(id) || id <= 0)) return null;
    return Array.from(new Set(ids));
}

export function parseTitle(raw: unknown): Parsed<string> {
    if (typeof raw !== 'string') return { ok: false, error: 'Scrie un titlu.' };
    const title = cleanTitle(raw);
    if (title.length < TITLE_MIN) return { ok: false, error: `Titlul trebuie să aibă cel puțin ${TITLE_MIN} caractere.` };
    if (title.length > TITLE_MAX) return { ok: false, error: `Titlul poate avea cel mult ${TITLE_MAX} de caractere.` };
    return { ok: true, value: title };
}

export function parseBody(raw: unknown): Parsed<string> {
    if (typeof raw !== 'string') return { ok: false, error: 'Scrie mesajul.' };
    const body = cleanBody(raw);
    if (!body) return { ok: false, error: 'Scrie mesajul.' };
    if (body.length > BODY_MAX) return { ok: false, error: `Mesajul poate avea cel mult ${BODY_MAX.toLocaleString('ro-RO')} de caractere.` };
    return { ok: true, value: body };
}

export function parsePinDays(raw: unknown): Parsed<number | null> {
    if (raw == null || raw === 0 || raw === false) return { ok: true, value: null };
    const days = Number(raw);
    if (!(PIN_DAYS as readonly number[]).includes(days)) return { ok: false, error: 'Un anunț poate fi fixat 3, 7 sau 14 zile.' };
    return { ok: true, value: days };
}

export function parseDocumentId(raw: unknown): Parsed<number | null> {
    if (raw == null) return { ok: true, value: null };
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) return { ok: false, error: 'Document invalid.' };
    return { ok: true, value: id };
}

/** A scheduled time: 10 minutes to 60 days ahead. Null = send now. */
export function parseSendAt(raw: unknown, now: Date): Parsed<Date | null> {
    if (raw == null || raw === '') return { ok: true, value: null };
    const at = toDate(raw);
    if (!at) return { ok: false, error: 'Ora programată nu este validă.' };
    const ahead = at.getTime() - now.getTime();
    if (ahead < SCHEDULE_MIN_MS) return { ok: false, error: 'Programează anunțul cu cel puțin 10 minute înainte.' };
    if (ahead > SCHEDULE_MAX_MS) return { ok: false, error: 'Un anunț se poate programa cel mult cu 60 de zile înainte.' };
    return { ok: true, value: at };
}

/**
 * The body of POST /announcements, checked against what the role may send.
 * Team ids are only checked for shape here; the route checks that each team
 * is in the club and, for a coach, that they manage it.
 */
export function parseAnnouncementInput(body: unknown, role: unknown, now: Date = new Date()): Parsed<AnnouncementInput> {
    const raw = (body ?? {}) as Record<string, unknown>;
    if (!(ANNOUNCEMENT_SCOPES as readonly string[]).includes(String(raw.scope))) {
        return { ok: false, error: 'Alege cui trimiți: tot clubul sau anumite echipe.' };
    }
    if (!(ANNOUNCEMENT_AUDIENCES as readonly string[]).includes(String(raw.audience))) {
        return { ok: false, error: 'Alege cine primește anunțul.' };
    }
    const scope = raw.scope as AnnouncementScope;
    const audience = raw.audience as AnnouncementAudience;
    const teamIds = parseTeamIds(raw.teamIds);
    if (teamIds == null) return { ok: false, error: 'Echipe invalide.' };
    if (scope === 'teams' && !teamIds.length) return { ok: false, error: 'Alege cel puțin o echipă.' };

    if (!isAdminRole(role)) {
        if (role !== 'coach') return { ok: false, error: 'Doar adminii și antrenorii pot scrie anunțuri.' };
        if (scope !== 'teams') return { ok: false, error: 'Un antrenor scrie doar către echipele lui.' };
        if (audience === 'staff') return { ok: false, error: 'Un antrenor scrie doar jucătorilor și părinților.' };
    }

    const title = parseTitle(raw.title);
    if (!title.ok) return title;
    const text = parseBody(raw.body);
    if (!text.ok) return text;
    const pinDays = parsePinDays(raw.pinDays);
    if (!pinDays.ok) return pinDays;
    const sendAt = parseSendAt(raw.sendAt, now);
    if (!sendAt.ok) return sendAt;
    const documentId = parseDocumentId(raw.documentId);
    if (!documentId.ok) return documentId;

    return {
        ok: true,
        value: {
            scope,
            audience,
            teamIds: scope === 'teams' ? teamIds : [],
            title: title.value,
            body: text.value,
            requiresAck: raw.requiresAck === true,
            pinDays: pinDays.value,
            sendAt: sendAt.value,
            documentId: documentId.value,
        },
    };
}

/** When a pin of `days` set at `from` runs out. */
export function pinnedUntil(days: number | null, from: Date) {
    return days == null ? null : new Date(from.getTime() + days * DAY_MS);
}

export function isPinned(row: { pinnedUntil: unknown }, now: Date = new Date()) {
    const until = toDate(row.pinnedUntil);
    return until != null && until.getTime() > now.getTime();
}

export function isSent(row: { sendAt: unknown; sentAt?: unknown }, now: Date = new Date()) {
    if (toDate(row.sentAt)) return true;
    const at = toDate(row.sendAt);
    return at != null && at.getTime() <= now.getTime();
}

/** Still shown to members: pinned, or sent in the last 90 days. */
export function isCurrent(row: { sendAt: unknown; pinnedUntil: unknown }, now: Date = new Date()) {
    if (isPinned(row, now)) return true;
    const at = toDate(row.sendAt);
    return at != null && now.getTime() - at.getTime() <= VISIBLE_DAYS * DAY_MS;
}

/** When the next reminder may go out, or null when it may go now. */
export function nextReminderAt(lastRemindedAt: unknown, now: Date = new Date()) {
    const last = toDate(lastRemindedAt);
    if (!last) return null;
    const next = new Date(last.getTime() + REMIND_COOLDOWN_MS);
    return next.getTime() > now.getTime() ? next : null;
}

export type Viewer = {
    userId: number;
    role: string;
    /** Teams that make team announcements visible: own/children's teams, a coach's managed teams. */
    teamIds: number[];
};

export type VisibilityRow = {
    authorUserId: number | null;
    scope: string;
    audience: string;
    sendAt: unknown;
    sentAt?: unknown;
    teamIds: number[];
};

/**
 * Whether a member sees an announcement. Admins see the whole club, authors
 * their own (scheduled ones too). Everyone else sees it once it is sent, when
 * their role is in its audience and, for team announcements, one of their
 * teams is on it. The coach of a team sees what goes to its families.
 */
export function viewerSees(row: VisibilityRow, viewer: Viewer, now: Date = new Date()) {
    if (isAdminRole(viewer.role)) return true;
    if (row.authorUserId != null && row.authorUserId === viewer.userId) return true;
    if (!isSent(row, now)) return false;
    if (row.scope === 'club') return audienceIncludesRole(row.audience, viewer.role);
    const onTeam = row.teamIds.some((id) => viewer.teamIds.includes(id));
    if (!onTeam) return false;
    if (viewer.role === 'coach') return true;
    return audienceIncludesRole(row.audience, viewer.role);
}

export type ReceiptState = 'confirmed' | 'opened' | 'unread' | 'no_account';

/**
 * One player's state: confirmed when they or any linked parent pressed „Am
 * citit” (or, without a confirmation, opened it), opened when someone read it.
 */
export function familyState(
    accountIds: number[],
    reads: Map<number, { ackedAt: unknown }>,
    requiresAck: boolean,
): ReceiptState {
    if (!accountIds.length) return 'no_account';
    const rows = accountIds.map((id) => reads.get(id)).filter(Boolean) as Array<{ ackedAt: unknown }>;
    if (!rows.length) return 'unread';
    if (!requiresAck) return 'confirmed';
    return rows.some((row) => toDate(row.ackedAt) != null) ? 'confirmed' : 'opened';
}
