/**
 * PATCH /api/profile/me field rules (routes/profile.ts) — pure, see
 * profileInput.test.ts. An empty first name ("" → the name became just
 * "Popescu") and any language string ("klingon") used to be stored (R3-21).
 */

/** What the profile's language picker offers (components/profile/ProfileForm.tsx). */
export const PROFILE_LANGUAGES = ['ro', 'en'] as const;

type Check = { ok: true } | { ok: false; error: string };

export function checkProfileFields(fields: { firstName?: string; lastName?: string; preferredLanguage?: string | null }): Check {
    if (fields.firstName !== undefined && !fields.firstName.trim()) {
        return { ok: false, error: 'Prenumele nu poate fi gol.' };
    }
    if (fields.lastName !== undefined && !fields.lastName.trim()) {
        return { ok: false, error: 'Numele nu poate fi gol.' };
    }
    const language = fields.preferredLanguage;
    if (typeof language === 'string' && language.trim() && !(PROFILE_LANGUAGES as readonly string[]).includes(language.trim().toLowerCase())) {
        return { ok: false, error: 'Limba aleasă nu este disponibilă.' };
    }
    return { ok: true };
}

export type RegistrationFields = { firstName: string; lastName: string; phone: string | null; dateOfBirth: string | null };

/**
 * POST /api/invitations/registration/complete — the same rules as PATCH
 * /api/profile/me (names not empty, at most 80 characters, phone at most 32 of
 * digits and + ( ) - spaces). The route took any value before (audit P3-11).
 */
export function checkRegistrationFields(body: unknown): { ok: true; data: RegistrationFields } | { ok: false; error: string } {
    const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    if (typeof input.firstName !== 'string' || typeof input.lastName !== 'string') {
        return { ok: false, error: 'Completează prenumele și numele.' };
    }
    const firstName = input.firstName.trim().replace(/\s+/g, ' ');
    const lastName = input.lastName.trim().replace(/\s+/g, ' ');
    const names = checkProfileFields({ firstName, lastName });
    if (!names.ok) return names;
    if (firstName.length > 80 || lastName.length > 80) {
        return { ok: false, error: 'Prenumele și numele pot avea cel mult 80 de caractere.' };
    }
    let phone: string | null = null;
    if (input.phone != null && input.phone !== '') {
        if (typeof input.phone !== 'string' || !/^[+()\d\s-]{6,32}$/.test(input.phone.trim())) {
            return { ok: false, error: 'Numărul de telefon nu este valid.' };
        }
        phone = input.phone.trim();
    }
    let dateOfBirth: string | null = null;
    if (input.dateOfBirth != null && input.dateOfBirth !== '') {
        if (typeof input.dateOfBirth !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.dateOfBirth.trim())) {
            return { ok: false, error: 'Data nașterii nu este validă.' };
        }
        dateOfBirth = input.dateOfBirth.trim();
    }
    return { ok: true, data: { firstName, lastName, phone, dateOfBirth } };
}
