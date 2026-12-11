import React from 'react';
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator } from '@/src/web/reactNative';
import {
  ChevronLeft, ChevronRight, LayoutGrid, List, CalendarDays, Download, RotateCw, X, Search,
} from 'lucide-react';
import { EVENT_TYPE_META } from '../scheduleShared';
import { plural } from '../../../utils/plural';

import { tr } from '../../../i18n';
/*
 * The player schedule's control surface, in ONE row.
 *
 * This is a COPY of the admin ScheduleToolbar's geometry (components/schedule/
 * admin/ScheduleToolbar.tsx), deliberately duplicated rather than shared so the
 * admin file stays untouched and the player build can never grow an admin
 * affordance by accident.
 *
 * It replaces three stacked rows on the player screen — a 36px "Programul meu"
 * page title, a month-range line, and a standalone view switcher — which cost
 * ~230px of chrome before a single day of the calendar was visible. The month
 * label and its arrows also move here from the calendar card's own header,
 * which was printing the month a second time.
 *
 * What is intentionally ABSENT versus admin: no "Adaugă eveniment", no advanced
 * filter modal (coach/team/show-cancelled), no FRB sync. Players get the two
 * read-only actions they already had: export and refresh.
 */

export type PlayerScheduleView = 'month' | 'week' | 'agenda';
export type PlayerEventFilter = 'all' | 'training' | 'match' | 'camp';

const VIEW_OPTIONS: { key: PlayerScheduleView; icon: typeof LayoutGrid; label: string }[] = [
  { key: 'month', icon: LayoutGrid, label: tr('Lună') },
  { key: 'week', icon: CalendarDays, label: tr('Săptămână') },
  { key: 'agenda', icon: List, label: tr('Agendă') },
];

// Mirrors the player screen's existing filter set (a subset of the admin
// types) — the filtering behaviour is unchanged, only the chip geometry is.
const FILTER_ORDER: { key: Exclude<PlayerEventFilter, 'all'>; label: string }[] = [
  { key: 'training', label: tr('Antrenamente') },
  { key: 'match', label: tr('Meciuri') },
  { key: 'camp', label: tr('Cantonamente') },
];

/** Compact icon button — 44px touch target on mobile, admin IconButton geometry (36x36, radius 10) from lg. */
function IconButton({
  onPress, label, disabled, children,
}: {
  onPress: () => void;
  label: string;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={label}
      className={`relative w-11 h-11 lg:w-9 lg:h-9 rounded-[10px] items-center justify-center border bg-[var(--c-surface)] border-[var(--c-border)] ${
        disabled ? 'opacity-50' : ''
      }`}
    >
      {children}
    </TouchableOpacity>
  );
}

export function PlayerScheduleToolbar({
  monthLabel,
  year,
  eventCount,
  onNavigateMonth,
  onToday,
  view,
  onViewChange,
  filter,
  onFilterChange,
  typeCounts,
  onExport,
  onRefresh,
  refreshing,
  isMobile,
  searchValue,
  onClearSearch,
}: {
  monthLabel: string;
  year: number;
  /** null while the month is still loading, undefined when it failed: never „0 evenimente” without an answer. */
  eventCount: number | null | undefined;
  onNavigateMonth: (delta: number) => void;
  onToday: () => void;
  view: PlayerScheduleView;
  onViewChange: (view: PlayerScheduleView) => void;
  filter: PlayerEventFilter;
  onFilterChange: (value: PlayerEventFilter) => void;
  typeCounts: Record<string, number>;
  onExport: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  isMobile: boolean;
  searchValue: string;
  onClearSearch: () => void;
}) {
  const monthTitle = `${monthLabel.charAt(0).toUpperCase()}${monthLabel.slice(1)} ${year}`;

  // ── Month stepper ──────────────────────────────────────────────────────
  const monthNav = (
    <View className="flex-row items-center gap-1">
      <TouchableOpacity
        onPress={() => onNavigateMonth(-1)}
        accessibilityLabel={tr('Luna anterioară')}
        className="w-8 h-8 rounded-[9px] items-center justify-center border border-[var(--c-border)] bg-[var(--c-surface)]"
      >
        <ChevronLeft size={16} color="var(--c-ink-soft)" />
      </TouchableOpacity>
      <TouchableOpacity
        onPress={onToday}
        accessibilityLabel={tr('Mergi la luna curentă')}
        className="px-2.5 h-8 justify-center"
      >
        {/* min-width keeps the arrows from shifting as the month name changes
            length ("mai" vs "septembrie"). */}
        <Text
          className="text-[15px] font-bold tracking-tight"
          style={{ color: 'var(--c-ink)', minWidth: isMobile ? 118 : 132 } as any}
          numberOfLines={1}
        >
          {monthTitle}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        onPress={() => onNavigateMonth(1)}
        accessibilityLabel={tr('Luna următoare')}
        className="w-8 h-8 rounded-[9px] items-center justify-center border border-[var(--c-border)] bg-[var(--c-surface)]"
      >
        <ChevronRight size={16} color="var(--c-ink-soft)" />
      </TouchableOpacity>
    </View>
  );

  // ── View switcher — icon-only on mobile, icon+label on desktop ─────────
  const viewSwitcher = (
    <View
      className="flex-row items-center rounded-[10px] p-[3px] gap-[2px]"
      style={{ backgroundColor: 'var(--c-surface-3)' }}
    >
      {VIEW_OPTIONS.map(({ key, icon: Icon, label }) => {
        const active = view === key;
        return (
          <TouchableOpacity
            key={key}
            onPress={() => onViewChange(key)}
            accessibilityLabel={label}
            className={`flex-row items-center gap-1.5 rounded-[8px] justify-center ${
              isMobile ? 'h-10 w-10' : 'h-[28px] px-2.5'
            }`}
            style={active ? { backgroundColor: 'var(--c-surface)', boxShadow: 'var(--e-xs)' } as any : undefined}
          >
            <Icon size={14} color={active ? 'var(--c-brand-fg)' : 'var(--c-muted)'} />
            {!isMobile && (
              <Text
                className="text-[12px] font-semibold"
                style={{ color: active ? 'var(--c-ink)' : 'var(--c-muted)' }}
              >
                {label}
              </Text>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );

  // ── Type filters, doubling as the calendar's colour key ────────────────
  const typeChips = (
    <View className="flex-row items-center gap-1.5">
      <TouchableOpacity
        onPress={() => onFilterChange('all')}
        className={`${isMobile ? 'h-10' : 'h-8'} px-3 rounded-[9px] justify-center border ${
          filter === 'all' ? 'border-transparent' : 'border-[var(--c-border)] bg-[var(--c-surface)]'
        }`}
        style={filter === 'all' ? { backgroundColor: 'var(--c-brand-surface)' } : undefined}
      >
        <Text
          className="text-[12px] font-semibold"
          style={{ color: filter === 'all' ? 'var(--c-on-brand)' : 'var(--c-ink-soft)' }}
        >{tr('Toate')}</Text>
      </TouchableOpacity>

      {FILTER_ORDER.map(({ key, label }) => {
        const meta = EVENT_TYPE_META[key];
        const active = filter === key;
        const count = typeCounts[key] ?? 0;
        return (
          <TouchableOpacity
            key={key}
            onPress={() => onFilterChange(active ? 'all' : key)}
            className={`flex-row items-center gap-1.5 ${isMobile ? 'h-10' : 'h-8'} px-2.5 rounded-[9px] border ${
              active ? 'border-transparent' : 'border-[var(--c-border)] bg-[var(--c-surface)]'
            }`}
            style={active ? { backgroundColor: meta.solid } : undefined}
          >
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 999,
                backgroundColor: active ? 'var(--c-on-brand)' : meta.solid,
              }}
            />
            <Text
              className="text-[12px] font-semibold"
              style={{ color: active ? 'var(--c-on-brand)' : 'var(--c-ink-soft)' }}
              numberOfLines={1}
            >
              {label}
            </Text>
            {count > 0 && (
              <Text
                className="text-[11px] font-semibold"
                style={{ color: active ? 'rgba(255,255,255,0.75)' : 'var(--c-faint)' }}
              >
                {count}
              </Text>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );

  const actions = (
    <View className="flex-row items-center gap-1.5">
      <IconButton onPress={onExport} label={tr('Exportă luna (.ics)')}>
        <Download size={15} color="var(--c-muted)" />
      </IconButton>
      <IconButton onPress={onRefresh} label={tr('Reîmprospătează')} disabled={refreshing}>
        {refreshing
          ? <ActivityIndicator size="small" color="var(--c-brand-fg)" />
          : <RotateCw size={15} color="var(--c-muted)" />}
      </IconButton>
    </View>
  );

  // Applied-search pill. Only rendered when a search is actually scoping the
  // view, so the row costs nothing in the common case.
  const activePills = searchValue ? (
    <View className="flex-row items-center flex-wrap gap-1.5 mt-2">
      <View
        className="flex-row items-center gap-1.5 h-7 pl-2.5 pr-1.5 rounded-[8px]"
        style={{ backgroundColor: 'var(--c-surface-3)' }}
      >
        <Search size={11} color="var(--c-muted)" />
        <Text className="text-[11px] font-semibold" style={{ color: 'var(--c-ink-soft)' }}>
          {searchValue}
        </Text>
        <TouchableOpacity onPress={onClearSearch} accessibilityLabel={tr('Golește căutarea')} className="p-0.5">
          <X size={12} color="var(--c-muted)" />
        </TouchableOpacity>
      </View>
    </View>
  ) : null;

  if (isMobile) {
    // Month on its own full-width row — sharing it with the view switcher and
    // actions squeezed "Septembrie 2026" to "Septembrie …".
    return (
      <View>
        <View className="flex-row items-center gap-2">
          <TouchableOpacity
            onPress={() => onNavigateMonth(-1)}
            accessibilityLabel={tr('Luna anterioară')}
            className="ui-press w-10 h-10 rounded-[11px] items-center justify-center border border-[var(--c-border)] bg-[var(--c-surface)]"
          >
            <ChevronLeft size={18} color="var(--c-ink-soft)" />
          </TouchableOpacity>
          <TouchableOpacity onPress={onToday} accessibilityLabel={tr('Mergi la luna curentă')} className="flex-1 items-center justify-center h-10">
            <Text className="text-[17px] font-bold" style={{ color: 'var(--c-ink)' }} numberOfLines={1}>{monthTitle}</Text>
            <Text className="text-[11.5px] font-medium" style={{ color: 'var(--c-faint)' }}>
              {eventCount === undefined ? '' : eventCount === null ? tr('Se încarcă…') : plural(eventCount, tr('eveniment'), tr('evenimente'))}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => onNavigateMonth(1)}
            accessibilityLabel={tr('Luna următoare')}
            className="ui-press w-10 h-10 rounded-[11px] items-center justify-center border border-[var(--c-border)] bg-[var(--c-surface)]"
          >
            <ChevronRight size={18} color="var(--c-ink-soft)" />
          </TouchableOpacity>
        </View>
        <View className="flex-row items-center justify-between gap-2 mt-2.5">
          {viewSwitcher}
          {actions}
        </View>

        {/* Horizontal scroll rather than wrap: the chips wrapped onto multiple
            lines on a 390px phone, and a wrapping filter row makes the content
            below jump every time a filter changes. */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          className="mt-2.5 -mx-4"
          contentContainerStyle={{ paddingHorizontal: 16 }}
        >
          {typeChips}
        </ScrollView>

        {activePills}
      </View>
    );
  }

  return (
    <View>
      <View className="flex-row items-center gap-3 flex-wrap">
        {monthNav}

        <Text className="text-[12px] font-medium" style={{ color: 'var(--c-faint)' }}>
          {eventCount === undefined ? '' : eventCount === null ? tr('Se încarcă…') : plural(eventCount, tr('eveniment'), tr('evenimente'))}
        </Text>

        <View className="w-px h-6" style={{ backgroundColor: 'var(--c-border)' }} />

        {typeChips}

        <View className="ml-auto flex-row items-center gap-2">
          {viewSwitcher}
          {actions}
        </View>
      </View>
      {activePills}
    </View>
  );
}
