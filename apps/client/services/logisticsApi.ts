import { apiClient } from './apiClient';

/** Deplasări (Val 6) — server routes/logistics.ts, lib/logisticsRules.ts. */

export type TransportMode = 'ride' | 'own' | 'none';
export type ResponseStatus = 'going' | 'not_going' | 'maybe';

export interface RidePassenger {
  playerId: number;
  /** Full name for staff, the driver and the child's own family; initials for others. */
  name: string;
  mine: boolean;
  bookedByName: string | null;
  bookedByPhone: string | null;
}

export interface Ride {
  id: number;
  label: string;
  seats: number;
  taken: number;
  departurePlace: string;
  departureAt: string | null;
  note: string | null;
  mine: boolean;
  driverName: string;
  /** Only for staff, the driver and families with a child in the car. */
  driverPhone: string | null;
  canEdit: boolean;
  passengers: RidePassenger[];
}

export interface FamilyChild {
  playerId: number;
  name: string;
  firstName: string;
  response: ResponseStatus | null;
  mode: TransportMode;
  rideId: number | null;
}

export interface StaffPlayer {
  playerId: number;
  name: string;
  number: number | null;
  response: ResponseStatus | null;
  mode: TransportMode;
  rideId: number | null;
}

export interface TransportCounts {
  inRide: number;
  own: number;
  missing: number;
  notGoing: number;
  unanswered: number;
}

export interface EventTask {
  id: number;
  title: string;
  slots: number;
  filled: number;
  mine: boolean;
  volunteers: Array<{ name: string; phone: string | null; mine: boolean }>;
}

export interface EventLogistics {
  event: {
    id: number;
    title: string;
    type: string;
    startTime: string | null;
    endTime: string | null;
    location: string | null;
    status: string | null;
    teamId: number;
    teamName: string;
  };
  /** False once the event has started or was cancelled: nothing changes. */
  open: boolean;
  transportOpen: boolean;
  terms: string;
  canManage: boolean;
  rides: Ride[];
  family: { canOffer: boolean; canVolunteer: boolean; children: FamilyChild[] } | null;
  staff: { canManage: boolean; lastRemindedAt: string | null; counts: TransportCounts; players: StaffPlayer[] } | null;
  tasks: EventTask[];
}

export interface RideInput {
  label: string | null;
  seats: number;
  departurePlace: string;
  departureAt: string | null;
  note: string | null;
  /** The driver's own children who ride along (new car only). */
  bring?: number[];
}

export type Choice = { mode: 'ride'; rideId: number } | { mode: 'own' } | { mode: 'none' };

export const logisticsApi = {
  async get(eventId: number) {
    return (await apiClient.get<EventLogistics>(`/logistics/events/${eventId}`)).data;
  },
  async setTransport(eventId: number, open: boolean) {
    return (await apiClient.put<{ transportOpen: boolean; notified: number }>(`/logistics/events/${eventId}/transport`, { open })).data;
  },
  async remind(eventId: number) {
    return (await apiClient.post<{ players: number; notifications: number }>(`/logistics/events/${eventId}/remind`)).data;
  },
  async addRide(eventId: number, input: RideInput) {
    return (await apiClient.post<{ id: number }>(`/logistics/events/${eventId}/rides`, input)).data;
  },
  async updateRide(rideId: number, input: RideInput) {
    return (await apiClient.put<{ id: number }>(`/logistics/rides/${rideId}`, input)).data;
  },
  async deleteRide(rideId: number) {
    return (await apiClient.delete<{ deleted: boolean; notified: number }>(`/logistics/rides/${rideId}`)).data;
  },
  async removePassenger(rideId: number, playerId: number) {
    return (await apiClient.delete<{ removed: boolean }>(`/logistics/rides/${rideId}/passengers/${playerId}`)).data;
  },
  async choose(eventId: number, playerId: number, choice: Choice) {
    return (await apiClient.put<{ mode: TransportMode; rideId: number | null }>(`/logistics/events/${eventId}/choice`, { playerId, ...choice })).data;
  },
  async addTask(eventId: number, input: { title: string; slots: number }) {
    return (await apiClient.post<{ id: number }>(`/logistics/events/${eventId}/tasks`, input)).data;
  },
  async deleteTask(taskId: number) {
    return (await apiClient.delete<{ deleted: boolean }>(`/logistics/tasks/${taskId}`)).data;
  },
  async signup(taskId: number, on: boolean) {
    return (await apiClient.put<{ on: boolean }>(`/logistics/tasks/${taskId}/signup`, { on })).data;
  },
};
