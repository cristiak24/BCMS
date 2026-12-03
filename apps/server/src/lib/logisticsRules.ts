import { toDate } from './dateUtils';

/**
 * Deplasări (Val 6): transport to an event and help at home matches.
 *
 *  - Staff (the club admin, the coach who manages the event) open the
 *    transport list on an event. Families then offer cars and book a seat for
 *    their own child, or say the child gets there on their own.
 *  - Each child has at most one choice per event (a seat or „pe cont propriu”).
 *  - Other families see only initials; the driver and staff see names, and a
 *    phone number is shown only between a driver and the families in their car.
 *  - Staff add tasks („Masa oficială”, 2 locuri); parents sign up.
 *  - Nothing changes once the event has started or if it was cancelled.
 *
 * The club does not organise the trip: TRANSPORT_TERMS is shown wherever a
 * family offers or books a seat.
 */

export const TRANSPORT_TERMS = 'Transportul e o înțelegere între familii. Clubul nu organizează deplasarea și nu răspunde de ea.';

export const MAX_SEATS = 8;
export const MAX_RIDES_PER_EVENT = 20;
export const MAX_TASKS_PER_EVENT = 10;
export const MAX_TASK_SLOTS = 10;
export const LABEL_MAX = 80;
export const PLACE_MAX = 120;
export const NOTE_MAX = 200;
export const TASK_TITLE_MAX = 80;
/** A car leaves at most two days before the event. */
export const DEPARTURE_WINDOW_MS = 48 * 60 * 60 * 1000;
/** One transport reminder per event in this window. */
export const TRANSPORT_REMINDER_COOLDOWN_MS = 12 * 60 * 60 * 1000;

export const LOGISTICS_CLOSED_MESSAGE = 'Evenimentul a început sau a fost anulat: lista nu se mai schimbă.';

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function clean(value: unknown) {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** Changes are taken until the event starts, and never on a cancelled one. */
export function logisticsOpen(event: { startTime: unknown; status?: unknown }, now: Date = new Date()) {
    if (String(event.status ?? '').toLowerCase() === 'cancelled') return false;
    const start = toDate(event.startTime);
    return start != null && now.getTime() < start.getTime();
}

export type RideInput = {
    label: string | null;
    seats: number;
    departurePlace: string;
    departureAt: string | null;
    note: string | null;
};

/**
 * POST/PATCH body of a car. `departureAt` is an ISO instant (the client sends
 * the local time as UTC); it must fall in the two days before the event.
 */
export function parseRideInput(body: unknown, eventStart: unknown): Parsed<RideInput> {
    const raw = (body ?? {}) as Record<string, unknown>;
    const seats = Number(raw.seats);
    if (!Number.isInteger(seats) || seats < 1 || seats > MAX_SEATS) {
        return { ok: false, error: `Locurile pentru copii sunt între 1 și ${MAX_SEATS}.` };
    }
    const departurePlace = clean(raw.departurePlace);
    if (departurePlace.length < 2) return { ok: false, error: 'Scrie de unde pleacă mașina.' };
    if (departurePlace.length > PLACE_MAX) return { ok: false, error: `Locul de plecare poate avea cel mult ${PLACE_MAX} de caractere.` };
    const label = clean(raw.label);
    if (label.length > LABEL_MAX) return { ok: false, error: `Numele mașinii poate avea cel mult ${LABEL_MAX} de caractere.` };
    const note = clean(raw.note);
    if (note.length > NOTE_MAX) return { ok: false, error: `Nota poate avea cel mult ${NOTE_MAX} de caractere.` };

    let departureAt: string | null = null;
    if (raw.departureAt != null && raw.departureAt !== '') {
        const at = toDate(raw.departureAt);
        const start = toDate(eventStart);
        if (!at) return { ok: false, error: 'Ora de plecare nu e validă.' };
        if (start && (at.getTime() > start.getTime() || start.getTime() - at.getTime() > DEPARTURE_WINDOW_MS)) {
            return { ok: false, error: 'Ora de plecare trebuie să fie în cele două zile dinaintea evenimentului.' };
        }
        departureAt = at.toISOString();
    }
    return { ok: true, value: { label: label || null, seats, departurePlace, departureAt, note: note || null } };
}

export type TransportChoice = { mode: 'ride'; rideId: number } | { mode: 'own' } | { mode: 'none' };

/** PUT /events/:id/choice — a seat in a car, „pe cont propriu” or nothing. */
export function parseChoice(body: unknown): Parsed<{ playerId: number | null; choice: TransportChoice }> {
    const raw = (body ?? {}) as Record<string, unknown>;
    const playerId = raw.playerId == null ? null : Number(raw.playerId);
    if (playerId != null && (!Number.isInteger(playerId) || playerId <= 0)) return { ok: false, error: 'Jucător invalid.' };
    if (raw.mode === 'own') return { ok: true, value: { playerId, choice: { mode: 'own' } } };
    if (raw.mode === 'none') return { ok: true, value: { playerId, choice: { mode: 'none' } } };
    if (raw.mode === 'ride') {
        const rideId = Number(raw.rideId);
        if (!Number.isInteger(rideId) || rideId <= 0) return { ok: false, error: 'Alege o mașină.' };
        return { ok: true, value: { playerId, choice: { mode: 'ride', rideId } } };
    }
    return { ok: false, error: 'Alege o mașină, „Pe cont propriu” sau „Fără transport”.' };
}

export function parseTaskInput(body: unknown): Parsed<{ title: string; slots: number }> {
    const raw = (body ?? {}) as Record<string, unknown>;
    const title = clean(raw.title);
    if (title.length < 3) return { ok: false, error: 'Scrie sarcina în cel puțin 3 caractere.' };
    if (title.length > TASK_TITLE_MAX) return { ok: false, error: `Sarcina poate avea cel mult ${TASK_TITLE_MAX} de caractere.` };
    const slots = Number(raw.slots);
    if (!Number.isInteger(slots) || slots < 1 || slots > MAX_TASK_SLOTS) {
        return { ok: false, error: `Locurile sunt între 1 și ${MAX_TASK_SLOTS}.` };
    }
    return { ok: true, value: { title, slots } };
}

/** „Andrei Popescu” → „A. P.”: how other families see a passenger. */
export function initials(firstName: string | null | undefined, lastName: string | null | undefined, name?: string | null) {
    const parts = [firstName, lastName].map((part) => (part ?? '').trim()).filter(Boolean);
    const words = parts.length ? parts : (name ?? '').trim().split(/\s+/).filter(Boolean);
    const letters = words.slice(0, 2).map((word) => `${word.charAt(0).toLocaleUpperCase('ro-RO')}.`);
    return letters.join(' ') || '?';
}

/** First name only (volunteers as other families see them). */
export function firstNameOf(name: string | null | undefined) {
    return (name ?? '').trim().split(/\s+/)[0] || '?';
}

export type TransportMode = 'ride' | 'own' | 'none';

export type TransportCounts = { inRide: number; own: number; missing: number; notGoing: number; unanswered: number };

/**
 * The coach's overview. „Fără transport” (missing) = said „Vin” or „Poate”
 * and has neither a seat nor „pe cont propriu”. A child who said „Nu vin” is
 * never missing, whatever else is set; one who hasn't answered is counted
 * apart, so the coach knows the list may grow.
 */
export function countTransport(rows: Array<{ response: string | null; mode: TransportMode }>): TransportCounts {
    const counts: TransportCounts = { inRide: 0, own: 0, missing: 0, notGoing: 0, unanswered: 0 };
    for (const row of rows) {
        if (row.response === 'not_going') { counts.notGoing += 1; continue; }
        if (row.mode === 'ride') counts.inRide += 1;
        else if (row.mode === 'own') counts.own += 1;
        else if (row.response === 'going' || row.response === 'maybe') counts.missing += 1;
        else counts.unanswered += 1;
    }
    return counts;
}

/** Players a reminder goes to: answered „Vin”/„Poate”, no transport yet. */
export function needsTransport(row: { response: string | null; mode: TransportMode }) {
    return (row.response === 'going' || row.response === 'maybe') && row.mode === 'none';
}

/** A car can't shrink below the children already in it. */
export function seatsFit(seats: number, taken: number) {
    return seats >= taken;
}
