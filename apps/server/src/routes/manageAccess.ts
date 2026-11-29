import { Router } from 'express';
import { requireClubAdmin } from '../lib/requestContext';
import { authenticate, type AuthenticatedRequest } from '../middleware/auth';
import {
    approveManageAccessRequest,
    denyManageAccessRequest,
    ensureClubForUser,
    NoClubError,
    generateClubInviteLink,
    getActiveClubInviteLink,
    InviteTeamError,
    listManageAccessRequests,
} from '../lib/manageAccessService';
import { clientIp, rateLimit } from '../middleware/rateLimit';
import { sendRouteError } from '../lib/httpErrors';
import { writeAuditLog } from '../services/auditService';
import type { InviteRole } from '../types/manageAccess';
import { createClubInviteCode, listClubInviteCodes, revokeClubInviteCode } from '../lib/clubInviteCodes';

const router = Router();

router.use(authenticate);

/** undefined = not given (any team), null = given but invalid. */
function readTeamId(value: unknown): number | null | undefined {
    if (value == null || value === '') return undefined;
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function readInviteRole(value: unknown): InviteRole | null {
    return value === 'player' || value === 'parent' || value === 'coach' ? value : null;
}

// A parent's children, or a player themselves, can wait for approval on a
// specific team; a coach or accountant request has no team to land on.
const TEAM_SCOPED_ROLES: InviteRole[] = ['parent', 'player'];
const TEAM_ROLE_ERROR = 'Echipa se poate alege doar pentru invitațiile părinților sau ale jucătorilor.';

router.get('/requests', async (req, res) => {
    const user = await requireClubAdmin(req, res);

    if (!user) {
        return;
    }

    try {
        const requests = await listManageAccessRequests(user);
        res.json(requests);
    } catch (error) {
        if (error instanceof NoClubError) return res.status(400).json({ error: error.message });
        console.error('Failed to list access requests:', error);
        res.status(500).json({ error: 'Could not load access requests.' });
    }
});

const mutateLimiter = rateLimit({ bucket: 'manage-access:mutate', limit: 30, windowMs: 60_000 });
const inviteLimiter = rateLimit({ bucket: 'manage-access:invite', limit: 10, windowMs: 60_000 });

function parseId(value: string): number | null {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

router.post('/requests/:id/approve', mutateLimiter, async (req: AuthenticatedRequest, res) => {
    const user = await requireClubAdmin(req, res);

    if (!user) {
        return;
    }

    const requestId = parseId(String(req.params.id));
    if (requestId == null) {
        res.status(400).json({ error: 'Invalid request id.' });
        return;
    }

    try {
        const result = await approveManageAccessRequest(user, requestId);
        await writeAuditLog({
            action: 'manage_access.request_approved',
            entityType: 'access_request',
            entityId: result.requestId,
            actorUserId: user.id,
            actorUid: req.clerkUser?.uid ?? null,
            actorRole: user.role ?? null,
            clubId: result.clubId,
            metadata: { targetUserId: result.targetUserId, role: result.role },
            ipAddress: clientIp(req),
            userAgent: req.get('user-agent') ?? null,
        });
        res.status(204).end();
    } catch (error) {
        if (error instanceof NoClubError) return res.status(400).json({ error: error.message });
        const status = error instanceof Error && error.message.includes('not found') ? 404 : 400;
        sendRouteError(res, error, { status, fallback: 'Nu am putut aproba cererea.', log: 'Approve access request failed:' });
    }
});

router.post('/requests/:id/deny', mutateLimiter, async (req: AuthenticatedRequest, res) => {
    const user = await requireClubAdmin(req, res);

    if (!user) {
        return;
    }

    const requestId = parseId(String(req.params.id));
    if (requestId == null) {
        res.status(400).json({ error: 'Invalid request id.' });
        return;
    }

    try {
        const result = await denyManageAccessRequest(user, requestId);
        await writeAuditLog({
            action: 'manage_access.request_denied',
            entityType: 'access_request',
            entityId: result.requestId,
            actorUserId: user.id,
            actorUid: req.clerkUser?.uid ?? null,
            actorRole: user.role ?? null,
            clubId: result.clubId,
            metadata: { targetUserId: result.targetUserId, role: result.role },
            ipAddress: clientIp(req),
            userAgent: req.get('user-agent') ?? null,
        });
        res.status(204).end();
    } catch (error) {
        if (error instanceof NoClubError) return res.status(400).json({ error: error.message });
        const status = error instanceof Error && error.message.includes('not found') ? 404 : 400;
        sendRouteError(res, error, { status, fallback: 'Nu am putut respinge cererea.', log: 'Deny access request failed:' });
    }
});

router.get('/invite-links/active', async (req, res) => {
    const user = await requireClubAdmin(req, res);

    if (!user) {
        return;
    }

    const role = readInviteRole(req.query.role);
    if (!role) {
        res.status(400).json({ error: 'A valid role is required.' });
        return;
    }

    const teamId = readTeamId(req.query.teamId);
    if (teamId === null || (teamId !== undefined && !TEAM_SCOPED_ROLES.includes(role))) {
        res.status(400).json({ error: teamId === null ? 'Echipa nu este validă.' : TEAM_ROLE_ERROR });
        return;
    }

    try {
        const inviteLink = await getActiveClubInviteLink(user, role, teamId);
        res.json(inviteLink);
    } catch (error) {
        if (error instanceof NoClubError) return res.status(400).json({ error: error.message });
        if (error instanceof InviteTeamError) {
            res.status(400).json({ error: error.message });
            return;
        }
        console.error('Failed to load active invite link:', error);
        res.status(500).json({ error: 'Could not load the invite link.' });
    }
});

router.post('/invite-links/generate', inviteLimiter, async (req: AuthenticatedRequest, res) => {
    const user = await requireClubAdmin(req, res);

    if (!user) {
        return;
    }

    const role = readInviteRole(req.body?.role);
    if (!role) {
        res.status(400).json({ error: 'A valid role is required.' });
        return;
    }

    const rawInterval = req.body?.refreshIntervalMinutes;
    if (rawInterval != null && !Number.isFinite(Number(rawInterval))) {
        res.status(400).json({ error: 'Refresh interval must be a number.' });
        return;
    }

    const teamId = readTeamId(req.body?.teamId);
    if (teamId === null || (teamId !== undefined && !TEAM_SCOPED_ROLES.includes(role))) {
        res.status(400).json({ error: teamId === null ? 'Echipa nu este validă.' : TEAM_ROLE_ERROR });
        return;
    }

    try {
        const inviteLink = await generateClubInviteLink(user, role, Number(rawInterval), teamId);
        await writeAuditLog({
            action: 'manage_access.invite_link_generated',
            entityType: 'invite_link',
            entityId: inviteLink.id,
            actorUserId: user.id,
            actorUid: req.clerkUser?.uid ?? null,
            actorRole: user.role ?? null,
            clubId: inviteLink.clubId,
            metadata: { role: inviteLink.role, refreshIntervalMinutes: inviteLink.refreshIntervalMinutes, teamId: inviteLink.teamId },
            ipAddress: clientIp(req),
            userAgent: req.get('user-agent') ?? null,
        });
        res.status(201).json(inviteLink);
    } catch (error) {
        if (error instanceof NoClubError) return res.status(400).json({ error: error.message });
        if (error instanceof InviteTeamError) {
            res.status(400).json({ error: error.message });
            return;
        }
        console.error('Failed to generate invite link:', error);
        res.status(500).json({ error: 'Could not generate the invite link.' });
    }
});

// ── Short club invite codes ─────────────────────────────────────────────────

router.get('/invite-codes', async (req, res) => {
    const user = await requireClubAdmin(req, res);
    if (!user) {
        return;
    }

    try {
        const club = await ensureClubForUser(user);
        res.json(await listClubInviteCodes(club.id));
    } catch (error) {
        if (error instanceof NoClubError) return res.status(400).json({ error: error.message });
        console.error('Failed to list invite codes:', error);
        res.status(500).json({ error: 'Could not load invite codes.' });
    }
});

router.post('/invite-codes', inviteLimiter, async (req: AuthenticatedRequest, res) => {
    const user = await requireClubAdmin(req, res);
    if (!user) {
        return;
    }

    const role = readInviteRole(req.body?.role);
    if (!role) {
        res.status(400).json({ error: 'A valid role is required.' });
        return;
    }

    const teamId = readTeamId(req.body?.teamId);
    if (teamId === null || (teamId !== undefined && role !== 'parent')) {
        res.status(400).json({ error: teamId === null ? 'Echipa nu este validă.' : 'Echipa se poate alege doar pentru invitațiile părinților.' });
        return;
    }

    try {
        const club = await ensureClubForUser(user);
        const code = await createClubInviteCode({
            clubId: club.id,
            role,
            teamId,
            expiresInHours: Number(req.body?.expiresInHours),
            maxUses: Number(req.body?.maxUses),
            createdBy: user.id,
        });
        await writeAuditLog({
            action: 'manage_access.invite_code_created',
            entityType: 'club_invite_code',
            entityId: code.id,
            actorUserId: user.id,
            actorUid: req.clerkUser?.uid ?? null,
            actorRole: user.role ?? null,
            clubId: club.id,
            metadata: { role: code.role, maxUses: code.maxUses, expiresAt: code.expiresAt, teamId: code.teamId },
            ipAddress: clientIp(req),
            userAgent: req.get('user-agent') ?? null,
        });
        res.status(201).json(code);
    } catch (error) {
        if (error instanceof NoClubError) return res.status(400).json({ error: error.message });
        sendRouteError(res, error, { fallback: 'Nu am putut crea codul de invitație.', log: 'Failed to create invite code:' });
    }
});

router.post('/invite-codes/:id/revoke', mutateLimiter, async (req: AuthenticatedRequest, res) => {
    const user = await requireClubAdmin(req, res);
    if (!user) {
        return;
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'Invalid invite code id.' });
        return;
    }

    try {
        const club = await ensureClubForUser(user);
        const revoked = await revokeClubInviteCode(club.id, id);
        if (!revoked) {
            res.status(404).json({ error: 'Invite code not found or already revoked.' });
            return;
        }
        await writeAuditLog({
            action: 'manage_access.invite_code_revoked',
            entityType: 'club_invite_code',
            entityId: id,
            actorUserId: user.id,
            actorUid: req.clerkUser?.uid ?? null,
            actorRole: user.role ?? null,
            clubId: club.id,
            metadata: null,
            ipAddress: clientIp(req),
            userAgent: req.get('user-agent') ?? null,
        });
        res.json(revoked);
    } catch (error) {
        if (error instanceof NoClubError) return res.status(400).json({ error: error.message });
        console.error('Failed to revoke invite code:', error);
        res.status(500).json({ error: 'Could not revoke the invite code.' });
    }
});

export default router;
