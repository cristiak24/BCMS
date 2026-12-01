import { Suspense, useEffect } from 'react';
import { BrowserRouter, matchPath, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { ThemeProvider } from '../context/ThemeContext';
import { LoadingScreen } from '../components/ui/ScreenState';
import { lazyRoute, preloadRoutes, prefetchRoutes } from './lazyRoute';
import RouteProgress from '../components/ui/RouteProgress';
import { LiveRegion } from '../components/ui/LiveRegion';
import { InstallBanner } from '../components/pwa/InstallApp';
import { PushLanding } from './pwa/pushLanding';
import { useSession } from '../context/AuthContext';
import { getHomeRouteForRole, normalizeRole, readAuthSessionSync } from '../utils/authSession';
import ErrorBoundary from '../components/ui/ErrorBoundary';
import LegalAcceptanceGate from '../components/legal/LegalAcceptanceGate';
import ProtectedRoute from '../components/auth/ProtectedRoute';
import PublicRoute from '../components/auth/PublicRoute';
import { PLAYER_FEATURE_FLAGS } from '../config/playerFeatureFlags';
import { titleForPath } from '../utils/routeTitles';
import { normalizeLang, roleCanChooseLanguage, setLang } from '../i18n';

// "/" stays in the main chunk: it forwards a saved session home at once. The
// pages only a visitor sees (the marketing page, inside Landing, and Login)
// are separate chunks, preloaded below when there is no saved session — a
// signed-in user no longer downloads them with every cold start.
import Landing, { loadWelcome } from '../app/index';
const loadLogin = () => import('../app/login');
const Login = lazyRoute(loadLogin);

// Everything behind a login is code-split. The app previously shipped as a single
// ~812 kB chunk, so a player on mobile downloaded the entire super-admin console
// and the finance module before they could see their own schedule.
const loadSignup = () => import('../app/signup');
const Signup = lazyRoute(loadSignup);
const loadProfile = () => import('../app/profile');
const Profile = lazyRoute(loadProfile);
const loadNotFound = () => import('../app/not-found');
const NotFound = lazyRoute(loadNotFound);
const loadTerms = () => import('../app/legal').then((m) => ({ default: m.TermsRoute }));
const Terms = lazyRoute(loadTerms);
const loadPrivacy = () => import('../app/legal').then((m) => ({ default: m.PrivacyRoute }));
const Privacy = lazyRoute(loadPrivacy);
const loadCookies = () => import('../app/legal').then((m) => ({ default: m.CookiesRoute }));
const Cookies = lazyRoute(loadCookies);
const loadInviteRegistration = () => import('../app/invite/[token]');
const InviteRegistration = lazyRoute(loadInviteRegistration);

const loadPlayerLayout = () => import('../app/(tabs)/_layout');
const PlayerLayout = lazyRoute(loadPlayerLayout);
const loadPlayerHome = () => import('../app/(tabs)/index');
const PlayerHome = lazyRoute(loadPlayerHome);
const loadPlayerAccount = () => import('../app/(tabs)/account');
const PlayerAccount = lazyRoute(loadPlayerAccount);
const loadPlayerAttendance = () => import('../app/(tabs)/attendance');
const PlayerAttendance = lazyRoute(loadPlayerAttendance);
const loadPlayerPayments = () => import('../app/(tabs)/payments');
const PlayerPayments = lazyRoute(loadPlayerPayments);
const loadPlayerSchedule = () => import('../app/(tabs)/schedule');
const PlayerSchedule = lazyRoute(loadPlayerSchedule);
const loadPlayerTeam = () => import('../app/(tabs)/team/index');
const PlayerTeam = lazyRoute(loadPlayerTeam);
const loadPlayerTeamDetail = () => import('../app/(tabs)/team/[id]');
const PlayerTeamDetail = lazyRoute(loadPlayerTeamDetail);

// Coach screens share the player shell (same sidebar, same header) but get
// their own `/coach/*` paths — they used to be rendered *inside* the player
// routes, so a coach's roster lived at `/payments`.
const loadCoachDashboard = () => import('../app/(coach)/dashboard');
const CoachDashboard = lazyRoute(loadCoachDashboard);
const loadCoachTeams = () => import('../app/(coach)/teams');
const CoachTeams = lazyRoute(loadCoachTeams);
const loadCoachAttendance = () => import('../app/(coach)/attendance');
const CoachAttendance = lazyRoute(loadCoachAttendance);
const loadCoachTeamDetail = () => import('../app/(coach)/team/[id]');
const CoachTeamDetail = lazyRoute(loadCoachTeamDetail);
const loadCoachL12 = () => import('../app/(coach)/l12/index');
const CoachL12 = lazyRoute(loadCoachL12);
const loadCoachRequests = () => import('../app/(coach)/requests');
const CoachRequests = lazyRoute(loadCoachRequests);
const loadCoachGameStats = () => import('../app/(coach)/stats/[id]');
const CoachGameStats = lazyRoute(loadCoachGameStats);
const loadMemberGameStats = () => import('../app/(tabs)/stats/[id]');
const MemberGameStats = lazyRoute(loadMemberGameStats);
const loadMemberDocuments = () => import('../app/(tabs)/documents');
const MemberDocuments = lazyRoute(loadMemberDocuments);
// Announcements (Val 5): one screen, three areas.
const loadMemberAnnouncements = () => import('../app/(tabs)/announcements');
const MemberAnnouncements = lazyRoute(loadMemberAnnouncements);
const loadCoachAnnouncements = () => import('../app/(coach)/announcements');
const CoachAnnouncements = lazyRoute(loadCoachAnnouncements);
// Deplasări (Val 6): one screen, three areas.
const loadMemberTransport = () => import('../app/(tabs)/transport/[id]');
const MemberTransport = lazyRoute(loadMemberTransport);
const loadCoachTransport = () => import('../app/(coach)/transport/[id]');
const CoachTransport = lazyRoute(loadCoachTransport);
const loadAdminTransport = () => import('../app/(admin)/transport/[id]');
const AdminTransport = lazyRoute(loadAdminTransport);
// Fișa de evoluție: families read, coaches and admins fill in.
const loadMemberEvolution = () => import('../app/(tabs)/evolution');
const MemberEvolution = lazyRoute(loadMemberEvolution);
const loadCoachEvaluations = () => import('../app/(coach)/evaluations');
const CoachEvaluations = lazyRoute(loadCoachEvaluations);
const loadMemberContacts = () => import('../app/(tabs)/contacts');
const MemberContacts = lazyRoute(loadMemberContacts);
const loadCoachL12Match = () => import('../app/(coach)/l12/match/[id]');
const CoachL12Match = lazyRoute(loadCoachL12Match);
const loadCoachL12Team = () => import('../app/(coach)/l12/team/[id]');
const CoachL12Team = lazyRoute(loadCoachL12Team);

const loadAdminLayout = () => import('../app/(admin)/_layout');
const AdminLayout = lazyRoute(loadAdminLayout);
const loadAdminDashboard = () => import('../app/(admin)/dashboard');
const AdminDashboard = lazyRoute(loadAdminDashboard);
const loadAdminRoster = () => import('../app/(admin)/roster');
const AdminRoster = lazyRoute(loadAdminRoster);
const loadAdminSchedule = () => import('../app/(admin)/schedule');
const AdminSchedule = lazyRoute(loadAdminSchedule);
const loadAdminRequests = () => import('../app/(admin)/requests');
const AdminRequests = lazyRoute(loadAdminRequests);
const loadAdminUserAccess = () => import('../app/(admin)/user-access');
const AdminUserAccess = lazyRoute(loadAdminUserAccess);
const loadAdminCreateClubAdmin = () => import('../app/(admin)/create-club-admin');
const AdminCreateClubAdmin = lazyRoute(loadAdminCreateClubAdmin);
const loadAdminCreateAccount = () => import('../app/(admin)/create-account');
const AdminCreateAccount = lazyRoute(loadAdminCreateAccount);
const loadAdminManageAccess = () => import('../app/(admin)/manage-access');
const AdminManageAccess = lazyRoute(loadAdminManageAccess);
const loadAdminManageAccounts = () => import('../app/(admin)/manage-accounts');
const AdminManageAccounts = lazyRoute(loadAdminManageAccounts);
const loadAdminMyClubAdmin = () => import('../app/(admin)/my-club-admin');
const AdminMyClubAdmin = lazyRoute(loadAdminMyClubAdmin);
const loadAdminFinance = () => import('../app/(admin)/finance');
const AdminFinance = lazyRoute(loadAdminFinance);
const loadAdminCompliance = () => import('../app/(admin)/compliance');
const AdminCompliance = lazyRoute(loadAdminCompliance);
const loadAdminTeamDetails = () => import('../app/(admin)/team/[id]');
const AdminTeamDetails = lazyRoute(loadAdminTeamDetails);
const loadAdminEventDetails = () => import('../app/(admin)/event/[id]');
const AdminEventDetails = lazyRoute(loadAdminEventDetails);
const loadAdminMatchDetails = () => import('../app/(admin)/match/[id]');
const AdminMatchDetails = lazyRoute(loadAdminMatchDetails);
const loadAdminL12 = () => import('../app/(admin)/l12/index');
const AdminL12 = lazyRoute(loadAdminL12);
const loadAdminDocuments = () => import('../app/(admin)/documents');
const AdminDocuments = lazyRoute(loadAdminDocuments);
const loadAdminAnnouncements = () => import('../app/(admin)/announcements');
const AdminAnnouncements = lazyRoute(loadAdminAnnouncements);
const loadAdminEvaluations = () => import('../app/(admin)/evaluations');
const AdminEvaluations = lazyRoute(loadAdminEvaluations);
const loadAdminContacts = () => import('../app/(admin)/contacts');
const AdminContacts = lazyRoute(loadAdminContacts);
const loadAdminGameStats = () => import('../app/(admin)/stats/[id]');
const AdminGameStats = lazyRoute(loadAdminGameStats);
const loadAdminL12Match = () => import('../app/(admin)/l12/match/[id]');
const AdminL12Match = lazyRoute(loadAdminL12Match);
const loadAdminL12Team = () => import('../app/(admin)/l12/team/[id]');
const AdminL12Team = lazyRoute(loadAdminL12Team);
const loadAdminAttendanceDetails = () => import('../app/(admin)/attendance/[id]');
const AdminAttendanceDetails = lazyRoute(loadAdminAttendanceDetails);
const loadAdminPlayerDetails = () => import('../app/(admin)/player/[id]');
const AdminPlayerDetails = lazyRoute(loadAdminPlayerDetails);
const loadAdminUsers = () => import('../app/(admin)/users');
const AdminUsers = lazyRoute(loadAdminUsers);
const loadAdminUserDetails = () => import('../app/(admin)/users/[id]');
const loadAdminAuditLog = () => import('../app/(admin)/audit-log');
const AdminAuditLog = lazyRoute(loadAdminAuditLog);
const loadAdminPrivacy = () => import('../app/(admin)/privacy');
const AdminPrivacy = lazyRoute(loadAdminPrivacy);
const AdminUserDetails = lazyRoute(loadAdminUserDetails);

const loadSuperAdminLayout = () => import('../app/super-admin/_layout');
const SuperAdminLayout = lazyRoute(loadSuperAdminLayout);
const loadSuperAdminIndex = () => import('../app/super-admin');
const SuperAdminIndex = lazyRoute(loadSuperAdminIndex);
const loadSuperAdminDashboard = () => import('../app/super-admin/dashboard');
const SuperAdminDashboard = lazyRoute(loadSuperAdminDashboard);
const loadSuperAdminClubs = () => import('../app/super-admin/clubs');
const SuperAdminClubs = lazyRoute(loadSuperAdminClubs);
const loadSuperAdminClubDetail = () => import('../app/super-admin/clubs/[id]');
const SuperAdminClubDetail = lazyRoute(loadSuperAdminClubDetail);
const loadSuperAdminUsers = () => import('../app/super-admin/users');
const SuperAdminUsers = lazyRoute(loadSuperAdminUsers);
const loadSuperAdminBilling = () => import('../app/super-admin/billing');
const SuperAdminBilling = lazyRoute(loadSuperAdminBilling);
const loadSuperAdminCreateUser = () => import('../app/super-admin/create-user');
const SuperAdminCreateUser = lazyRoute(loadSuperAdminCreateUser);
const loadSuperAdminAuditLogs = () => import('../app/super-admin/audit-logs');
const SuperAdminAuditLogs = lazyRoute(loadSuperAdminAuditLogs);
const loadSuperAdminSettings = () => import('../app/super-admin/settings');
const SuperAdminSettings = lazyRoute(loadSuperAdminSettings);
const loadSuperAdminPrivacy = () => import('../app/super-admin/privacy');
const SuperAdminPrivacy = lazyRoute(loadSuperAdminPrivacy);
const loadSuperAdminInviteRedirect = () => import('../app/super-admin/invite/[token]');
const SuperAdminInviteRedirect = lazyRoute(loadSuperAdminInviteRedirect);

type Loader = () => Promise<{ default: unknown }>;

/**
 * Chunks each URL needs. A nested route renders its layout first and only then
 * discovers the page, so on a cold load the two chunks used to download one
 * after the other (after the auth check, too). Starting both up front, in
 * parallel with Clerk, takes that waterfall off the critical path.
 */
const ROUTE_CHUNKS: Array<[string, Loader[]]> = [
  ['/', [loadWelcome]],
  ['/login', [loadLogin]],
  ['/profile', [loadProfile]],
  ['/signup', [loadSignup]],
  ['/termeni', [loadTerms]],
  ['/confidentialitate', [loadPrivacy]],
  ['/cookie-uri', [loadCookies]],
  ['/invite/:token', [loadInviteRegistration]],
  ['/myclub', [loadPlayerLayout, loadPlayerHome]],
  ['/account', [loadPlayerLayout, loadPlayerAccount]],
  ['/attendance', [loadPlayerLayout, loadPlayerAttendance]],
  ['/documents', [loadPlayerLayout, loadMemberDocuments]],
  ['/announcements', [loadPlayerLayout, loadMemberAnnouncements]],
  ['/transport/:id', [loadPlayerLayout, loadMemberTransport]],
  ['/evolution', [loadPlayerLayout, loadMemberEvolution]],
  ['/contacts', [loadPlayerLayout, loadMemberContacts]],
  ['/stats/:id', [loadPlayerLayout, loadMemberGameStats]],
  ['/payments', [loadPlayerLayout, loadPlayerPayments]],
  ['/schedule', [loadPlayerLayout, loadPlayerSchedule]],
  ['/team', [loadPlayerLayout, loadPlayerTeam]],
  ['/team/:id', [loadPlayerLayout, loadPlayerTeamDetail]],
  ['/coach', [loadPlayerLayout, loadCoachDashboard]],
  ['/coach/dashboard', [loadPlayerLayout, loadCoachDashboard]],
  ['/coach/teams', [loadPlayerLayout, loadCoachTeams]],
  ['/coach/team/:id', [loadPlayerLayout, loadCoachTeamDetail]],
  ['/coach/attendance', [loadPlayerLayout, loadCoachAttendance]],
  ['/coach/l12', [loadPlayerLayout, loadCoachL12]],
  ['/coach/requests', [loadPlayerLayout, loadCoachRequests]],
  ['/coach/announcements', [loadPlayerLayout, loadCoachAnnouncements]],
  ['/coach/transport/:id', [loadPlayerLayout, loadCoachTransport]],
  ['/coach/evaluations', [loadPlayerLayout, loadCoachEvaluations]],
  ['/coach/stats/:id', [loadPlayerLayout, loadCoachGameStats]],
  ['/coach/l12/match/:id', [loadPlayerLayout, loadCoachL12Match]],
  ['/coach/l12/team/:id', [loadPlayerLayout, loadCoachL12Team]],
  ['/admin', [loadAdminLayout, loadAdminDashboard]],
  ['/admin/dashboard', [loadAdminLayout, loadAdminDashboard]],
  ['/admin/roster', [loadAdminLayout, loadAdminRoster]],
  ['/admin/schedule', [loadAdminLayout, loadAdminSchedule]],
  ['/admin/requests', [loadAdminLayout, loadAdminRequests]],
  ['/admin/user-access', [loadAdminLayout, loadAdminUserAccess]],
  ['/admin/create-club-admin', [loadAdminLayout, loadAdminCreateClubAdmin]],
  ['/admin/create-account', [loadAdminLayout, loadAdminCreateAccount]],
  ['/admin/manage-access', [loadAdminLayout, loadAdminManageAccess]],
  ['/admin/manage-accounts', [loadAdminLayout, loadAdminManageAccounts]],
  ['/admin/my-club-admin', [loadAdminLayout, loadAdminMyClubAdmin]],
  ['/admin/myclub', [loadAdminLayout, loadAdminMyClubAdmin]],
  ['/admin/finance', [loadAdminLayout, loadAdminFinance]],
  ['/admin/compliance', [loadAdminLayout, loadAdminCompliance]],
  ['/admin/team/:id', [loadAdminLayout, loadAdminTeamDetails]],
  ['/admin/event/:id', [loadAdminLayout, loadAdminEventDetails]],
  ['/admin/match/:id', [loadAdminLayout, loadAdminMatchDetails]],
  ['/admin/l12', [loadAdminLayout, loadAdminL12]],
  ['/admin/documents', [loadAdminLayout, loadAdminDocuments]],
  ['/admin/announcements', [loadAdminLayout, loadAdminAnnouncements]],
  ['/admin/transport/:id', [loadAdminLayout, loadAdminTransport]],
  ['/admin/evaluations', [loadAdminLayout, loadAdminEvaluations]],
  ['/admin/contacts', [loadAdminLayout, loadAdminContacts]],
  ['/admin/stats/:id', [loadAdminLayout, loadAdminGameStats]],
  ['/admin/l12/match/:id', [loadAdminLayout, loadAdminL12Match]],
  ['/admin/l12/team/:id', [loadAdminLayout, loadAdminL12Team]],
  ['/admin/attendance/:id', [loadAdminLayout, loadAdminAttendanceDetails]],
  ['/admin/player/:id', [loadAdminLayout, loadAdminPlayerDetails]],
  ['/admin/users', [loadAdminLayout, loadAdminUsers]],
  ['/admin/users/:id', [loadAdminLayout, loadAdminUserDetails]],
  ['/admin/audit-log', [loadAdminLayout, loadAdminAuditLog]],
  ['/admin/privacy', [loadAdminLayout, loadAdminPrivacy]],
  ['/super-admin', [loadSuperAdminLayout, loadSuperAdminIndex, loadSuperAdminDashboard]],
  ['/super-admin/dashboard', [loadSuperAdminLayout, loadSuperAdminDashboard]],
  ['/super-admin/clubs', [loadSuperAdminLayout, loadSuperAdminClubs]],
  ['/super-admin/clubs/:id', [loadSuperAdminLayout, loadSuperAdminClubDetail]],
  ['/super-admin/users', [loadSuperAdminLayout, loadSuperAdminUsers]],
  ['/super-admin/billing', [loadSuperAdminLayout, loadSuperAdminBilling]],
  ['/super-admin/create-user', [loadSuperAdminLayout, loadSuperAdminCreateUser]],
  ['/super-admin/audit-logs', [loadSuperAdminLayout, loadSuperAdminAuditLogs]],
  ['/super-admin/settings', [loadSuperAdminLayout, loadSuperAdminSettings]],
  ['/super-admin/privacy', [loadSuperAdminLayout, loadSuperAdminPrivacy]],
  ['/super-admin/invite/:token', [loadSuperAdminLayout, loadSuperAdminInviteRedirect]],
];

function preloadCurrentRoute() {
  if (typeof window === 'undefined') return;
  let pathname = window.location.pathname;
  const cached = readAuthSessionSync();
  // "/" (the PWA start URL) and /login forward a signed-in user to their home
  // screen, so warm that one instead.
  if (cached && (pathname === '/' || pathname === '/login')) {
    pathname = getHomeRouteForRole(cached.role);
  }
  const match = ROUTE_CHUNKS.find(([pattern]) => matchPath(pattern, pathname));
  if (match) preloadRoutes(match[1]);
  // No saved session: the visitor is about to see the welcome page or Login
  // (protected pages send them there), so warm both while the page is idle.
  if (!cached) prefetchRoutes([loadLogin, loadWelcome]);
}

preloadCurrentRoute();

/**
 * Calls `run` once the page has loaded and no resource has finished for a
 * moment (the screen's own chunks, fonts and data are in), or after `maxMs`
 * at the latest. Returns a cancel function.
 */
function whenNetworkSettles(run: () => void, quietMs = 1200, maxMs = 8000) {
  let quiet: number | undefined;
  let observer: PerformanceObserver | null = null;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    window.clearTimeout(quiet);
    window.clearTimeout(cap);
    observer?.disconnect();
    window.removeEventListener('load', start);
  };
  const fire = () => {
    if (done) return;
    finish();
    run();
  };
  const arm = () => {
    window.clearTimeout(quiet);
    quiet = window.setTimeout(fire, quietMs);
  };
  function start() {
    try {
      // Every finished download (chunk, font, API answer) restarts the wait.
      observer = new PerformanceObserver(arm);
      observer.observe({ type: 'resource' });
    } catch {
      // No resource timing: the quiet timer alone.
    }
    arm();
  }
  const cap = window.setTimeout(fire, maxMs);
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
  return finish;
}

/**
 * Once the session is known, warm the chunks of the screens this role actually
 * navigates between (bottom-nav destinations first), so a tap on a phone swaps
 * the page immediately instead of waiting on the network.
 *
 * Not before the current screen has what it needs: on a slow phone connection
 * the ~110 kB (gzip) of an admin's other screens used to download at the same
 * time as this screen's own chunks and data, and pushed its first paint back.
 */
function RoutePrefetcher() {
  const { session } = useSession();
  const role = normalizeRole(session?.role);

  useEffect(() => {
    if (!role) return undefined;
    let loaders: Loader[];
    if (role === 'coach') {
      loaders = [loadPlayerLayout, loadCoachDashboard, loadPlayerSchedule, loadCoachAttendance, loadCoachTeams, loadPlayerAccount];
    } else if (role === 'player' || role === 'parent') {
      loaders = [loadPlayerLayout, loadPlayerHome, loadPlayerSchedule, loadPlayerAttendance, loadPlayerPayments, loadPlayerTeam, loadPlayerAccount];
    } else if (role === 'superadmin') {
      loaders = [loadSuperAdminLayout, loadSuperAdminDashboard, loadSuperAdminClubs, loadSuperAdminClubDetail, loadSuperAdminUsers, loadSuperAdminBilling, loadSuperAdminCreateUser];
    } else if (role === 'staff') {
      loaders = [loadAdminLayout, loadAdminSchedule, loadAdminDocuments, loadAdminContacts, loadProfile];
    } else if (role === 'accountant') {
      loaders = [loadAdminLayout, loadAdminFinance, loadAdminDocuments, loadAdminContacts, loadProfile];
    } else {
      loaders = [loadAdminLayout, loadAdminDashboard, loadAdminFinance, loadAdminRoster, loadAdminSchedule, loadAdminMyClubAdmin, loadProfile];
    }
    return whenNetworkSettles(() => prefetchRoutes(loaders));
  }, [role]);

  return null;
}

/** Keeps the browser tab title in step with the route ("Lot · BCMS"). */
function RouteTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = titleForPath(pathname);
  }, [pathname]);
  return null;
}

/**
 * The language follows the account: a player, parent or coach gets the one
 * saved on their profile (on any device); admin screens are Romanian only.
 */
function SessionLanguage() {
  const { session } = useSession();
  const role = session ? normalizeRole(session.role) : null;
  const saved = session?.preferredLanguage ?? null;
  useEffect(() => {
    if (!role) return;
    setLang(roleCanChooseLanguage(role) ? normalizeLang(saved) : 'ro');
  }, [role, saved]);
  return null;
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <ThemeProvider>
          <AuthProvider>
            <RouteProgress />
            <SessionLanguage />
            <RouteTitle />
            <LiveRegion />
            <RoutePrefetcher />
            <InstallBanner />
            <PushLanding />
            <LegalAcceptanceGate />
            <Suspense fallback={<LoadingScreen message="Se încarcă..." />}>
              <Routes>
                <Route path="/" element={<Landing />} />
                <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
                <Route path="/signup" element={<PublicRoute><Signup /></PublicRoute>} />
                <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
                <Route path="/invite/:token" element={<InviteRegistration />} />
                <Route path="/termeni" element={<Terms />} />
                <Route path="/confidentialitate" element={<Privacy />} />
                <Route path="/cookie-uri" element={<Cookies />} />

                <Route element={<ProtectedRoute roles={['coach', 'player', 'parent']}><PlayerLayout /></ProtectedRoute>}>
                  <Route path="/myclub" element={<PlayerHome />} />
                  <Route path="/account" element={<PlayerAccount />} />
                  <Route path="/attendance" element={<PlayerAttendance />} />
                  <Route path="/documents" element={<MemberDocuments />} />
                  <Route path="/announcements" element={<MemberAnnouncements />} />
                  <Route path="/transport/:id" element={<MemberTransport />} />
                  <Route path="/evolution" element={<MemberEvolution />} />
                  <Route path="/contacts" element={<MemberContacts />} />
                  <Route path="/stats/:id" element={<MemberGameStats />} />
                  <Route path="/payments" element={<PlayerPayments />} />
                  <Route path="/schedule" element={<PlayerSchedule />} />
                  {PLAYER_FEATURE_FLAGS.teammatesView ? (
                    <Route path="/team" element={<PlayerTeam />} />
                  ) : null}
                  {PLAYER_FEATURE_FLAGS.teammatesView ? (
                    <Route path="/team/:id" element={<PlayerTeamDetail />} />
                  ) : null}
                </Route>

                {/* Coach-only, and enforced by the router rather than by a role
                    check inside each screen — a player following a `/coach/*`
                    link is bounced by ProtectedRoute, not served a blank page. */}
                <Route path="/coach" element={<ProtectedRoute roles={['coach']}><PlayerLayout /></ProtectedRoute>}>
                  <Route index element={<Navigate to="/coach/dashboard" replace />} />
                  <Route path="dashboard" element={<CoachDashboard />} />
                  <Route path="teams" element={<CoachTeams />} />
                  <Route path="team/:id" element={<CoachTeamDetail />} />
                  <Route path="attendance" element={<CoachAttendance />} />
                  <Route path="l12" element={<CoachL12 />} />
                  <Route path="requests" element={<CoachRequests />} />
                  <Route path="announcements" element={<CoachAnnouncements />} />
                  <Route path="transport/:id" element={<CoachTransport />} />
                  <Route path="evaluations" element={<CoachEvaluations />} />
                  <Route path="stats/:id" element={<CoachGameStats />} />
                  <Route path="l12/match/:id" element={<CoachL12Match />} />
                  <Route path="l12/team/:id" element={<CoachL12Team />} />
                  <Route path="*" element={<NotFound />} />
                </Route>

                <Route path="/admin" element={<ProtectedRoute roles={['admin', 'superadmin', 'accountant', 'staff']}><AdminLayout /></ProtectedRoute>}>
                  <Route index element={<Navigate to="/admin/dashboard" replace />} />
                  <Route path="dashboard" element={<AdminDashboard />} />
                  <Route path="myclub" element={<Navigate to="/admin/my-club-admin" replace />} />
                  <Route path="roster" element={<AdminRoster />} />
                  <Route path="schedule" element={<AdminSchedule />} />
                  <Route path="requests" element={<AdminRequests />} />
                  <Route path="user-access" element={<AdminUserAccess />} />
                  <Route path="create-club-admin" element={<AdminCreateClubAdmin />} />
                  <Route path="create-account" element={<AdminCreateAccount />} />
                  <Route path="manage-access" element={<AdminManageAccess />} />
                  <Route path="manage-accounts" element={<AdminManageAccounts />} />
                  <Route path="my-club-admin" element={<AdminMyClubAdmin />} />
                  <Route path="finance" element={<AdminFinance />} />
                  <Route path="compliance" element={<AdminCompliance />} />
                  <Route path="team/:id" element={<AdminTeamDetails />} />
                  <Route path="event/:id" element={<AdminEventDetails />} />
                  <Route path="match/:id" element={<AdminMatchDetails />} />
                  <Route path="l12" element={<AdminL12 />} />
                  <Route path="documents" element={<AdminDocuments />} />
                  <Route path="announcements" element={<AdminAnnouncements />} />
                  <Route path="transport/:id" element={<AdminTransport />} />
                  <Route path="evaluations" element={<AdminEvaluations />} />
                  <Route path="contacts" element={<AdminContacts />} />
                  <Route path="stats/:id" element={<AdminGameStats />} />
                  <Route path="l12/match/:id" element={<AdminL12Match />} />
                  <Route path="l12/team/:id" element={<AdminL12Team />} />
                  <Route path="attendance/:id" element={<AdminAttendanceDetails />} />
                  <Route path="player/:id" element={<AdminPlayerDetails />} />
                  <Route path="users" element={<AdminUsers />} />
                  <Route path="users/:id" element={<AdminUserDetails />} />
                  <Route path="audit-log" element={<AdminAuditLog />} />
                  <Route path="privacy" element={<AdminPrivacy />} />
                  <Route path="*" element={<NotFound />} />
                </Route>

                <Route path="/super-admin" element={<ProtectedRoute roles={['superadmin']}><SuperAdminLayout /></ProtectedRoute>}>
                  <Route index element={<SuperAdminIndex />} />
                  <Route path="dashboard" element={<SuperAdminDashboard />} />
                  <Route path="clubs" element={<SuperAdminClubs />} />
                  <Route path="clubs/:id" element={<SuperAdminClubDetail />} />
                  <Route path="users" element={<SuperAdminUsers />} />
                  <Route path="billing" element={<SuperAdminBilling />} />
                  <Route path="create-user" element={<SuperAdminCreateUser />} />
                  <Route path="roles" element={<Navigate to="/super-admin/settings" replace />} />
                  <Route path="audit-logs" element={<SuperAdminAuditLogs />} />
                  <Route path="settings" element={<SuperAdminSettings />} />
                  <Route path="privacy" element={<SuperAdminPrivacy />} />
                  <Route path="invite/:token" element={<SuperAdminInviteRedirect />} />
                  <Route path="*" element={<NotFound />} />
                </Route>

                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </AuthProvider>
        </ThemeProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
