import { parseApiDate, isValidDate } from './dates';
import { plural } from './plural';

/** Deplasări (Val 6): small pure helpers for the transport page (server: lib/logisticsRules.ts). */

export const MAX_SEATS = 8;
export const MAX_TASK_SLOTS = 10;

export type ModeLike = { mode: 'ride' | 'own' | 'none'; rideId: number | null };

export function freeSeats(ride: { seats: number; taken: number }) {
  return Math.max(0, ride.seats - ride.taken);
}

/** „2 locuri libere”, „1 loc liber”, „plină”. */
export function freeSeatsLabel(ride: { seats: number; taken: number }) {
  const free = freeSeats(ride);
  if (!free) return 'plină';
  return free === 1 ? '1 loc liber' : `${plural(free, 'loc', 'locuri')} libere`;
}

/** The local wall-clock of an instant, as a datetime-local value ("2026-12-13T07:30"). */
export function toLocalInput(value: string | Date | null | undefined) {
  if (!value) return '';
  const date = value instanceof Date ? value : parseApiDate(value);
  if (!isValidDate(date)) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A datetime-local value back to an ISO instant; null when empty or malformed. */
export function fromLocalInput(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00`);
  return isValidDate(date) ? date.toISOString() : null;
}

/** A car's default departure: an hour before the event. */
export function defaultDeparture(eventStart: string | null) {
  if (!eventStart) return '';
  const start = parseApiDate(eventStart);
  if (!isValidDate(start)) return '';
  return toLocalInput(new Date(start.getTime() - 60 * 60 * 1000));
}

/** „07:30” — the time alone when the car leaves on the event's day, else „vin., 12 dec., 18:00”. */
export function departureLabel(departureAt: string | null, eventStart: string | null) {
  if (!departureAt) return '';
  const at = parseApiDate(departureAt);
  if (!isValidDate(at)) return '';
  const time = at.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' });
  const start = eventStart ? parseApiDate(eventStart) : null;
  if (start && isValidDate(start) && start.toDateString() === at.toDateString()) return time;
  return `${at.toLocaleDateString('ro-RO', { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`;
}

/** What the family card says about one child. */
export function childStateLabel(child: ModeLike & { firstName: string }, rides: Array<{ id: number; label: string }>) {
  if (child.mode === 'own') return `${child.firstName} merge pe cont propriu.`;
  if (child.mode === 'ride') {
    const ride = rides.find((item) => item.id === child.rideId);
    return ride ? `${child.firstName} are loc în „${ride.label}”.` : `${child.firstName} are loc într-o mașină.`;
  }
  return `${child.firstName} nu are încă transport.`;
}

export type StaffFilter = 'missing' | 'ride' | 'own' | 'not_going' | 'unanswered';

/** Which overview bucket a player falls in (same rule as the server's countTransport). */
export function staffBucket(row: { response: string | null; mode: 'ride' | 'own' | 'none' }): StaffFilter {
  if (row.response === 'not_going') return 'not_going';
  if (row.mode === 'ride') return 'ride';
  if (row.mode === 'own') return 'own';
  if (row.response === 'going' || row.response === 'maybe') return 'missing';
  return 'unanswered';
}

/** „1 din 2” for a task. */
export function taskFillLabel(task: { slots: number; filled: number }) {
  return `${task.filled} din ${task.slots}`;
}

/** The phone as a tel: link target (digits and a leading +). */
export function telHref(phone: string) {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

/** Notices that open an event's transport page (server lib/push.ts TRANSPORT_TYPES). */
export const TRANSPORT_NOTICES = ['transport_open', 'transport_reminder', 'ride_cancelled', 'transport_removed'];

/** The transport page of an event, in each role's shell (server transportPath). */
export function transportPath(role: string | null | undefined, eventId: number) {
  const normalized = String(role ?? '').toLowerCase();
  if (normalized === 'coach') return `/coach/transport/${eventId}`;
  if (normalized === 'admin' || normalized === 'superadmin') return `/admin/transport/${eventId}`;
  return `/transport/${eventId}`;
}
