import { Navigate } from 'react-router-dom';
import ProfileScreen from '../components/profile/ProfileScreen';
import { useSession } from '../context/AuthContext';
import { normalizeRole } from '../utils/authSession';

/**
 * A player, parent or coach has their profile inside the app shell at /account; the
 * avatar menu's /profile opened the same screen at a second address.
 *
 * /profile renders outside every layout, so it brings its own <main> landmark
 * (the shells give theirs `id="continut"` too).
 */
export default function ProfileRoute() {
  const role = normalizeRole(useSession().session?.role);
  if (role === 'player' || role === 'parent' || role === 'coach') {
    return <Navigate to="/account" replace />;
  }
  return (
    <main id="continut" tabIndex={-1} className="flex min-h-[100svh] flex-1 flex-col outline-none">
      <ProfileScreen />
    </main>
  );
}
