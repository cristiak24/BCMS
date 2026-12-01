import { Fragment } from 'react';
import { View, Text } from '@/src/web/reactNative';
import { Link, useLocation } from 'react-router-dom';
import { MaterialIcons, FontAwesome5 } from '@/src/web/expoVectorIcons';
import { isSuperadmin } from '../utils/authSession';
import { useSession } from '../context/AuthContext';
import { theme } from '../constants/designSystem';
import { useResponsive } from '../hooks/useResponsive';
import { navSectionPath } from '../utils/navSection';

import { tr } from '../i18n';
export type AdminMenuIconName = keyof typeof MaterialIcons.glyphMap;

export type MenuGroup = 'Club' | 'Oameni' | 'Activitate' | 'Bani' | 'Conformitate';

/**
 * Grouped: 13–15 flat items were one undifferentiated column (and the same
 * 12 tiles in the phone menu). Order follows the groups; the heading shows
 * where the group changes.
 */
export const ADMIN_MENU_ITEMS: { label: string; icon: AdminMenuIconName; href: string; superadminOnly?: boolean; badge?: number; group?: MenuGroup }[] = [
    { label: tr('Acasă'), icon: 'grid-view', href: '/admin/dashboard', group: 'Club' },
    // One distinct glyph per entry: three shields (club, access, compliance)
    // and one silhouette for both Conturi and Lot read as the same item.
    { label: tr('Anunțuri'), icon: 'campaign', href: '/admin/announcements', group: 'Club' },
    { label: tr('Clubul meu'), icon: 'domain', href: '/admin/my-club-admin', group: 'Club' },
    { label: tr('Documente'), icon: 'folder', href: '/admin/documents', group: 'Club' },
    { label: tr('Lot'), icon: 'groups', href: '/admin/roster', group: 'Oameni' },
    { label: tr('Evoluție'), icon: 'trending-up', href: '/admin/evaluations', group: 'Oameni' },
    // "Contacte", not "Agendă": Program has an "Agendă" view (the event list).
    { label: tr('Contacte'), icon: 'contacts', href: '/admin/contacts', group: 'Oameni' },
    { label: tr('Acces & invitații'), icon: 'vpn-key', href: '/admin/manage-access', group: 'Oameni' },
    { label: tr('Conturi'), icon: 'manage-accounts', href: '/admin/manage-accounts', group: 'Oameni' },
    { label: tr('Admin club nou'), icon: 'person-add', href: '/admin/create-club-admin', superadminOnly: true, group: 'Oameni' },
    { label: tr('Utilizatori'), icon: 'person-search', href: '/admin/users', superadminOnly: true, group: 'Oameni' },
    { label: tr('Program'), icon: 'calendar-today', href: '/admin/schedule', group: 'Activitate' },
    { label: 'L12', icon: 'assignment', href: '/admin/l12', group: 'Activitate' },
    { label: tr('Finanțe'), icon: 'payments', href: '/admin/finance', group: 'Bani' },
    // Compliance and Users were reachable only by typing the URL: with no menu
    // entry the header title also fell back to the first item ("Dashboard").
    { label: tr('Conformitate'), icon: 'medical-services', href: '/admin/compliance', group: 'Conformitate' },
    // GDPR requests have a 30-day legal deadline; they were reachable only from a notification.
    { label: tr('Date personale'), icon: 'security', href: '/admin/privacy', group: 'Conformitate' },
    { label: tr('Jurnal'), icon: 'history', href: '/admin/audit-log', group: 'Conformitate' },
];

type SidebarProps = {
    items?: typeof ADMIN_MENU_ITEMS;
    /** Line under the logo; defaults to the signed-in user's club. */
    subtitle?: string;
    /**
     * Admin: sentence-case group names, plain grey icons and a neutral pill on
     * the active item (the brand only on its icon). The default keeps the
     * boxed icons and the brand-tinted active row for the other roles.
     */
    plain?: boolean;
    /** The item to mark when a detail page's URL starts with none of them (e.g. /coach/team/:id under Echipe). */
    activeHref?: string;
};

/** Open-items count next to a menu label (e.g. open GDPR requests). */
export function MenuBadge({ count }: { count: number }) {
    return (
        <View className="min-w-[20px] h-5 px-1.5 rounded-full items-center justify-center shrink-0" style={{ backgroundColor: 'var(--c-danger-bg)' }}>
            <Text className="t-num text-[11px] font-bold" style={{ color: 'var(--c-danger-fg)' }}>{count}</Text>
        </View>
    );
}

export default function Sidebar({ items = ADMIN_MENU_ITEMS, subtitle, plain = false, activeHref }: SidebarProps) {
    const { pathname } = useLocation();
    const { session } = useSession();
    const { width } = useResponsive();
    // A detail page (Echipă, Jucător, Eveniment…) lights up its section.
    const normalizedPathname = navSectionPath(pathname || '/admin/dashboard');

    if (width < 1024) {
        return null;
    }

    return (
        // Structural surfaces use tokens (not opacity-modifier utilities like
        // bg-white/95, which the palette layer can't retarget) so the sidebar
        // tracks light/dark like the rest of the shell. Pinned to the viewport:
        // `h-full` against a min-h-screen parent never resolved, so the sidebar
        // stopped at its content and left a darker seam below it.
        <View
            className="w-[244px] sticky top-0 h-screen overflow-y-auto flex flex-col shrink-0 border-r"
            style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)' } as any}
        >
            {/* Logo Area */}
            <View className="pt-5 px-4 pb-4 flex-row items-center gap-3">
                <View className="w-10 h-10 rounded-[12px] items-center justify-center" style={{ backgroundColor: 'var(--c-brand-surface)', boxShadow: plain ? undefined : 'var(--e-brand)' } as any}>
                    <FontAwesome5 name="basketball-ball" size={16} color="var(--c-on-brand)" />
                </View>
                <View className="flex-col">
                    <Text className="text-[17px] font-black tracking-tight leading-tight" style={{ color: 'var(--c-ink-strong)' }}>BCMS</Text>
                    {/* Long club names („Clubul Sportiv Școlar …”) wrap to a second line, then
                        the whole name is in the tooltip. */}
                    <Text className="text-[11.5px] font-semibold leading-[1.3] mt-0.5 max-w-[160px]" style={{ color: 'var(--c-muted)' }} numberOfLines={2} {...({ title: subtitle ?? session?.clubName ?? tr('Clubul tău') } as any)}>{subtitle ?? session?.clubName ?? tr('Clubul tău')}</Text>
                </View>
            </View>

            {/* Navigation Links */}
            <View role="navigation" aria-label={tr('Meniu principal')} className="flex-1 py-1 px-2.5 gap-1 relative">
                {items.filter((item) => !item.superadminOnly || isSuperadmin(session)).map((item, index, shown) => {
                    const cleanHref = item.href;
                    const groupStart = item.group && item.group !== shown[index - 1]?.group;
                    const isActive = normalizedPathname.startsWith(cleanHref) || (cleanHref === '/admin/dashboard' && normalizedPathname === '/admin')
                        || (activeHref === cleanHref && !shown.some((other) => normalizedPathname.startsWith(other.href)));
                    return (
                        <Fragment key={item.href}>
                        {groupStart ? (
                            plain ? (
                                <Text className={`t-label px-3 pb-1 ${index ? 'pt-4' : 'pt-1'}`} style={{ color: 'var(--c-muted)' }}>{item.group}</Text>
                            ) : (
                                <Text className={`t-eyebrow px-3 pb-1 ${index ? 'pt-3' : 'pt-1'}`} style={{ color: 'var(--c-faint)' }}>{item.group}</Text>
                            )
                        ) : null}
                        <View className="relative">
                            {/* Link, not NavLink: NavLink sets aria-current from its own URL match
                                and ignored ours, so detail pages (Echipă → Clubul meu) marked nothing. */}
                            <Link
                                to={item.href}
                                aria-current={isActive ? 'page' : undefined}
                                className="block no-underline"
                            >
                                {plain ? (
                                <View
                                    className={`flex-row items-center gap-2.5 px-3 h-9 rounded-[8px] ${isActive ? '' : 'hover:bg-[var(--c-surface-2)]'}`}
                                    style={isActive ? { backgroundColor: 'var(--c-surface-3)' } : undefined}
                                >
                                    <MaterialIcons name={item.icon} size={18} color={isActive ? 'var(--c-brand-fg)' : 'var(--c-muted)'} />
                                    <Text className="flex-1 min-w-0 text-[13.5px]" style={{ color: isActive ? 'var(--c-ink-strong)' : 'var(--c-ink-soft)', fontWeight: isActive ? '700' : '500' } as any} numberOfLines={1}>
                                        {item.label}
                                    </Text>
                                    {item.badge ? <MenuBadge count={item.badge} /> : null}
                                </View>
                                ) : (
                                <View
                                    className="flex-row items-center px-3 py-2.5 rounded-[12px] border"
                                    style={isActive
                                        ? { backgroundColor: 'var(--c-surface-tint)', borderColor: 'var(--c-brand-border)' } as any
                                        : { borderColor: 'transparent' } as any}
                                >
                                    <View
                                        className="w-8 h-8 rounded-[10px] items-center justify-center mr-2.5 border"
                                        style={isActive
                                            ? { backgroundColor: 'var(--c-brand-surface)', borderColor: 'transparent' } as any
                                            : { backgroundColor: 'var(--c-surface-2)', borderColor: 'var(--c-border)' } as any}
                                    >
                                        <MaterialIcons
                                            name={item.icon}
                                            size={17}
                                            color={isActive ? 'var(--c-on-brand)' : 'var(--c-muted)'}
                                        />
                                    </View>
                                    <Text className="flex-1 min-w-0 text-[13px]" style={{ color: isActive ? 'var(--c-brand-fg)' : 'var(--c-muted)', fontWeight: isActive ? '800' : '600' } as any} numberOfLines={1}>
                                        {item.label}
                                    </Text>
                                    {item.badge ? <MenuBadge count={item.badge} /> : null}
                                </View>
                                )}
                            </Link>
                            {isActive && !plain && (
                                <View className="absolute -left-2.5 top-2.5 bottom-2.5 w-1 rounded-r-full" style={{ backgroundColor: 'var(--c-brand-surface)' }} />
                            )}
                        </View>
                        </Fragment>
                    );
                })}
            </View>
        </View>
    );
}
