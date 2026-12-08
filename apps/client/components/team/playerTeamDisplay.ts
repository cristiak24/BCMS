import { parseApiDate } from '@/utils/dates';
import { tr, appLocale } from '../../i18n';
/**
 * Display helpers shared by the two player-side "Echipa mea" screens (team
 * picker and team detail). Kept out of the screens themselves so the event
 * icons, date format and attendance wording can't drift between them.
 */

export type EventTypeMeta = { icon: string; label: string };

export function eventTypeMeta(type: string): EventTypeMeta {
  switch (type) {
    case 'match':
      return { icon: 'sports-basketball', label: tr('Meci') };
    case 'camp':
      return { icon: 'terrain', label: tr('Cantonament') };
    case 'admin':
      return { icon: 'badge', label: tr('Administrativ') };
    case 'medical':
      return { icon: 'medical-services', label: tr('Medical') };
    default:
      return { icon: 'fitness-center', label: tr('Antrenament') };
  }
}

export function formatEventDateTime(value: string) {
  const date = parseApiDate(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(appLocale(), {
    weekday: 'short',
    // „mie., 9 dec.”: the app's one short day format, no leading zero.
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatEventDay(value: string) {
  const date = parseApiDate(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(appLocale(), { day: 'numeric', month: 'short' }).format(date);
}

export function formatEventTime(value: string) {
  const date = parseApiDate(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(appLocale(), { hour: '2-digit', minute: '2-digit' }).format(date);
}

/**
 * Wording matches the standalone "Prezență" tab exactly — medical/excused
 * counts as a marked session but not as attended, so the percentage a player
 * sees here can never contradict the one on that screen.
 */
export function attendanceStatusTone(status?: string | null) {
  const normalized = String(status ?? '').trim().toLowerCase();

  if (normalized === 'present' || normalized === 'prezent') {
    return { label: tr('Prezent'), bg: 'var(--c-success-bg)', fg: 'var(--c-success-fg)', icon: 'check-circle' as const };
  }
  if (normalized === 'late') {
    return { label: tr('Întârziat'), bg: 'var(--c-success-bg)', fg: 'var(--c-success-fg)', icon: 'check-circle' as const };
  }
  if (normalized === 'absent') {
    return { label: tr('Absent'), bg: 'var(--c-danger-bg)', fg: 'var(--c-danger-fg)', icon: 'cancel' as const };
  }
  if (normalized === 'medical' || normalized === 'excused') {
    return { label: tr('Motivat'), bg: 'var(--c-warning-bg)', fg: 'var(--c-warning-fg)', icon: 'medical-services' as const };
  }
  return { label: tr('Nemarcat'), bg: 'var(--c-surface-3)', fg: 'var(--c-muted)', icon: 'radio-button-unchecked' as const };
}

export function attendanceRateColor(rate: number | null) {
  if (rate == null) return 'var(--c-faint)';
  if (rate >= 75) return 'var(--c-success-fg)';
  if (rate >= 50) return 'var(--c-warning-fg)';
  return 'var(--c-danger-fg)';
}

export function getInitials(firstName?: string | null, lastName?: string | null) {
  const first = firstName?.trim()?.[0] ?? '';
  const last = lastName?.trim()?.[0] ?? '';
  return `${first}${last}`.toUpperCase() || '?';
}
