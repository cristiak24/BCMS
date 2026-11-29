import { Fragment } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from '@/src/web/reactNative';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { guardNavigation } from '../utils/leaveGuard';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { theme } from '../constants/designSystem';
import { MenuBadge, type AdminMenuIconName } from './Sidebar';

import { tr } from '../i18n';
type BottomItem = {
  href: string;
  label: string;
  icon: AdminMenuIconName;
  match: string;
};

type MenuItem = {
  href: string;
  label: string;
  icon: AdminMenuIconName;
  badge?: number;
  group?: string;
};

type MobileBottomNavigationProps = {
  items: BottomItem[];
  pathname: string;
  isDashboard: boolean;
  moreIsActive?: boolean;
  bottomInset: number;
  onOpenMore?: () => void;
};

type MobileNavigationSheetProps = {
  visible: boolean;
  items: MenuItem[];
  activeHref?: string;
  onClose: () => void;
  bottomInset: number;
};

export function MobileBottomNavigation({
  items,
  pathname,
  isDashboard,
  moreIsActive,
  bottomInset,
  onOpenMore,
}: MobileBottomNavigationProps) {
  return (
    // Structural surfaces use tokens, matching Sidebar, so the bar players see on
    // every screen tracks light/dark instead of staying white on a dark shell.
    <View
      role="navigation"
      aria-label={tr('Navigare principală')}
      className="flex lg:hidden flex-row items-center border-t fixed bottom-0 left-0 right-0 w-full z-20 px-2 max-[359px]:px-1"
      style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', paddingTop: 10, paddingBottom: 'max(12px, env(safe-area-inset-bottom, 0px))', ...theme.shadow.lift } as any}
    >
      {items.map((item) => {
        const isActive = item.match === 'dashboard' ? isDashboard : pathname.includes(item.match);

        return (
          <RouterLink key={item.href} to={item.href} aria-current={isActive ? 'page' : undefined} className="flex-1 no-underline">
            <View className="items-center justify-center py-1 px-1 max-[359px]:px-0">
              <View className="items-center justify-center rounded-[18px] px-2 max-[359px]:px-1 py-2 min-h-[52px] w-full" style={{ backgroundColor: isActive ? 'var(--c-surface-tint)' : 'transparent' }}>
                <MaterialIcons name={item.icon} size={20} color={isActive ? theme.colors.royal : theme.colors.faint} />
                <Text className="text-[11px] mt-1 font-semibold max-[359px]:tracking-[-0.01em]" style={{ color: isActive ? theme.colors.royal : theme.colors.faint }} numberOfLines={1}>
                  {item.label}
                </Text>
              </View>
            </View>
          </RouterLink>
        );
      })}
      {onOpenMore ? (
        <Pressable
          onPress={onOpenMore}
          className="flex-1 items-center justify-center py-1 px-1 max-[359px]:px-0"
          accessibilityRole="button"
          // Starts with the visible text (WCAG 2.5.3): „Toate secțiunile” alone
          // could not be reached by saying "Mai mult".
          accessibilityLabel={tr('Mai mult: toate secțiunile')}
          // A page reached through „Mai mult” (Conturi, Jurnal…) marks it, as the sheet marks the page.
          {...({ 'aria-current': moreIsActive ? 'page' : undefined } as any)}
        >
          <View className="items-center justify-center rounded-[18px] px-2 max-[359px]:px-1 py-2 min-h-[52px] w-full" style={{ backgroundColor: moreIsActive ? 'var(--c-surface-tint)' : 'transparent' }}>
            <MaterialIcons name="apps" size={20} color={moreIsActive ? theme.colors.royal : theme.colors.faint} />
            <Text className="text-[11px] mt-1 font-semibold max-[359px]:tracking-[-0.01em]" style={{ color: moreIsActive ? theme.colors.royal : theme.colors.faint }} numberOfLines={1}>{tr('Mai mult')}</Text>
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}

export function MobileNavigationSheet({
  visible,
  items,
  activeHref,
  onClose,
  bottomInset,
}: MobileNavigationSheetProps) {
  const navigate = useNavigate();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable className="ui-backdrop flex-1 justify-end" style={{ backgroundColor: 'rgba(10,15,28,0.5)' }} onPress={onClose}>
        <Pressable
          className="ui-sheet rounded-t-[22px] px-4 pt-3 border-t"
          style={{
            backgroundColor: 'var(--c-surface)',
            borderColor: 'var(--c-border)',
            paddingBottom: 'max(28px, calc(env(safe-area-inset-bottom, 0px) + 18px))',
            boxShadow: '0 -12px 32px -12px rgba(0,0,0,0.35)',
          } as any}
        >
          <View className="self-center w-10 h-1 rounded-full mb-4" style={{ backgroundColor: 'var(--c-border-strong)' }} />
          <View className="flex-row items-center justify-between mb-3 px-1">
            <Text className="text-[18px] font-bold" style={{ color: 'var(--c-ink)' }}>{tr('Meniu')}</Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={tr('Închide meniul')}
              className="ui-press w-9 h-9 rounded-full items-center justify-center"
              style={{ backgroundColor: 'var(--c-surface-2)' }}
            >
              <MaterialIcons name="close" size={18} color="var(--c-ink-soft)" />
            </Pressable>
          </View>
          <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: '62vh' } as any}>
            {/* Two-column tiles: every destination visible at once instead of a
                long list to scroll. */}
            <View className="grid grid-cols-2 gap-2 pb-2">
              {items.map((item, index) => {
                const active = activeHref === item.href;
                const groupStart = item.group && item.group !== items[index - 1]?.group;
                return (
                  <Fragment key={item.href}>
                  {groupStart ? (
                    <Text className={`col-span-2 t-eyebrow px-1 ${index ? 'pt-2' : ''}`} style={{ color: 'var(--c-faint)' }}>{item.group}</Text>
                  ) : null}
                  <Pressable
                    onPress={() => {
                      onClose();
                      guardNavigation(() => navigate(item.href));
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    {...({ 'aria-current': active ? 'page' : undefined } as any)}
                    accessibilityLabel={item.label}
                    className="ui-press min-h-[64px] rounded-[14px] px-3 py-3 flex-row items-center gap-2.5 border text-left"
                    style={{
                      backgroundColor: active ? 'var(--c-brand-surface)' : 'var(--c-surface-2)',
                      borderColor: active ? 'var(--c-brand-surface)' : 'var(--c-border-soft)',
                    } as any}
                  >
                    <View
                      className="w-9 h-9 rounded-[10px] items-center justify-center shrink-0"
                      style={{ backgroundColor: active ? 'rgba(255,255,255,0.18)' : 'var(--c-surface)' }}
                    >
                      <MaterialIcons name={item.icon} size={18} color={active ? '#FFFFFF' : 'var(--c-brand-fg)'} />
                    </View>
                    <Text
                      className="text-[13.5px] font-semibold flex-1 min-w-0 leading-tight"
                      style={{ color: active ? '#FFFFFF' : 'var(--c-ink)' }}
                      numberOfLines={2}
                    >
                      {item.label}
                    </Text>
                    {item.badge ? <MenuBadge count={item.badge} /> : null}
                  </Pressable>
                  </Fragment>
                );
              })}
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
