import { tr } from '../i18n';

/**
 * Fișa de evoluție: four named levels (never a number for families) and the
 * comparison with the last published sheet. Pure; see evaluations.test.ts.
 */

export const LEVELS = [1, 2, 3, 4] as const;

export function levelLabel(level: number | null | undefined) {
  switch (level) {
    case 1: return tr('Început');
    case 2: return tr('În lucru');
    case 3: return tr('Sigur');
    case 4: return tr('Model');
    default: return tr('Fără nivel');
  }
}

/** Up, down or same against the earlier level; null when either is missing. */
export function trend(current: number | null | undefined, previous: number | null | undefined): 'up' | 'down' | 'same' | null {
  if (!current || !previous) return null;
  if (current > previous) return 'up';
  if (current < previous) return 'down';
  return 'same';
}

export function ratedCount(scores: Record<string, number> | null | undefined, criterionIds: number[]) {
  if (!scores) return 0;
  return criterionIds.filter((id) => LEVELS.includes(Number(scores[String(id)]) as 1)).length;
}

export type SheetState = 'published' | 'draft' | 'empty';

/** Where a player's sheet for the chosen period stands. */
export function sheetState(evaluation: { status: string; scores: Record<string, number> } | null | undefined, criterionIds: number[]): SheetState {
  if (!evaluation) return 'empty';
  if (evaluation.status === 'published') return 'published';
  return ratedCount(evaluation.scores, criterionIds) > 0 ? 'draft' : 'empty';
}

export function sheetStateLabel(state: SheetState) {
  return state === 'published' ? tr('Publicată') : state === 'draft' ? tr('Ciornă') : tr('Neîncepută');
}

/** The suggested period for a date: „Toamnă 2026” for August–December (as the server). */
export function periodFor(date: Date) {
  const seasons = ['Iarnă', 'Iarnă', 'Primăvară', 'Primăvară', 'Primăvară', 'Vară', 'Vară', 'Toamnă', 'Toamnă', 'Toamnă', 'Toamnă', 'Toamnă'];
  return `${seasons[date.getMonth()]} ${date.getFullYear()}`;
}

export const SUMMARY_MAX = 600;
export const MAX_OPEN_GOALS = 3;
