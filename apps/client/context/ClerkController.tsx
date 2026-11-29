/**
 * The only module that imports `@clerk/react`. AuthContext loads it lazily,
 * right after the first render, so Clerk (~35 kB gz) is not part of the
 * initial bundle: a returning user's shell renders from the cached session
 * while this chunk and Clerk's own script load in the background.
 *
 * It renders no UI. ClerkProvider sits next to the app (not around it), and
 * this controller reports Clerk's state up to AuthProvider, so mounting it
 * never re-mounts the screens.
 */
import { useEffect } from 'react';
import { ClerkProvider, useAuth, useClerk, useUser } from '@clerk/react';
import { CLERK_PUBLISHABLE_KEY } from '../config/clerk';
import type { ClerkState } from './clerkState';

function Reporter({ onState }: { onState: (state: ClerkState) => void }) {
  const clerk = useClerk();
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const { user } = useUser();
  // Primitives only: Clerk hands back a new user object on every client
  // refresh (see AuthContext — that once caused an endless /auth/me loop).
  const email = user?.primaryEmailAddress?.emailAddress ?? null;

  useEffect(() => {
    onState({
      clerk,
      isLoaded,
      isSignedIn: Boolean(isSignedIn),
      userId: userId ?? null,
      email,
      getToken: (options) => getToken(options),
    });
  }, [clerk, isLoaded, isSignedIn, userId, email, getToken, onState]);

  return null;
}

export default function ClerkController({ onState }: { onState: (state: ClerkState) => void }) {
  return (
    // prefetchUI={false}: we drive Clerk headlessly (custom login/signup
    // forms), so its prebuilt UI bundle (~220 kB over four requests, fetched
    // on every cold start) was pure overhead on the critical path.
    <ClerkProvider publishableKey={CLERK_PUBLISHABLE_KEY} prefetchUI={false} telemetry={false}>
      <Reporter onState={onState} />
    </ClerkProvider>
  );
}
