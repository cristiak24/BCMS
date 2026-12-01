import { Router, type Response } from 'express';
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { db } from '../db';
import { evaluationCriteria, playerEvaluations, playerGoals, players, playersToTeams, teams, users } from '../db/schema';
import { authenticate, type AuthenticatedRequest } from '../middleware/auth';
import { toIso } from '../lib/dateUtils';
import { resolveRequestClubId } from '../lib/tenantScope';
import { coachManagesTeam } from '../lib/coachScope';
import { resolveSelfPlayerForRequest, teamIdsOfPlayers } from '../lib/selfPlayer';
import { notifyEvaluationPublished } from '../lib/notifications';
import { auditRequest } from '../services/auditService';
import {
    DEFAULT_CRITERIA,
    MAX_OPEN_GOALS,
    hasAnyScore,
    isAdminRole,
    mayEvaluate,
    parseCriteria,
    parseDueDate,
    parseGoalStatus,
    parseGoalTitle,
    parsePeriod,
    parseScores,
    parseSummary,
    periodSuggestions,
} from '../lib/evaluationRules';

/**
 * Fișa de evoluție — lib/evaluationRules.ts has the rules.
 *
 *  GET    /evaluations/me                               the player's (or selected child's) published sheets and goals
 *  GET    /evaluations/criteria                         the club's criteria (staff who evaluate)
 *  PUT    /evaluations/criteria                         admin: rename, add, reorder, archive
 *  GET    /evaluations/teams                            teams the caller evaluates, and the periods
 *  GET    /evaluations/teams/:teamId?period=            the squad with this period's sheet, the last one and goals
 *  PUT    /evaluations/teams/:teamId/players/:playerId  save a sheet (a draft until published)
 *  DELETE /evaluations/teams/:teamId/players/:playerId?period=
 *  POST   /evaluations/teams/:teamId/publish            publish this period's rated drafts; families are told
 *  POST   /evaluations/players/:playerId/goals          add a goal (at most 3 open)
 *  PATCH  /evaluations/goals/:id                        title, due date, achieved / dropped / open
 *  DELETE /evaluations/goals/:id
 *
 * Who writes: club admins, and a coach on the teams they manage
 * (coachManagesTeam). Families read only what is published, with no team
 * average or ranking. Accountants and staff have no access.
 */

const router = Router();
router.use(authenticate);

type Caller = { id: number; role: string; clubId: number };

function staffCaller(req: AuthenticatedRequest, res: Response): Caller | null {
    const user = req.user;
    if (!user) {
        res.status(403).json({ error: 'Contul tău nu are încă un profil în club.' });
        return null;
    }
    if (!mayEvaluate(user.role)) {
        res.status(403).json({ error: 'Fișele de evoluție le completează antrenorii și administratorii clubului.' });
        return null;
    }
    const clubId = resolveRequestClubId(user);
    if (clubId == null) {
        res.status(400).json({ error: 'Alege un club.' });
        return null;
    }
    return { id: user.id, role: String(user.role), clubId };
}

function idParam(raw: unknown) {
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function fail(res: Response, error: unknown, where: string) {
    console.error(`[evaluations] ${where}`, error);
    if (!res.headersSent) res.status(500).json({ error: 'Nu am putut încărca fișele de evoluție. Încearcă din nou.' });
}

function playerName(row: { firstName: string | null; lastName: string | null; name: string | null }) {
    return [row.firstName, row.lastName].filter(Boolean).join(' ').trim() || row.name?.trim() || 'Jucător';
}

/** The club's criteria, in order; the five defaults are created on first use. */
async function clubCriteria(clubId: number) {
    const load = () => db.select().from(evaluationCriteria)
        .where(eq(evaluationCriteria.clubId, clubId))
        .orderBy(asc(evaluationCriteria.sort), asc(evaluationCriteria.id));
    let rows = await load();
    if (!rows.length) {
        await db.insert(evaluationCriteria).values(DEFAULT_CRITERIA.map((label, index) => ({ clubId, label, sort: index })));
        rows = await load();
    }
    return rows;
}

const criterionView = (row: typeof evaluationCriteria.$inferSelect) => ({ id: row.id, label: row.label, archived: row.archived });

/** A team of the caller's club that the caller may evaluate. */
async function writableTeam(caller: Caller, teamId: number, res: Response) {
    const [team] = await db.select().from(teams).where(eq(teams.id, teamId)).limit(1);
    if (!team || team.clubId == null || Number(team.clubId) !== caller.clubId) {
        res.status(404).json({ error: 'Echipa nu a fost găsită.' });
        return null;
    }
    if (!isAdminRole(caller.role) && !coachManagesTeam(team.coachId, caller.id)) {
        res.status(403).json({ error: 'Poți completa fișe doar pentru echipele pe care le antrenezi.' });
        return null;
    }
    return team;
}

/** Active players of one team (primary team or membership). */
async function squad(teamId: number) {
    const [direct, members] = await Promise.all([
        db.select().from(players).where(eq(players.teamId, teamId)),
        db.select({ player: players }).from(playersToTeams).innerJoin(players, eq(players.id, playersToTeams.playerId))
            .where(eq(playersToTeams.teamId, teamId)).then((rows) => rows.map((row) => row.player)),
    ]);
    const byId = new Map<number, typeof players.$inferSelect>();
    [...direct, ...members].forEach((row) => {
        if ((row.status ?? 'active') !== 'inactive') byId.set(row.id, row);
    });
    return Array.from(byId.values()).sort((a, b) => playerName(a).localeCompare(playerName(b), 'ro'));
}

async function playerOnTeam(teamId: number, playerId: number) {
    const ids = await teamIdsOfPlayers([playerId]);
    return ids.includes(teamId);
}

/** Admin of the player's club, or the coach of one of the player's teams. */
async function mayWritePlayer(caller: Caller, playerId: number) {
    const teamIds = await teamIdsOfPlayers([playerId]);
    if (!teamIds.length) return false;
    const rows = await db.select({ id: teams.id, clubId: teams.clubId, coachId: teams.coachId }).from(teams).where(inArray(teams.id, teamIds));
    const inClub = rows.filter((row) => row.clubId != null && Number(row.clubId) === caller.clubId);
    if (!inClub.length) return false;
    return isAdminRole(caller.role) || inClub.some((row) => coachManagesTeam(row.coachId, caller.id));
}

function evaluationView(row: typeof playerEvaluations.$inferSelect) {
    return {
        id: row.id,
        teamId: row.teamId,
        period: row.period,
        status: row.status,
        scores: (row.scores ?? {}) as Record<string, number>,
        summary: row.summary ?? '',
        publishedAt: toIso(row.publishedAt),
        updatedAt: toIso(row.updatedAt),
    };
}

function goalView(row: typeof playerGoals.$inferSelect) {
    return {
        id: row.id,
        playerId: row.playerId,
        title: row.title,
        dueDate: row.dueDate ?? null,
        status: row.status,
        achievedAt: toIso(row.achievedAt),
        createdAt: toIso(row.createdAt),
    };
}

async function usedPeriods(clubId: number) {
    const rows = await db.selectDistinct({ period: playerEvaluations.period, updatedAt: playerEvaluations.updatedAt })
        .from(playerEvaluations).where(eq(playerEvaluations.clubId, clubId))
        .orderBy(desc(playerEvaluations.updatedAt)).limit(200);
    return Array.from(new Set(rows.map((row) => row.period)));
}

// ---------- families ----------

router.get('/me', async (req: AuthenticatedRequest, res) => {
    try {
        const user = req.user;
        if (!user || (user.role !== 'player' && user.role !== 'parent')) {
            return res.status(403).json({ error: 'Fișa de evoluție este pentru jucători și părinți.' });
        }
        const player = await resolveSelfPlayerForRequest(req);
        if (!player) return res.json({ player: null, criteria: [], evaluations: [], goals: [] });

        const [evaluationRows, goalRows] = await Promise.all([
            db.select({ evaluation: playerEvaluations, teamName: teams.name, coachName: users.name })
                .from(playerEvaluations)
                .innerJoin(teams, eq(teams.id, playerEvaluations.teamId))
                .leftJoin(users, eq(users.id, playerEvaluations.coachUserId))
                .where(and(eq(playerEvaluations.playerId, player.id), eq(playerEvaluations.status, 'published')))
                .orderBy(desc(playerEvaluations.publishedAt), desc(playerEvaluations.id)),
            db.select().from(playerGoals)
                .where(and(eq(playerGoals.playerId, player.id), ne(playerGoals.status, 'dropped')))
                .orderBy(asc(playerGoals.status), desc(playerGoals.createdAt)),
        ]);
        const clubIds = Array.from(new Set(evaluationRows.map((row) => row.evaluation.clubId)));
        const criteriaRows = clubIds.length
            ? await db.select().from(evaluationCriteria).where(inArray(evaluationCriteria.clubId, clubIds))
                .orderBy(asc(evaluationCriteria.sort), asc(evaluationCriteria.id))
            : [];
        res.json({
            player: { id: player.id, name: playerName(player) },
            criteria: criteriaRows.map(criterionView),
            evaluations: evaluationRows.map((row) => ({
                ...evaluationView(row.evaluation),
                teamName: row.teamName,
                coachName: row.coachName ?? null,
            })),
            goals: goalRows.map(goalView),
        });
    } catch (error) {
        fail(res, error, 'me');
    }
});

// ---------- criteria ----------

router.get('/criteria', async (req: AuthenticatedRequest, res) => {
    try {
        const caller = staffCaller(req, res);
        if (!caller) return;
        const rows = await clubCriteria(caller.clubId);
        res.json({ criteria: rows.filter((row) => !row.archived).map(criterionView) });
    } catch (error) {
        fail(res, error, 'criteria');
    }
});

router.put('/criteria', async (req: AuthenticatedRequest, res) => {
    try {
        const caller = staffCaller(req, res);
        if (!caller) return;
        if (!isAdminRole(caller.role)) return res.status(403).json({ error: 'Criteriile le schimbă administratorii clubului.' });
        const parsed = parseCriteria(req.body?.criteria);
        if (!parsed.ok) return res.status(400).json({ error: parsed.error });

        const existing = await clubCriteria(caller.clubId);
        const ownIds = new Set(existing.map((row) => row.id));
        const kept = new Set<number>();
        await db.transaction(async (tx) => {
            for (const [index, item] of parsed.value.entries()) {
                if (item.id != null && ownIds.has(item.id)) {
                    kept.add(item.id);
                    await tx.update(evaluationCriteria).set({ label: item.label, sort: index, archived: false })
                        .where(eq(evaluationCriteria.id, item.id));
                } else {
                    await tx.insert(evaluationCriteria).values({ clubId: caller.clubId, label: item.label, sort: index });
                }
            }
            const dropped = existing.filter((row) => !kept.has(row.id) && !row.archived).map((row) => row.id);
            // Archived, not deleted: old sheets still show the name.
            if (dropped.length) await tx.update(evaluationCriteria).set({ archived: true }).where(inArray(evaluationCriteria.id, dropped));
        });
        void auditRequest(req, { action: 'evaluation.criteria_saved', entityType: 'club', entityId: caller.clubId, clubId: caller.clubId, metadata: { labels: parsed.value.map((item) => item.label) } });
        const rows = await clubCriteria(caller.clubId);
        res.json({ criteria: rows.filter((row) => !row.archived).map(criterionView) });
    } catch (error) {
        fail(res, error, 'criteria save');
    }
});

// ---------- staff: teams and sheets ----------

router.get('/teams', async (req: AuthenticatedRequest, res) => {
    try {
        const caller = staffCaller(req, res);
        if (!caller) return;
        const rows = await db.select({ id: teams.id, name: teams.name, coachId: teams.coachId }).from(teams)
            .where(and(eq(teams.clubId, caller.clubId), eq(teams.isActive, true)))
            .orderBy(asc(teams.name));
        const mine = isAdminRole(caller.role) ? rows : rows.filter((row) => coachManagesTeam(row.coachId, caller.id));
        const used = await usedPeriods(caller.clubId);
        res.json({
            teams: mine.map((row) => ({ id: row.id, name: row.name })),
            periods: periodSuggestions(new Date(), used),
        });
    } catch (error) {
        fail(res, error, 'teams');
    }
});

router.get('/teams/:teamId', async (req: AuthenticatedRequest, res) => {
    try {
        const caller = staffCaller(req, res);
        if (!caller) return;
        const teamId = idParam(req.params.teamId);
        if (teamId == null) return res.status(404).json({ error: 'Echipa nu a fost găsită.' });
        const team = await writableTeam(caller, teamId, res);
        if (!team) return;
        const period = parsePeriod(req.query.period);
        if (!period.ok) return res.status(400).json({ error: period.error });

        const [criteria, roster] = await Promise.all([clubCriteria(caller.clubId), squad(teamId)]);
        const ids = roster.map((row) => row.id);
        const [sheetRows, goalRows] = ids.length
            ? await Promise.all([
                db.select().from(playerEvaluations)
                    .where(and(inArray(playerEvaluations.playerId, ids), eq(playerEvaluations.clubId, caller.clubId)))
                    .orderBy(desc(playerEvaluations.publishedAt), desc(playerEvaluations.updatedAt)),
                db.select().from(playerGoals)
                    .where(and(inArray(playerGoals.playerId, ids), eq(playerGoals.clubId, caller.clubId), ne(playerGoals.status, 'dropped')))
                    .orderBy(asc(playerGoals.createdAt)),
            ])
            : [[], []];

        res.json({
            team: { id: team.id, name: team.name },
            period: period.value,
            criteria: criteria.filter((row) => !row.archived).map(criterionView),
            archivedCriteria: criteria.filter((row) => row.archived).map(criterionView),
            players: roster.map((row) => {
                const current = sheetRows.find((sheet) => sheet.playerId === row.id && sheet.teamId === teamId && sheet.period === period.value);
                // The last published sheet of another period, on any team of the club.
                const previous = sheetRows.find((sheet) => sheet.playerId === row.id && sheet.status === 'published' && sheet.period !== period.value);
                return {
                    id: row.id,
                    name: playerName(row),
                    number: row.number ?? null,
                    evaluation: current ? evaluationView(current) : null,
                    previous: previous ? { period: previous.period, scores: (previous.scores ?? {}) as Record<string, number>, publishedAt: toIso(previous.publishedAt) } : null,
                    goals: goalRows.filter((goal) => goal.playerId === row.id).map(goalView),
                };
            }),
        });
    } catch (error) {
        fail(res, error, 'team');
    }
});

router.put('/teams/:teamId/players/:playerId', async (req: AuthenticatedRequest, res) => {
    try {
        const caller = staffCaller(req, res);
        if (!caller) return;
        const teamId = idParam(req.params.teamId);
        const playerId = idParam(req.params.playerId);
        if (teamId == null || playerId == null) return res.status(404).json({ error: 'Jucătorul nu a fost găsit.' });
        const team = await writableTeam(caller, teamId, res);
        if (!team) return;
        if (!(await playerOnTeam(teamId, playerId))) return res.status(404).json({ error: 'Jucătorul nu este în această echipă.' });

        const period = parsePeriod(req.body?.period);
        if (!period.ok) return res.status(400).json({ error: period.error });
        const criteria = await clubCriteria(caller.clubId);
        const scores = parseScores(req.body?.scores, criteria.filter((row) => !row.archived).map((row) => row.id));
        if (!scores.ok) return res.status(400).json({ error: scores.error });
        const summary = parseSummary(req.body?.summary);
        if (!summary.ok) return res.status(400).json({ error: summary.error });

        const now = new Date().toISOString();
        const [saved] = await db.insert(playerEvaluations).values({
            clubId: caller.clubId,
            playerId,
            teamId,
            coachUserId: caller.id,
            period: period.value,
            scores: scores.value,
            summary: summary.value,
            status: 'draft',
        }).onConflictDoUpdate({
            target: [playerEvaluations.playerId, playerEvaluations.teamId, playerEvaluations.period],
            // A published sheet stays published: families see the correction.
            set: { scores: scores.value, summary: summary.value, coachUserId: caller.id, updatedAt: now },
        }).returning();
        res.json({ evaluation: evaluationView(saved) });
    } catch (error) {
        fail(res, error, 'save');
    }
});

router.delete('/teams/:teamId/players/:playerId', async (req: AuthenticatedRequest, res) => {
    try {
        const caller = staffCaller(req, res);
        if (!caller) return;
        const teamId = idParam(req.params.teamId);
        const playerId = idParam(req.params.playerId);
        if (teamId == null || playerId == null) return res.status(404).json({ error: 'Fișa nu a fost găsită.' });
        const team = await writableTeam(caller, teamId, res);
        if (!team) return;
        const period = parsePeriod(req.query.period);
        if (!period.ok) return res.status(400).json({ error: period.error });
        const removed = await db.delete(playerEvaluations).where(and(
            eq(playerEvaluations.teamId, teamId),
            eq(playerEvaluations.playerId, playerId),
            eq(playerEvaluations.period, period.value),
            eq(playerEvaluations.clubId, caller.clubId),
        )).returning({ id: playerEvaluations.id });
        if (!removed.length) return res.status(404).json({ error: 'Fișa nu a fost găsită.' });
        res.json({ ok: true });
    } catch (error) {
        fail(res, error, 'delete');
    }
});

router.post('/teams/:teamId/publish', async (req: AuthenticatedRequest, res) => {
    try {
        const caller = staffCaller(req, res);
        if (!caller) return;
        const teamId = idParam(req.params.teamId);
        if (teamId == null) return res.status(404).json({ error: 'Echipa nu a fost găsită.' });
        const team = await writableTeam(caller, teamId, res);
        if (!team) return;
        const period = parsePeriod(req.body?.period);
        if (!period.ok) return res.status(400).json({ error: period.error });

        const drafts = await db.select().from(playerEvaluations).where(and(
            eq(playerEvaluations.teamId, teamId),
            eq(playerEvaluations.period, period.value),
            eq(playerEvaluations.status, 'draft'),
            eq(playerEvaluations.clubId, caller.clubId),
        ));
        // Players who left the team since are not published.
        const onTeam = new Set((await squad(teamId)).map((row) => row.id));
        const ready = drafts.filter((row) => hasAnyScore(row.scores) && onTeam.has(row.playerId));
        if (!ready.length) return res.status(409).json({ error: 'Nu există fișe completate de publicat.' });

        const now = new Date().toISOString();
        await db.update(playerEvaluations).set({ status: 'published', publishedAt: now, updatedAt: now })
            .where(inArray(playerEvaluations.id, ready.map((row) => row.id)));
        const playerIds = ready.map((row) => row.playerId);
        const notified = await notifyEvaluationPublished({ playerIds, period: period.value });
        void auditRequest(req, {
            action: 'evaluation.published', entityType: 'team', entityId: teamId, clubId: caller.clubId,
            metadata: { period: period.value, count: ready.length, team: team.name },
        });
        res.json({ published: ready.length, skipped: drafts.length - ready.length, notified });
    } catch (error) {
        fail(res, error, 'publish');
    }
});

// ---------- goals ----------

router.post('/players/:playerId/goals', async (req: AuthenticatedRequest, res) => {
    try {
        const caller = staffCaller(req, res);
        if (!caller) return;
        const playerId = idParam(req.params.playerId);
        if (playerId == null || !(await mayWritePlayer(caller, playerId))) {
            return res.status(404).json({ error: 'Jucătorul nu a fost găsit.' });
        }
        const title = parseGoalTitle(req.body?.title);
        if (!title.ok) return res.status(400).json({ error: title.error });
        const dueDate = parseDueDate(req.body?.dueDate);
        if (!dueDate.ok) return res.status(400).json({ error: dueDate.error });
        const open = await db.select({ id: playerGoals.id }).from(playerGoals)
            .where(and(eq(playerGoals.playerId, playerId), eq(playerGoals.status, 'open')));
        if (open.length >= MAX_OPEN_GOALS) {
            return res.status(409).json({ error: `Un jucător poate avea cel mult ${MAX_OPEN_GOALS} obiective în lucru. Bifează sau renunță la unul.` });
        }
        const [goal] = await db.insert(playerGoals).values({
            clubId: caller.clubId, playerId, title: title.value, dueDate: dueDate.value, createdBy: caller.id,
        }).returning();
        res.json({ goal: goalView(goal) });
    } catch (error) {
        fail(res, error, 'goal create');
    }
});

async function ownGoal(caller: Caller, rawId: unknown, res: Response) {
    const id = idParam(rawId);
    const [goal] = id == null ? [] : await db.select().from(playerGoals)
        .where(and(eq(playerGoals.id, id), eq(playerGoals.clubId, caller.clubId))).limit(1);
    if (!goal || !(await mayWritePlayer(caller, goal.playerId))) {
        res.status(404).json({ error: 'Obiectivul nu a fost găsit.' });
        return null;
    }
    return goal;
}

router.patch('/goals/:id', async (req: AuthenticatedRequest, res) => {
    try {
        const caller = staffCaller(req, res);
        if (!caller) return;
        const goal = await ownGoal(caller, req.params.id, res);
        if (!goal) return;
        const patch: Partial<typeof playerGoals.$inferInsert> = { updatedAt: new Date().toISOString() };
        if (req.body?.title !== undefined) {
            const title = parseGoalTitle(req.body.title);
            if (!title.ok) return res.status(400).json({ error: title.error });
            patch.title = title.value;
        }
        if (req.body?.dueDate !== undefined) {
            const dueDate = parseDueDate(req.body.dueDate);
            if (!dueDate.ok) return res.status(400).json({ error: dueDate.error });
            patch.dueDate = dueDate.value;
        }
        if (req.body?.status !== undefined) {
            const status = parseGoalStatus(req.body.status);
            if (!status.ok) return res.status(400).json({ error: status.error });
            if (status.value === 'open' && goal.status !== 'open') {
                const open = await db.select({ id: playerGoals.id }).from(playerGoals)
                    .where(and(eq(playerGoals.playerId, goal.playerId), eq(playerGoals.status, 'open')));
                if (open.length >= MAX_OPEN_GOALS) {
                    return res.status(409).json({ error: `Un jucător poate avea cel mult ${MAX_OPEN_GOALS} obiective în lucru.` });
                }
            }
            patch.status = status.value;
            patch.achievedAt = status.value === 'achieved' ? (goal.achievedAt ?? new Date().toISOString()) : null;
        }
        const [saved] = await db.update(playerGoals).set(patch).where(eq(playerGoals.id, goal.id)).returning();
        res.json({ goal: goalView(saved) });
    } catch (error) {
        fail(res, error, 'goal update');
    }
});

router.delete('/goals/:id', async (req: AuthenticatedRequest, res) => {
    try {
        const caller = staffCaller(req, res);
        if (!caller) return;
        const goal = await ownGoal(caller, req.params.id, res);
        if (!goal) return;
        await db.delete(playerGoals).where(eq(playerGoals.id, goal.id));
        res.json({ ok: true });
    } catch (error) {
        fail(res, error, 'goal delete');
    }
});

export default router;
