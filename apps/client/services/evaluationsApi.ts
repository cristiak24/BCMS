import { apiClient, apiFetch } from './apiClient';

/** Fișa de evoluție — server routes/evaluations.ts. */

export type Level = 1 | 2 | 3 | 4;
export type Scores = Record<string, number>;

export interface Criterion {
    id: number;
    label: string;
    archived: boolean;
}

export interface Evaluation {
    id: number;
    teamId: number;
    period: string;
    status: 'draft' | 'published';
    scores: Scores;
    summary: string;
    publishedAt: string | null;
    updatedAt: string | null;
}

export interface Goal {
    id: number;
    playerId: number;
    title: string;
    dueDate: string | null;
    status: 'open' | 'achieved' | 'dropped';
    achievedAt: string | null;
    createdAt: string | null;
}

export interface SquadPlayer {
    id: number;
    name: string;
    number: number | null;
    evaluation: Evaluation | null;
    previous: { period: string; scores: Scores; publishedAt: string | null } | null;
    goals: Goal[];
}

export interface TeamSheet {
    team: { id: number; name: string };
    period: string;
    criteria: Criterion[];
    archivedCriteria: Criterion[];
    players: SquadPlayer[];
}

export interface MyEvolution {
    player: { id: number; name: string } | null;
    criteria: Criterion[];
    evaluations: Array<Evaluation & { teamName: string; coachName: string | null }>;
    goals: Goal[];
}

export const evaluationsApi = {
    async mine() {
        return (await apiClient.get<MyEvolution>('/evaluations/me')).data;
    },
    async criteria() {
        return (await apiClient.get<{ criteria: Criterion[] }>('/evaluations/criteria')).data.criteria;
    },
    async saveCriteria(criteria: Array<{ id?: number; label: string }>) {
        return (await apiClient.put<{ criteria: Criterion[] }>('/evaluations/criteria', { criteria })).data.criteria;
    },
    async teams() {
        return (await apiClient.get<{ teams: Array<{ id: number; name: string }>; periods: string[] }>('/evaluations/teams')).data;
    },
    async team(teamId: number, period: string) {
        return (await apiClient.get<TeamSheet>(`/evaluations/teams/${teamId}`, { params: { period } })).data;
    },
    async save(teamId: number, playerId: number, input: { period: string; scores: Scores; summary: string }) {
        return (await apiClient.put<{ evaluation: Evaluation }>(`/evaluations/teams/${teamId}/players/${playerId}`, input)).data.evaluation;
    },
    async publish(teamId: number, period: string) {
        return (await apiClient.post<{ published: number; skipped: number; notified: number }>(`/evaluations/teams/${teamId}/publish`, { period })).data;
    },
    async addGoal(playerId: number, input: { title: string; dueDate: string | null }) {
        return (await apiClient.post<{ goal: Goal }>(`/evaluations/players/${playerId}/goals`, input)).data.goal;
    },
    async updateGoal(id: number, changes: Partial<Pick<Goal, 'title' | 'dueDate' | 'status'>>) {
        return (await apiFetch<{ goal: Goal }>(`/evaluations/goals/${id}`, { method: 'PATCH', body: JSON.stringify(changes) })).goal;
    },
    async removeGoal(id: number) {
        await apiClient.delete(`/evaluations/goals/${id}`);
    },
};
