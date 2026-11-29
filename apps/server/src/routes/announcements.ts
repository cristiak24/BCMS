import { Router, type Response } from 'express';
import { and, count, eq, gt, gte, inArray, isNull, ne } from 'drizzle-orm';
import { db } from '../db';
import { announcementReads, announcementTeams, announcements, clubDocuments, notifications, users } from '../db/schema';
import { authenticate, type AuthenticatedRequest } from '../middleware/auth';
import { toDate, toIso } from '../lib/dateUtils';
import { resolveRequestClubId } from '../lib/tenantScope';
import { coachManagesTeam, coachSeesPlayer } from '../lib/coachScope';
import { notifyAnnouncement } from '../lib/notifications';
import { auditRequest } from '../services/auditService';
import {
    AUTHOR_DAILY_LIMIT,
    MAX_PINNED,
    isAdminRole,
    isPinned,
    isSent,
    mayWriteAnnouncements,
    nextReminderAt,
    parseAnnouncementInput,
    parseBody,
    parseDocumentId,
    parsePinDays,
    parseTitle,
    pinnedUntil,
    previewOf,
    type AnnouncementAudience,
    type AnnouncementScope,
} from '../lib/announcementRules';
import {
    audienceCounts,
    clubTeams,
    dispatchDueAnnouncements,
    markRead,
    receiptsFor,
    resolveAudience,
    teamsOfAnnouncements,
    unconfirmedRecipients,
    visibleAnnouncement,
    visibleAnnouncements,
    type AnnouncementRow,
} from '../lib/announcements';

/**
 * Announcements (Val 5) — lib/announcementRules.ts has the rules.
 *
 *  GET    /announcements                 what the caller sees (?filter=all|ack|mine&offset&limit)
 *  GET    /announcements/summary         the home card
 *  GET    /announcements/:id             one announcement (404 when not visible or withdrawn)
 *  POST   /announcements/audience        how many it would reach
 *  POST   /announcements                 admin; coach on teams they manage
 *  PATCH  /announcements/:id             author or admin
 *  DELETE /announcements/:id             author or admin: withdraw
 *  POST   /announcements/:id/read        opened
 *  POST   /announcements/:id/ack         „Am citit”
 *  GET    /announcements/:id/receipts    author or admin
 *  POST   /announcements/:id/remind      author or admin, once per 12 h
 */

const router = Router();
router.use(authenticate);

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_DEFAULT = 20;
const PAGE_MAX = 50;
const SUMMARY_ITEMS = 3;

type Caller = { id: number; role: string; email: string; clubId: number | null; name: string };

function callerOf(req: AuthenticatedRequest, res: Response): (Caller & { clubId: number }) | null {
    const user = req.user;
    if (!user) {
        res.status(403).json({ error: 'Contul tău nu are încă un profil în club.' });
        return null;
    }
    const clubId = resolveRequestClubId(user);
    if (clubId == null) {
        res.status(400).json({ error: 'Alege un club.' });
        return null;
    }
    return { id: user.id, role: String(user.role), email: user.email, clubId, name: user.name };
}

function idParam(raw: unknown) {
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function fail(res: Response, error: unknown, where: string) {
    console.error(`[announcements] ${where}`, error);
    if (!res.headersSent) res.status(500).json({ error: 'Nu am putut încărca anunțurile. Încearcă din nou.' });
}

/** Author or admin of the club: may edit, withdraw, read receipts, remind. */
function manages(row: AnnouncementRow, caller: Caller) {
    return isAdminRole(caller.role) || (row.authorUserId != null && row.authorUserId === caller.id);
}

async function loadOwnClubRow(id: number, clubId: number) {
    const [row] = await db.select().from(announcements)
        .where(and(eq(announcements.id, id), eq(announcements.clubId, clubId), isNull(announcements.deletedAt))).limit(1);
    return row ?? null;
}

type Lookups = {
    teamNames: Map<number, string>;
    authors: Map<number, string>;
    documents: Map<number, string>;
    reads: Map<number, { readAt: string | null; ackedAt: string | null }>;
};

async function lookups(clubId: number, rows: AnnouncementRow[], userId: number): Promise<Lookups> {
    const ids = rows.map((row) => row.id);
    const authorIds = Array.from(new Set(rows.map((row) => row.authorUserId).filter((id): id is number => id != null)));
    const documentIds = Array.from(new Set(rows.map((row) => row.documentId).filter((id): id is number => id != null)));
    const [teamRows, authorRows, documentRows, readRows] = await Promise.all([
        clubTeams(clubId),
        authorIds.length ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, authorIds)) : [],
        documentIds.length ? db.select({ id: clubDocuments.id, title: clubDocuments.title }).from(clubDocuments).where(inArray(clubDocuments.id, documentIds)) : [],
        ids.length ? db.select().from(announcementReads).where(and(inArray(announcementReads.announcementId, ids), eq(announcementReads.userId, userId))) : [],
    ]);
    return {
        teamNames: new Map(teamRows.map((team) => [team.id, team.name])),
        authors: new Map(authorRows.map((author) => [author.id, author.name])),
        documents: new Map(documentRows.map((document) => [document.id, document.title])),
        reads: new Map(readRows.map((read) => [read.announcementId, { readAt: toIso(read.readAt), ackedAt: toIso(read.ackedAt) }])),
    };
}

function present(row: AnnouncementRow, teamIds: number[], look: Lookups, caller: Caller, now: Date) {
    const read = look.reads.get(row.id);
    const sent = isSent(row, now);
    return {
        id: row.id,
        title: row.title,
        body: row.body,
        scope: row.scope,
        audience: row.audience,
        requiresAck: row.requiresAck,
        pinned: isPinned(row, now),
        pinnedUntil: toIso(row.pinnedUntil),
        sendAt: toIso(row.sendAt),
        scheduled: !sent,
        editedAt: toIso(row.editedAt),
        createdAt: toIso(row.createdAt),
        signedAs: row.signedAs,
        author: row.authorUserId != null ? { id: row.authorUserId, name: look.authors.get(row.authorUserId) ?? null } : null,
        mine: row.authorUserId === caller.id,
        canManage: manages(row, caller),
        teams: teamIds.map((id) => ({ id, name: look.teamNames.get(id) ?? '' })).sort((a, b) => a.name.localeCompare(b.name, 'ro')),
        document: row.documentId != null && look.documents.has(row.documentId)
            ? { id: row.documentId, title: look.documents.get(row.documentId)! }
            : null,
        read: Boolean(read) || row.authorUserId === caller.id,
        readAt: read?.readAt ?? null,
        ackedAt: read?.ackedAt ?? null,
    };
}

/** Pinned first, then newest. */
function byPinThenDate(now: Date) {
    return (a: AnnouncementRow, b: AnnouncementRow) => {
        const pa = isPinned(a, now) ? 1 : 0;
        const pb = isPinned(b, now) ? 1 : 0;
        if (pa !== pb) return pb - pa;
        return (toDate(b.sendAt)?.getTime() ?? 0) - (toDate(a.sendAt)?.getTime() ?? 0) || b.id - a.id;
    };
}

async function progressOf(row: AnnouncementRow, teamIds: number[], caller: Caller) {
    const receipts = await receiptsForCaller(row, teamIds, caller);
    return { confirmed: receipts.totals.confirmed, total: receipts.totals.total };
}

async function receiptsForCaller(row: AnnouncementRow, teamIds: number[], caller: Caller) {
    if (isAdminRole(caller.role)) return receiptsFor(row, teamIds);
    const managed = (await clubTeams(row.clubId)).filter((team) => coachManagesTeam(team.coachId, caller.id)).map((team) => team.id);
    return receiptsFor(row, teamIds, (family) => coachSeesPlayer(family.teamIds, managed));
}

/**
 * The target is valid for this caller: every team in the club, a coach's
 * teams managed by them, and an attached document in the club and visible
 * to everyone it reaches.
 */
async function checkTarget(
    caller: Caller & { clubId: number },
    target: { scope: string; audience: string; teamIds: number[] },
    documentId: number | null,
): Promise<string | null> {
    if (target.scope === 'teams') {
        const allTeams = await clubTeams(caller.clubId);
        for (const id of target.teamIds) {
            const team = allTeams.find((row) => row.id === id);
            if (!team) return 'Echipă inexistentă.';
            if (!isAdminRole(caller.role) && !coachManagesTeam(team.coachId, caller.id)) {
                return 'Poți scrie doar echipelor pe care le antrenezi.';
            }
        }
    }
    if (documentId != null) {
        const [document] = await db.select({ clubId: clubDocuments.clubId, visibility: clubDocuments.visibility })
            .from(clubDocuments).where(eq(clubDocuments.id, documentId)).limit(1);
        if (!document || document.clubId !== caller.clubId) return 'Documentul nu există.';
        if (document.visibility === 'staff' && target.audience !== 'staff') {
            return 'Documentul este doar pentru staff; alege unul vizibil pentru toți.';
        }
    }
    return null;
}

async function pinnedCount(clubId: number, exceptId: number | null, now: Date) {
    const conditions = [
        eq(announcements.clubId, clubId),
        isNull(announcements.deletedAt),
        gt(announcements.pinnedUntil, now.toISOString()),
    ];
    if (exceptId != null) conditions.push(ne(announcements.id, exceptId));
    const [row] = await db.select({ value: count() }).from(announcements).where(and(...conditions));
    return Number(row?.value ?? 0);
}

const PIN_LIMIT_ERROR = { error: `Clubul are deja ${MAX_PINNED} anunțuri fixate. Scoate unul înainte să fixezi altul.`, errorCode: 'PIN_LIMIT' };

// ---------------------------------------------------------------- reading

router.get('/', async (req: AuthenticatedRequest, res) => {
    const caller = callerOf(req, res);
    if (!caller) return;
    try {
        await dispatchDueAnnouncements();
        const now = new Date();
        const filter = String(req.query.filter ?? 'all');
        const offset = Math.max(0, Number(req.query.offset) || 0);
        const limit = Math.min(PAGE_MAX, Math.max(1, Number(req.query.limit) || PAGE_DEFAULT));
        const { rows, teamsOf } = await visibleAnnouncements(caller, caller.clubId, now);
        const readIds = new Set((rows.length
            ? await db.select({ id: announcementReads.announcementId, ackedAt: announcementReads.ackedAt }).from(announcementReads)
                .where(and(eq(announcementReads.userId, caller.id), inArray(announcementReads.announcementId, rows.map((row) => row.id))))
            : []).filter((read) => read.ackedAt != null).map((read) => read.id));
        const filtered = rows.filter((row) => {
            if (filter === 'mine') return row.authorUserId === caller.id;
            if (filter === 'ack') return row.requiresAck && isSent(row, now) && !manages(row, caller) && !readIds.has(row.id);
            return true;
        }).sort(byPinThenDate(now));
        const page = filtered.slice(offset, offset + limit);
        const look = await lookups(caller.clubId, page, caller.id);
        const items = await Promise.all(page.map(async (row) => {
            const teamIds = teamsOf.get(row.id) ?? [];
            const item = present(row, teamIds, look, caller, now);
            const progress = item.canManage && !item.scheduled ? await progressOf(row, teamIds, caller) : null;
            return { ...item, progress };
        }));
        res.json({ items, total: filtered.length, offset, limit, canWrite: mayWriteAnnouncements(caller.role) });
    } catch (error) {
        fail(res, error, 'GET /');
    }
});

router.get('/summary', async (req: AuthenticatedRequest, res) => {
    const caller = callerOf(req, res);
    if (!caller) return;
    try {
        await dispatchDueAnnouncements();
        const now = new Date();
        const { rows, teamsOf } = await visibleAnnouncements(caller, caller.clubId, now);
        const sent = rows.filter((row) => isSent(row, now));
        const look = await lookups(caller.clubId, rows, caller.id);
        // Authors and admins watch what they manage; it is never „unread” for them.
        const unread = sent.filter((row) => !manages(row, caller) && !look.reads.has(row.id));
        const writer = mayWriteAnnouncements(caller.role);
        // The admin's card: the club's latest (scheduled ones too). Everyone
        // else: what is pinned or still unread.
        const chosen = isAdminRole(caller.role)
            ? [...rows].sort((a, b) => (toDate(b.sendAt)?.getTime() ?? 0) - (toDate(a.sendAt)?.getTime() ?? 0) || b.id - a.id).slice(0, SUMMARY_ITEMS)
            : sent.filter((row) => isPinned(row, now) || unread.includes(row)).sort(byPinThenDate(now)).slice(0, SUMMARY_ITEMS);
        const withProgress = async (row: AnnouncementRow) => {
            const teamIds = teamsOf.get(row.id) ?? [];
            const item = present(row, teamIds, look, caller, now);
            const progress = item.canManage && !item.scheduled ? await progressOf(row, teamIds, caller) : null;
            return { ...item, progress };
        };
        const items = await Promise.all(chosen.map(withProgress));
        // A coach's card: how their latest sent announcement is doing.
        const latest = writer && !isAdminRole(caller.role)
            ? sent.filter((row) => row.authorUserId === caller.id)
                .sort((a, b) => (toDate(b.sendAt)?.getTime() ?? 0) - (toDate(a.sendAt)?.getTime() ?? 0) || b.id - a.id)[0]
            : undefined;
        res.json({
            items,
            latestOwn: latest ? await withProgress(latest) : null,
            unreadCount: unread.length,
            total: rows.length,
            canWrite: writer,
        });
    } catch (error) {
        fail(res, error, 'GET /summary');
    }
});

router.post('/audience', async (req: AuthenticatedRequest, res) => {
    const caller = callerOf(req, res);
    if (!caller) return;
    if (!mayWriteAnnouncements(caller.role)) return res.status(403).json({ error: 'Doar adminii și antrenorii pot scrie anunțuri.' });
    try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        // Same checks as sending, with placeholder text.
        const parsed = parseAnnouncementInput({ ...body, title: 'Previzualizare', body: '.', sendAt: null, pinDays: null, documentId: null }, caller.role);
        if (!parsed.ok) return res.status(400).json({ error: parsed.error });
        const problem = await checkTarget(caller, parsed.value, null);
        if (problem) return res.status(403).json({ error: problem });
        const audience = await resolveAudience({ clubId: caller.clubId, ...parsed.value });
        audience.userIds.delete(caller.id);
        audience.people = audience.people.filter((person) => person.userId !== caller.id);
        res.json(audienceCounts(audience));
    } catch (error) {
        fail(res, error, 'POST /audience');
    }
});

router.get('/:id', async (req: AuthenticatedRequest, res) => {
    const caller = callerOf(req, res);
    if (!caller) return;
    const id = idParam(req.params.id);
    if (id == null) return res.status(400).json({ error: 'Anunț invalid.' });
    try {
        await dispatchDueAnnouncements();
        const now = new Date();
        const found = await visibleAnnouncement(caller, caller.clubId, id, now);
        if (!found) return res.status(404).json({ error: 'Anunțul a fost retras sau nu mai este disponibil.', errorCode: 'NOT_FOUND' });
        const look = await lookups(caller.clubId, [found.row], caller.id);
        const item = present(found.row, found.teamIds, look, caller, now);
        const progress = item.canManage && !item.scheduled ? await progressOf(found.row, found.teamIds, caller) : null;
        res.json({ ...item, progress });
    } catch (error) {
        fail(res, error, 'GET /:id');
    }
});

router.post('/:id/read', async (req: AuthenticatedRequest, res) => {
    const caller = callerOf(req, res);
    if (!caller) return;
    const id = idParam(req.params.id);
    if (id == null) return res.status(400).json({ error: 'Anunț invalid.' });
    try {
        const found = await visibleAnnouncement(caller, caller.clubId, id);
        if (!found || !isSent(found.row)) return res.status(404).json({ error: 'Anunțul a fost retras sau nu mai este disponibil.', errorCode: 'NOT_FOUND' });
        const read = await markRead(id, caller.id, false);
        res.json({ readAt: toIso(read?.readAt), ackedAt: toIso(read?.ackedAt) });
    } catch (error) {
        fail(res, error, 'POST /:id/read');
    }
});

router.post('/:id/ack', async (req: AuthenticatedRequest, res) => {
    const caller = callerOf(req, res);
    if (!caller) return;
    const id = idParam(req.params.id);
    if (id == null) return res.status(400).json({ error: 'Anunț invalid.' });
    try {
        const found = await visibleAnnouncement(caller, caller.clubId, id);
        if (!found || !isSent(found.row)) return res.status(404).json({ error: 'Anunțul a fost retras sau nu mai este disponibil.', errorCode: 'NOT_FOUND' });
        if (!found.row.requiresAck) return res.status(409).json({ error: 'Anunțul nu cere confirmare.', errorCode: 'NO_ACK' });
        const read = await markRead(id, caller.id, true);
        res.json({ readAt: toIso(read?.readAt), ackedAt: toIso(read?.ackedAt) });
    } catch (error) {
        fail(res, error, 'POST /:id/ack');
    }
});

router.get('/:id/receipts', async (req: AuthenticatedRequest, res) => {
    const caller = callerOf(req, res);
    if (!caller) return;
    const id = idParam(req.params.id);
    if (id == null) return res.status(400).json({ error: 'Anunț invalid.' });
    try {
        const row = await loadOwnClubRow(id, caller.clubId);
        if (!row) return res.status(404).json({ error: 'Anunțul a fost retras sau nu mai este disponibil.', errorCode: 'NOT_FOUND' });
        if (!manages(row, caller)) return res.status(403).json({ error: 'Doar autorul și adminii văd cine a citit.' });
        const teamIds = (await teamsOfAnnouncements([row.id])).get(row.id) ?? [];
        const receipts = await receiptsForCaller(row, teamIds, caller);
        res.json({
            requiresAck: row.requiresAck,
            audience: row.audience,
            families: receipts.families.map((family) => ({ ...family, by: family.by ? { ...family.by, at: toIso(family.by.at) } : null })),
            people: receipts.people.map((person) => ({ ...person, at: toIso(person.at) })),
            totals: receipts.totals,
            nextReminderAt: toIso(nextReminderAt(row.lastRemindedAt)),
        });
    } catch (error) {
        fail(res, error, 'GET /:id/receipts');
    }
});

// ---------------------------------------------------------------- writing

router.post('/', async (req: AuthenticatedRequest, res) => {
    const caller = callerOf(req, res);
    if (!caller) return;
    if (!mayWriteAnnouncements(caller.role)) return res.status(403).json({ error: 'Doar adminii și antrenorii pot scrie anunțuri.' });
    try {
        const now = new Date();
        const parsed = parseAnnouncementInput(req.body, caller.role, now);
        if (!parsed.ok) return res.status(400).json({ error: parsed.error });
        const input = parsed.value;
        const problem = await checkTarget(caller, input, input.documentId);
        if (problem) return res.status(403).json({ error: problem });

        const [recent] = await db.select({ value: count() }).from(announcements)
            .where(and(eq(announcements.authorUserId, caller.id), gte(announcements.createdAt, new Date(now.getTime() - DAY_MS).toISOString())));
        if (Number(recent?.value ?? 0) >= AUTHOR_DAILY_LIMIT) {
            return res.status(429).json({ error: `Poți trimite cel mult ${AUTHOR_DAILY_LIMIT} anunțuri în 24 de ore.`, errorCode: 'DAILY_LIMIT' });
        }
        if (input.pinDays != null && await pinnedCount(caller.clubId, null, now) >= MAX_PINNED) {
            return res.status(409).json(PIN_LIMIT_ERROR);
        }

        const sendAt = input.sendAt ?? now;
        const [row] = await db.transaction(async (tx) => {
            const inserted = await tx.insert(announcements).values({
                clubId: caller.clubId,
                authorUserId: caller.id,
                signedAs: isAdminRole(caller.role) ? 'club' : 'coach',
                scope: input.scope,
                audience: input.audience,
                title: input.title,
                body: input.body,
                requiresAck: input.requiresAck,
                pinnedUntil: pinnedUntil(input.pinDays, sendAt)?.toISOString() ?? null,
                documentId: input.documentId,
                sendAt: sendAt.toISOString(),
                createdAt: now.toISOString(),
                updatedAt: now.toISOString(),
            }).returning();
            if (input.teamIds.length) {
                await tx.insert(announcementTeams).values(input.teamIds.map((teamId) => ({ announcementId: inserted[0].id, teamId })));
            }
            return inserted;
        });

        // Sent now (or when its time comes) — the claim keeps it to once.
        if (!input.sendAt) await dispatchDueAnnouncements(new Date(Math.max(Date.now(), sendAt.getTime())));

        await auditRequest(req, {
            action: input.sendAt ? 'announcement.scheduled' : 'announcement.sent',
            entityType: 'announcement',
            entityId: row.id,
            clubId: caller.clubId,
            metadata: { title: row.title, scope: row.scope, audience: row.audience, teams: input.teamIds, sendAt: toIso(row.sendAt) },
        });

        const look = await lookups(caller.clubId, [row], caller.id);
        res.status(201).json(present(row, input.teamIds, look, caller, new Date()));
    } catch (error) {
        fail(res, error, 'POST /');
    }
});

const LOCKED_AFTER_SEND = ['scope', 'audience', 'teamIds', 'requiresAck', 'sendAt'];

router.patch('/:id', async (req: AuthenticatedRequest, res) => {
    const caller = callerOf(req, res);
    if (!caller) return;
    const id = idParam(req.params.id);
    if (id == null) return res.status(400).json({ error: 'Anunț invalid.' });
    try {
        const now = new Date();
        const row = await loadOwnClubRow(id, caller.clubId);
        if (!row) return res.status(404).json({ error: 'Anunțul a fost retras sau nu mai este disponibil.', errorCode: 'NOT_FOUND' });
        if (!manages(row, caller)) return res.status(403).json({ error: 'Doar autorul și adminii pot modifica anunțul.' });
        const body = (req.body ?? {}) as Record<string, unknown>;
        const sent = isSent(row, now);
        const oldTeams = (await teamsOfAnnouncements([row.id])).get(row.id) ?? [];

        const set: Partial<typeof announcements.$inferInsert> = { updatedAt: now.toISOString() };
        let newTeams: number[] | null = null;

        if (sent) {
            if (LOCKED_AFTER_SEND.some((key) => key in body)) {
                return res.status(409).json({ error: 'După trimitere se pot schimba doar titlul, mesajul, fixarea și documentul.', errorCode: 'ALREADY_SENT' });
            }
            if ('title' in body) {
                const title = parseTitle(body.title);
                if (!title.ok) return res.status(400).json({ error: title.error });
                set.title = title.value;
            }
            if ('body' in body) {
                const text = parseBody(body.body);
                if (!text.ok) return res.status(400).json({ error: text.error });
                set.body = text.value;
            }
            if ('documentId' in body) {
                const documentId = parseDocumentId(body.documentId);
                if (!documentId.ok) return res.status(400).json({ error: documentId.error });
                const problem = await checkTarget(caller, { scope: row.scope, audience: row.audience, teamIds: oldTeams }, documentId.value);
                if (problem) return res.status(403).json({ error: problem });
                set.documentId = documentId.value;
            }
            if ((set.title && set.title !== row.title) || (set.body && set.body !== row.body)) set.editedAt = now.toISOString();
        } else {
            // Not sent yet: the whole announcement may change, checked like a new one.
            const merged = {
                scope: row.scope, audience: row.audience, teamIds: oldTeams, title: row.title, body: row.body,
                requiresAck: row.requiresAck, sendAt: toIso(row.sendAt), documentId: row.documentId,
                ...body,
                pinDays: null,
            };
            const parsed = parseAnnouncementInput(merged, caller.role, now);
            if (!parsed.ok) return res.status(400).json({ error: parsed.error });
            const input = parsed.value;
            const problem = await checkTarget(caller, input, input.documentId);
            if (problem) return res.status(403).json({ error: problem });
            Object.assign(set, {
                scope: input.scope as AnnouncementScope,
                audience: input.audience as AnnouncementAudience,
                title: input.title,
                body: input.body,
                requiresAck: input.requiresAck,
                documentId: input.documentId,
                sendAt: (input.sendAt ?? now).toISOString(),
            });
            newTeams = input.teamIds;
        }

        if ('pinDays' in body) {
            const pinDays = parsePinDays(body.pinDays);
            if (!pinDays.ok) return res.status(400).json({ error: pinDays.error });
            if (pinDays.value != null && await pinnedCount(caller.clubId, row.id, now) >= MAX_PINNED) {
                return res.status(409).json(PIN_LIMIT_ERROR);
            }
            const from = sent ? now : (toDate(set.sendAt) ?? now);
            set.pinnedUntil = pinnedUntil(pinDays.value, from)?.toISOString() ?? null;
        }

        const [updated] = await db.transaction(async (tx) => {
            const saved = await tx.update(announcements).set(set).where(eq(announcements.id, row.id)).returning();
            if (newTeams) {
                await tx.delete(announcementTeams).where(eq(announcementTeams.announcementId, row.id));
                if (newTeams.length) await tx.insert(announcementTeams).values(newTeams.map((teamId) => ({ announcementId: row.id, teamId })));
            }
            // The bell shows the new wording; no new push (decision A4).
            if (sent && (set.title || set.body)) {
                await tx.update(notifications)
                    .set({ title: saved[0].title, message: previewOf(saved[0].body) })
                    .where(and(eq(notifications.announcementId, row.id), eq(notifications.type, 'announcement')));
            }
            return saved;
        });

        // A schedule moved to now goes out now.
        if (!sent) await dispatchDueAnnouncements();

        await auditRequest(req, {
            action: 'announcement.updated',
            entityType: 'announcement',
            entityId: row.id,
            clubId: caller.clubId,
            metadata: { fields: Object.keys(body).filter((key) => key !== 'updatedAt'), title: updated.title },
        });
        const look = await lookups(caller.clubId, [updated], caller.id);
        res.json(present(updated, newTeams ?? oldTeams, look, caller, new Date()));
    } catch (error) {
        fail(res, error, 'PATCH /:id');
    }
});

router.delete('/:id', async (req: AuthenticatedRequest, res) => {
    const caller = callerOf(req, res);
    if (!caller) return;
    const id = idParam(req.params.id);
    if (id == null) return res.status(400).json({ error: 'Anunț invalid.' });
    try {
        const row = await loadOwnClubRow(id, caller.clubId);
        if (!row) return res.status(404).json({ error: 'Anunțul a fost retras sau nu mai este disponibil.', errorCode: 'NOT_FOUND' });
        if (!manages(row, caller)) return res.status(403).json({ error: 'Doar autorul și adminii pot retrage anunțul.' });
        const now = new Date().toISOString();
        await db.transaction(async (tx) => {
            await tx.update(announcements).set({ deletedAt: now, pinnedUntil: null, updatedAt: now }).where(eq(announcements.id, row.id));
            await tx.delete(notifications).where(eq(notifications.announcementId, row.id));
        });
        await auditRequest(req, {
            action: 'announcement.withdrawn',
            entityType: 'announcement',
            entityId: row.id,
            clubId: caller.clubId,
            metadata: { title: row.title },
        });
        res.json({ success: true });
    } catch (error) {
        fail(res, error, 'DELETE /:id');
    }
});

router.post('/:id/remind', async (req: AuthenticatedRequest, res) => {
    const caller = callerOf(req, res);
    if (!caller) return;
    const id = idParam(req.params.id);
    if (id == null) return res.status(400).json({ error: 'Anunț invalid.' });
    try {
        const now = new Date();
        const row = await loadOwnClubRow(id, caller.clubId);
        if (!row) return res.status(404).json({ error: 'Anunțul a fost retras sau nu mai este disponibil.', errorCode: 'NOT_FOUND' });
        if (!manages(row, caller)) return res.status(403).json({ error: 'Doar autorul și adminii pot trimite amintiri.' });
        if (!row.requiresAck) return res.status(409).json({ error: 'Anunțul nu cere confirmare.', errorCode: 'NO_ACK' });
        if (!isSent(row, now)) return res.status(409).json({ error: 'Anunțul nu a fost trimis încă.', errorCode: 'NOT_SENT' });
        const next = nextReminderAt(row.lastRemindedAt, now);
        if (next) {
            const at = next.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' });
            return res.status(429).json({ error: `Poți trimite următoarea amintire după ora ${at}.`, errorCode: 'REMIND_COOLDOWN', nextReminderAt: toIso(next) });
        }
        // Claim the slot first, so two quick taps remind once.
        const claimed = await db.update(announcements)
            .set({ lastRemindedAt: now.toISOString() })
            .where(and(eq(announcements.id, row.id), row.lastRemindedAt == null
                ? isNull(announcements.lastRemindedAt)
                : eq(announcements.lastRemindedAt, row.lastRemindedAt)))
            .returning({ id: announcements.id });
        if (!claimed.length) return res.status(429).json({ error: 'O amintire tocmai a fost trimisă.', errorCode: 'REMIND_COOLDOWN' });

        const teamIds = (await teamsOfAnnouncements([row.id])).get(row.id) ?? [];
        const recipients = await unconfirmedRecipients(row, teamIds);
        const sent = await notifyAnnouncement({
            announcementId: row.id,
            type: 'announcement_reminder',
            title: `Amintire: ${row.title}`.slice(0, 255),
            message: previewOf(row.body),
            recipients,
        });
        await auditRequest(req, {
            action: 'announcement.reminded',
            entityType: 'announcement',
            entityId: row.id,
            clubId: caller.clubId,
            metadata: { notifications: sent },
        });
        res.json({ reminded: sent, nextReminderAt: toIso(nextReminderAt(now.toISOString(), now)) });
    } catch (error) {
        fail(res, error, 'POST /:id/remind');
    }
});

export default router;
