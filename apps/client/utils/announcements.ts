import { tr } from '../i18n';
import { formatDateTime } from './dates';
import type { Announcement, ReceiptState } from '../services/announcementsApi';

/**
 * Announcements (Val 5) — labels shared by the page, the home cards and the
 * bell. The rules live on the server (lib/announcementRules.ts).
 */

export const TITLE_MAX = 120;
export const BODY_MAX = 2000;
export const PIN_OPTIONS = [null, 3, 7, 14] as const;

/** Where each role reads announcements (the server's announcementsPath). */
export function announcementsPath(role: string | null | undefined) {
  const normalized = String(role ?? '').toLowerCase();
  if (normalized === 'coach') return '/coach/announcements';
  if (['admin', 'superadmin', 'accountant', 'staff'].includes(normalized)) return '/admin/announcements';
  return '/announcements';
}

/** „Clubul”, „Tu”, or the coach's name. */
export function signatureLabel(item: Pick<Announcement, 'signedAs' | 'author' | 'mine'>) {
  if (item.mine) return tr('Tu');
  if (item.signedAs === 'club' || !item.author?.name) return tr('Clubul');
  return item.author.name;
}

/** Who it is for: „tot clubul”, „U14 Băieți, U16 Băieți”, with „doar părinți” / „doar staff”. */
export function targetLabel(item: Pick<Announcement, 'scope' | 'audience' | 'teams'>) {
  const where = item.scope === 'club'
    ? tr('tot clubul')
    : item.teams.map((team) => team.name).filter(Boolean).join(', ') || tr('echipe');
  if (item.audience === 'parents') return tr('{0} · doar părinți', { '0': where });
  if (item.audience === 'staff') return tr('{0} · doar staff', { '0': where });
  return where;
}

/** „Clubul · tot clubul · 29 nov., 09:12” (scheduled: „Programat · 15 dec., 10:00”). */
export function metaLine(item: Announcement) {
  const when = formatDateTime(item.sendAt);
  return [signatureLabel(item), targetLabel(item), item.scheduled ? tr('programat pentru {0}', { '0': when }) : when]
    .filter(Boolean)
    .join(' · ');
}

export type TextPart = { text: string; url?: string };

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"']+/gi;

/** Plain text with its web links marked, so they can be shown as links. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    // A sentence's full stop or a closing bracket is not part of the link.
    const url = match[0].replace(/[.,;:!?)\]]+$/, '');
    const start = match.index ?? 0;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: url, url });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

/** A player's (or staff member's) state, for the receipts list. */
export function receiptLabel(state: ReceiptState, requiresAck: boolean) {
  if (state === 'no_account') return tr('Fără cont');
  if (state === 'unread') return tr('Necitit');
  if (state === 'opened') return tr('Deschis, neconfirmat');
  return requiresAck ? tr('Confirmat') : tr('Citit');
}

export function receiptTone(state: ReceiptState): 'success' | 'warning' | 'neutral' {
  if (state === 'confirmed') return 'success';
  if (state === 'opened') return 'warning';
  return 'neutral';
}

/** „15 din 19” for the progress bar. */
export function progressLabel(progress: { confirmed: number; total: number } | null | undefined, requiresAck: boolean) {
  if (!progress) return '';
  return requiresAck
    ? tr('confirmat pentru {0} din {1}', { '0': progress.confirmed, '1': progress.total })
    : tr('citit pentru {0} din {1}', { '0': progress.confirmed, '1': progress.total });
}

export function pinLabel(days: number | null) {
  return days == null ? tr('Nu') : tr('{0} zile', { '0': days });
}
