import type { useClerk } from '@clerk/react';

/** What ClerkController reports to AuthProvider (type-only Clerk import). */
export type ClerkState = {
  clerk: ReturnType<typeof useClerk>;
  isLoaded: boolean;
  isSignedIn: boolean;
  userId: string | null;
  email: string | null;
  getToken: (options?: { skipCache?: boolean }) => Promise<string | null>;
};
