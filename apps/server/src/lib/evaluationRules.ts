/**
 * Fișa de evoluție — the pure rules (evaluationRules.test.ts).
 *
 *  - Four named levels, never a number shown to families: Început, În lucru,
 *    Sigur, Model (stored as 1–4).
 *  - One set of criteria per club: five defaults, which admins rename, add to
 *    (at most 8 active), reorder and archive. Archived ones stay readable on
 *    old evaluations.
 *  - A period is free text with suggestions („Toamnă 2026”).
 *  - Families see published evaluations only, and no team average or ranking.
 *  - Goals: at most 3 open per player; only staff mark one achieved or drop it.
 */

export const LEVELS = [1, 2, 3, 4] as const;
export type Level = (typeof LEVELS)[number];

export const DEFAULT_CRITERIA = ['Dribling', 'Aruncare', 'Pase și vedere', 'Apărare', 'Efort și atitudine'];

export const MAX_CRITERIA = 8;
export const CRITERION_MIN = 2;
export const CRITERION_MAX = 60;
export const PERIOD_MIN = 2;
export const PERIOD_MAX = 40;
export const SUMMARY_MAX = 600;
export const GOAL_MIN = 3;
export const GOAL_MAX = 140;
export const MAX_OPEN_GOALS = 3;

export type EvaluationStatus = 'draft' | 'published';
export type GoalStatus = 'open' | 'achieved' | 'dropped';

type Ok<T> = { ok: true; value: T };
type Err = { ok: false; error: string };
export type Parsed<T> = Ok<T> | Err;

const ok = <T>(value: T): Ok<T> => ({ ok: true, value });
const err = (error: string): Err => ({ ok: false, error });

function clean(raw: unknown) {
    return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
}

export function isAdminRole(role: unknown) {
    return role === 'admin' || role === 'superadmin';
}

/** Roles that fill in evaluations (on the teams they may write to). */
export function mayEvaluate(role: unknown) {
    return isAdminRole(role) || role === 'coach';
}

export function parsePeriod(raw: unknown): Parsed<string> {
    const value = clean(raw);
    if (value.length < PERIOD_MIN) return err('Alege perioada evaluării, de exemplu „Toamnă 2026”.');
    if (value.length > PERIOD_MAX) return err(`Perioada poate avea cel mult ${PERIOD_MAX} de caractere.`);
    return ok(value);
}

/**
 * The levels given, keyed by criterion id. A missing, null or 0 level means
 * „not rated yet”. Unknown criteria and levels outside 1–4 are refused.
 */
export function parseScores(raw: unknown, criterionIds: Iterable<number>): Parsed<Record<string, Level>> {
    if (raw == null) return ok({});
    if (typeof raw !== 'object' || Array.isArray(raw)) return err('Nivelurile nu sunt valide.');
    const allowed = new Set(Array.from(criterionIds, Number));
    const scores: Record<string, Level> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        const id = Number(key);
        if (!Number.isInteger(id) || !allowed.has(id)) return err('Un criteriu nu mai există. Reîncarcă pagina.');
        if (value == null || value === 0) continue;
        const level = Number(value);
        if (!LEVELS.includes(level as Level)) return err('Nivelurile sunt de la „Început” la „Model”.');
        scores[String(id)] = level as Level;
    }
    return ok(scores);
}

export function parseSummary(raw: unknown): Parsed<string> {
    if (raw == null) return ok('');
    if (typeof raw !== 'string') return err('Mesajul nu este valid.');
    const value = raw.replace(/\r\n/g, '\n').trim();
    if (value.length > SUMMARY_MAX) return err(`Mesajul poate avea cel mult ${SUMMARY_MAX} de caractere.`);
    return ok(value);
}

export function parseGoalTitle(raw: unknown): Parsed<string> {
    const value = clean(raw);
    if (value.length < GOAL_MIN) return err('Scrie obiectivul în câteva cuvinte.');
    if (value.length > GOAL_MAX) return err(`Obiectivul poate avea cel mult ${GOAL_MAX} de caractere.`);
    return ok(value);
}

/** „YYYY-MM-DD” or nothing. */
export function parseDueDate(raw: unknown): Parsed<string | null> {
    if (raw == null || raw === '') return ok(null);
    if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return err('Termenul nu este o dată validă.');
    const date = new Date(`${raw}T12:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) return err('Termenul nu este o dată validă.');
    return ok(raw);
}

export function parseGoalStatus(raw: unknown): Parsed<GoalStatus> {
    return raw === 'open' || raw === 'achieved' || raw === 'dropped' ? ok(raw) : err('Starea obiectivului nu este validă.');
}

export type CriterionInput = { id: number | null; label: string };

/** The admin's list, in the order to show: 1–8 distinct labels. */
export function parseCriteria(raw: unknown): Parsed<CriterionInput[]> {
    if (!Array.isArray(raw)) return err('Lista de criterii nu este validă.');
    if (!raw.length) return err('Păstrează cel puțin un criteriu.');
    if (raw.length > MAX_CRITERIA) return err(`Poți avea cel mult ${MAX_CRITERIA} criterii.`);
    const seen = new Set<string>();
    const list: CriterionInput[] = [];
    for (const item of raw) {
        const label = clean((item as { label?: unknown })?.label);
        if (label.length < CRITERION_MIN) return err('Fiecare criteriu are nevoie de un nume.');
        if (label.length > CRITERION_MAX) return err(`Numele unui criteriu poate avea cel mult ${CRITERION_MAX} de caractere.`);
        const key = label.toLocaleLowerCase('ro');
        if (seen.has(key)) return err(`„${label}” apare de două ori.`);
        seen.add(key);
        const id = Number((item as { id?: unknown })?.id);
        list.push({ id: Number.isInteger(id) && id > 0 ? id : null, label });
    }
    return ok(list);
}

/** Rated on at least one criterion: what „Publică” sends. */
export function hasAnyScore(scores: unknown) {
    return Boolean(scores && typeof scores === 'object' && Object.values(scores as Record<string, unknown>).some((value) => LEVELS.includes(Number(value) as Level)));
}

/** Every active criterion rated. */
export function isComplete(scores: unknown, criterionIds: number[]) {
    if (!criterionIds.length || !scores || typeof scores !== 'object') return false;
    const map = scores as Record<string, unknown>;
    return criterionIds.every((id) => LEVELS.includes(Number(map[String(id)]) as Level));
}

const MONTH_SEASON = ['Iarnă', 'Iarnă', 'Primăvară', 'Primăvară', 'Primăvară', 'Vară', 'Vară', 'Toamnă', 'Toamnă', 'Toamnă', 'Toamnă', 'Toamnă'];

/** „Toamnă 2026” for August–December 2026 (the half before the winter break). */
export function periodFor(date: Date) {
    return `${MONTH_SEASON[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** The current period first, then the ones the club already used (newest first). */
export function periodSuggestions(now: Date, used: string[] = []) {
    return Array.from(new Set([periodFor(now), ...used].map((value) => clean(value)).filter(Boolean)));
}
