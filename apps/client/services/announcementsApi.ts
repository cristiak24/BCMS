import { apiClient, apiFetch } from './apiClient';

/** Announcements (Val 5) — server routes/announcements.ts. */

export type AnnouncementScope = 'club' | 'teams';
export type AnnouncementAudience = 'everyone' | 'parents' | 'staff';
export type ReceiptState = 'confirmed' | 'opened' | 'unread' | 'no_account';

export interface Announcement {
    id: number;
    title: string;
    body: string;
    scope: AnnouncementScope;
    audience: AnnouncementAudience;
    requiresAck: boolean;
    pinned: boolean;
    pinnedUntil: string | null;
    sendAt: string | null;
    scheduled: boolean;
    editedAt: string | null;
    createdAt: string | null;
    signedAs: 'club' | 'coach';
    author: { id: number; name: string | null } | null;
    mine: boolean;
    canManage: boolean;
    teams: Array<{ id: number; name: string }>;
    document: { id: number; title: string } | null;
    read: boolean;
    readAt: string | null;
    ackedAt: string | null;
    /** Author or admin: confirmed (or read, without „Am citit”) out of total. */
    progress?: { confirmed: number; total: number } | null;
}

export interface AnnouncementList {
    items: Announcement[];
    total: number;
    offset: number;
    limit: number;
    canWrite: boolean;
}

export interface AnnouncementSummary {
    items: Announcement[];
    latestOwn: Announcement | null;
    unreadCount: number;
    total: number;
    canWrite: boolean;
}

export interface AnnouncementReceipts {
    requiresAck: boolean;
    audience: AnnouncementAudience;
    families: Array<{
        playerId: number;
        name: string;
        number: number | null;
        state: ReceiptState;
        by: { name: string; role: string; at: string | null } | null;
        accounts: number;
    }>;
    people: Array<{ userId: number; name: string; role: string; state: ReceiptState; at: string | null }>;
    totals: { confirmed: number; opened: number; unread: number; noAccount: number; total: number };
    nextReminderAt: string | null;
}

export interface AudienceCounts {
    people: number;
    players: number;
    playersWithoutAccount: number;
    staff: number;
}

export interface AnnouncementInput {
    scope: AnnouncementScope;
    audience: AnnouncementAudience;
    teamIds: number[];
    title: string;
    body: string;
    requiresAck: boolean;
    pinDays: number | null;
    /** ISO with Z; null = now. */
    sendAt: string | null;
    documentId: number | null;
}

export type AnnouncementFilter = 'all' | 'ack' | 'mine';

export const announcementsApi = {
    async list(filter: AnnouncementFilter = 'all', offset = 0, limit = 20) {
        const response = await apiClient.get<AnnouncementList>('/announcements', { params: { filter, offset, limit } });
        return response.data;
    },

    async summary() {
        const response = await apiClient.get<AnnouncementSummary>('/announcements/summary');
        return response.data;
    },

    async get(id: number) {
        const response = await apiClient.get<Announcement>(`/announcements/${id}`);
        return response.data;
    },

    async audience(target: { scope: AnnouncementScope; audience: AnnouncementAudience; teamIds: number[] }) {
        const response = await apiClient.post<AudienceCounts>('/announcements/audience', target);
        return response.data;
    },

    async create(input: AnnouncementInput) {
        const response = await apiClient.post<Announcement>('/announcements', input);
        return response.data;
    },

    async update(id: number, changes: Partial<AnnouncementInput>) {
        return apiFetch<Announcement>(`/announcements/${id}`, { method: 'PATCH', body: JSON.stringify(changes) });
    },

    async withdraw(id: number) {
        await apiClient.delete(`/announcements/${id}`);
    },

    async markRead(id: number) {
        const response = await apiClient.post<{ readAt: string | null; ackedAt: string | null }>(`/announcements/${id}/read`);
        return response.data;
    },

    async acknowledge(id: number) {
        const response = await apiClient.post<{ readAt: string | null; ackedAt: string | null }>(`/announcements/${id}/ack`);
        return response.data;
    },

    async receipts(id: number) {
        const response = await apiClient.get<AnnouncementReceipts>(`/announcements/${id}/receipts`);
        return response.data;
    },

    async remind(id: number) {
        const response = await apiClient.post<{ reminded: number; nextReminderAt: string | null }>(`/announcements/${id}/remind`);
        return response.data;
    },
};
