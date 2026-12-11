import { Suspense, useEffect, useState } from 'react';
import { ContentLoading } from '../../components/ui/ScreenState';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from '../../components/Sidebar';
import { HeaderProvider, useHeader, DEFAULT_SEARCH_PLACEHOLDER } from '../../components/HeaderContext';
import { useSession } from '../../context/AuthContext';
import { normalizeRole } from '../../utils/authSession';
import AppHeader from '../../components/AppHeader';
import { InstallBanner } from '../../components/pwa/InstallApp';
import { MobileBottomNavigation, MobileNavigationSheet } from '../../components/MobileNavigation';
import { PLAYER_FEATURE_FLAGS } from '../../config/playerFeatureFlags';
import ChildSwitcher from '../../components/family/ChildSwitcher';
import AssignedGamesBanner from '../../components/stats/AssignedGamesBanner';
import { useUnreadAnnouncements } from '../../hooks/useUnreadAnnouncements';

import { tr } from '../../i18n';
import OfflineBanner from '../../components/ui/OfflineBanner';
const PLAYER_MENU_ITEMS = [
    { href: '/myclub' as const, label: tr('Acasă'), icon: 'grid-view' as const, match: 'myclub' },
    { href: '/schedule' as const, label: tr('Program'), icon: 'calendar-today' as const, match: 'schedule' },
    { href: '/attendance' as const, label: tr('Prezență'), icon: 'fact-check' as const, match: 'attendance' },
    { href: '/payments' as const, label: tr('Plăți'), icon: 'payments' as const, match: 'payments' },
    { href: '/announcements' as const, label: tr('Anunțuri'), icon: 'campaign' as const, match: 'announcements' },
    { href: '/evolution' as const, label: tr('Evoluție'), icon: 'trending-up' as const, match: 'evolution' },
    { href: '/documents' as const, label: tr('Documente'), icon: 'folder' as const, match: 'documents' },
    { href: '/contacts' as const, label: tr('Contacte'), icon: 'contacts' as const, match: 'contacts' },
    ...(PLAYER_FEATURE_FLAGS.teammatesView
        ? [{ href: '/team' as const, label: tr('Echipa mea'), icon: 'groups' as const, match: 'team' }]
        : []),
    { href: '/account' as const, label: tr('Profil'), icon: 'person' as const, match: 'account' },
];

// A coach gets their own `/coach/*` screens plus the two shared ones
// (schedule, account). This list used to be the player list with `/payments`
// relabelled "Teams", because the coach roster was rendered inside the player
// payments route. No "Echipa mea": that is the teammate-safe view, and a coach
// already sees the full roster on /coach/teams.
// `match` is tested with `pathname.includes(...)` by the bottom bar, so these
// have to be real path fragments — 'coach-teams' would never highlight on
// /coach/teams.
const COACH_MENU_ITEMS = [
    { href: '/coach/dashboard' as const, label: tr('Acasă'), icon: 'grid-view' as const, match: 'coach/dashboard' },
    { href: '/schedule' as const, label: tr('Program'), icon: 'calendar-today' as const, match: 'schedule' },
    { href: '/coach/attendance' as const, label: tr('Prezență'), icon: 'fact-check' as const, match: 'coach/attendance' },
    // 'coach/team' also covers a team's page (/coach/team/:id).
    { href: '/coach/teams' as const, label: tr('Echipe'), icon: 'groups' as const, match: 'coach/team' },
    { href: '/coach/requests' as const, label: tr('Cereri'), icon: 'how-to-reg' as const, match: 'coach/requests' },
    { href: '/coach/announcements' as const, label: tr('Anunțuri'), icon: 'campaign' as const, match: 'coach/announcements' },
    { href: '/coach/evaluations' as const, label: tr('Evoluție'), icon: 'trending-up' as const, match: 'coach/evaluations' },
    { href: '/coach/l12' as const, label: 'L12', icon: 'assignment' as const, match: 'coach/l12' },
    { href: '/documents' as const, label: tr('Documente'), icon: 'folder' as const, match: 'documents' },
    { href: '/contacts' as const, label: tr('Contacte'), icon: 'contacts' as const, match: 'contacts' },
    { href: '/account' as const, label: tr('Profil'), icon: 'person' as const, match: 'account' },
];

// Bottom bar stays at 4 primary destinations on mobile so it never crowds or
// needs horizontal scroll — everything else (Account, Echipa mea) lives in
// the "More" sheet, same pattern as the admin mobile nav.
const MOBILE_PRIMARY_MATCHES = [
    'myclub', 'schedule', 'attendance', 'payments',
    'coach/dashboard', 'coach/attendance', 'coach/team',
];

type TabMenuItem = (typeof PLAYER_MENU_ITEMS)[number] | (typeof COACH_MENU_ITEMS)[number];

function getActivePlayerItem<T extends { href: string; match: string; label: string }>(pathname: string, items: T[]): T {
    const normalizedPathname = pathname || '/myclub';
    const match = items.find((item) => normalizedPathname.startsWith(item.href));
    if (match) return match;
    // Pages without a menu entry still need a truthful header title (not "Acasă").
    // A match's stats are reached from an event: under „Program”, not „Acasă”
    // (the sidebar marks this item's href).
    if (/\/stats\//.test(normalizedPathname)) {
        const schedule = items.find((item) => item.href === '/schedule');
        return { ...(schedule ?? items[0]), label: tr('Statistică meci') };
    }
    if (normalizedPathname.startsWith('/coach/l12')) return { ...items[0], label: 'L12', match: 'coach/l12' };
    // A team's page (/coach/team/:id) sits under „Echipe”, not „Acasă”.
    if (normalizedPathname.startsWith('/coach/team/')) {
        const teams = items.find((item) => item.href === '/coach/teams');
        if (teams) return { ...teams, label: tr('Echipă') };
    }
    // Deplasare (Val 6) is reached from an event: under „Program”.
    if (/^\/(coach\/)?transport\//.test(normalizedPathname)) {
        const schedule = items.find((item) => item.href === '/schedule');
        return { ...(schedule ?? items[0]), label: tr('Deplasare') };
    }
    return items[0];
}

// Split into two components so HeaderProvider wraps the consumer, matching
// the (admin)/_layout.tsx pattern.
export default function PlayerTabsLayout() {
    return (
        <HeaderProvider>
            <PlayerTabsLayoutContent />
        </HeaderProvider>
    );
}

function PlayerTabsLayoutContent() {
    const location = useLocation();
    const pathname = location.pathname;
    const { searchPlaceholder, searchValue, setSearchValue, headerActions } = useHeader();
    const { session } = useSession();
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

    const isCoach = normalizeRole(session?.role) === 'coach';
    const isParent = normalizeRole(session?.role) === 'parent';
    // Annotated so the two lists collapse into one element type — without it
    // the ternary is `PlayerItem[] | CoachItem[]`, which nothing downstream
    // (filter, the nav components) can take as a single array.
    // A parent is looking at their child's team, not their own.
    const baseMenuItems: TabMenuItem[] = isCoach
        ? COACH_MENU_ITEMS
        : isParent
            ? PLAYER_MENU_ITEMS.map((item) => (item.match === 'team' ? { ...item, label: tr('Echipa copilului') } : item))
            : PLAYER_MENU_ITEMS;
    // Unread announcements as a badge on „Anunțuri” (sidebar and „Mai mult”).
    const unreadAnnouncements = useUnreadAnnouncements(pathname.includes('announcements'));
    const menuItems: Array<TabMenuItem & { badge?: number }> = unreadAnnouncements
        ? baseMenuItems.map((item) => (item.match.endsWith('announcements') ? { ...item, badge: unreadAnnouncements } : item))
        : baseMenuItems;
    // Sentence-case labels (global.css). On <html>, not this div: sheets and
    // dialogs are portaled to <body>.
    useEffect(() => {
        if (typeof document === 'undefined') return;
        document.documentElement.dataset.ui = 'quiet';
        return () => { delete document.documentElement.dataset.ui; };
    }, []);
    // The header search shows only on pages that read it (they set their own
    // placeholder); elsewhere it promised "jucători, meciuri sau rapoarte" and
    // filtered nothing.
    const showHeaderSearch = searchPlaceholder !== DEFAULT_SEARCH_PLACEHOLDER;
    const primaryMobileItems = menuItems.filter((item) => MOBILE_PRIMARY_MATCHES.includes(item.match));
    const activePlayerItem = getActivePlayerItem(pathname, menuItems);
    const moreIsActive = !MOBILE_PRIMARY_MATCHES.includes(activePlayerItem.match);

    const getInitials = () => {
        const first = session?.firstName?.[0] ?? session?.name?.[0] ?? 'P';
        const last = session?.lastName?.[0] ?? '';
        return `${first}${last}`.toUpperCase();
    };

    // The ProtectedRoute wrapper in App.tsx already guarantees `session` exists
    // and the user has a coach/player/parent role before this renders.

    return (
        <div className="flex flex-1 min-h-screen bg-[var(--c-bg)] lg:flex-row flex-col">
            {/* Keyboard users skip the menu (12+ stops) straight to the page. */}
            <a href="#continut" className="skip-link">{tr('Sari la conținut')}</a>
            <Sidebar items={menuItems} plain activeHref={activePlayerItem.href} />

            <div className="flex flex-1 min-w-0 flex-col relative">
                <div className="lg:hidden sticky top-0 z-30">
                    <AppHeader
                        mobile
                        title={activePlayerItem.label}
                        topInset={0}
                        searchPlaceholder={searchPlaceholder}
                        showSearch={showHeaderSearch}
                        searchValue={searchValue}
                        onSearchChange={setSearchValue}
                        avatarUrl={session?.avatarUrl ?? undefined}
                        initials={getInitials()}
                        onOpenMenu={() => setMobileMenuOpen(true)}
                    />
                </div>

                <div className="hidden lg:block">
                    <AppHeader
                        title={activePlayerItem.label}
                        searchPlaceholder={searchPlaceholder}
                        showSearch={showHeaderSearch}
                        searchValue={searchValue}
                        onSearchChange={setSearchValue}
                        headerActions={headerActions}
                        avatarUrl={session?.avatarUrl ?? undefined}
                        initials={getInitials()}
                        userName={session?.name}
                        role={session?.role}
                    />
                </div>

                {/* ── Main Content ────────────────────────────────── */}
                <main id="continut" tabIndex={-1} className="outline-none flex-1 min-w-0 overflow-auto overflow-x-hidden flex flex-col relative h-full">
                    <div className="flex-1 min-w-0 pb-24 lg:pb-0 relative w-full flex flex-col">
                        <OfflineBanner />
                        {isParent ? <ChildSwitcher /> : null}
                        {!isCoach ? <AssignedGamesBanner /> : null}
                        <InstallBanner placement="inline" />
                        <Suspense fallback={<ContentLoading />}>
                            <Outlet />
                        </Suspense>
                    </div>
                </main>

                <div className="lg:hidden">
                    <MobileBottomNavigation
                        items={primaryMobileItems}
                        pathname={pathname}
                        isDashboard={false}
                        moreIsActive={moreIsActive}
                        bottomInset={0}
                        onOpenMore={() => setMobileMenuOpen(true)}
                    />

                    <MobileNavigationSheet
                        visible={mobileMenuOpen}
                        items={menuItems}
                        activeHref={activePlayerItem.href}
                        onClose={() => setMobileMenuOpen(false)}
                        bottomInset={0}
                    />
                </div>
            </div>
        </div>
    );
}
