import { useEffect, useState } from 'react';
import { Pressable, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { logisticsApi, type EventLogistics } from '../../services/logisticsApi';
import { childStateLabel, freeSeats } from '../../utils/logistics';
import { plural } from '../../utils/plural';
import { tr } from '../../i18n';

/**
 * The event sheet's „Deplasare” row (Val 6): one line on where things stand
 * and a link to the transport page. Staff see it on matches and camps (to
 * start transport); families only once transport is on or help is asked for.
 * Renders nothing while loading, on an error, or when there is nothing to show.
 */
export default function TransportSummary({ eventId, eventType, onOpen, variant = 'sheet' }: {
  eventId: number;
  eventType: string;
  onOpen: () => void;
  variant?: 'sheet' | 'card';
}) {
  const [data, setData] = useState<EventLogistics | null>(null);

  useEffect(() => {
    let active = true;
    setData(null);
    logisticsApi.get(eventId).then((next) => { if (active) setData(next); }).catch(() => { if (active) setData(null); });
    return () => { active = false; };
  }, [eventId]);

  if (!data) return null;
  const travel = eventType === 'match' || eventType === 'camp';
  const hasSomething = data.transportOpen || data.tasks.length > 0;
  if (data.family && !hasSomething) return null;
  if (data.staff && !hasSomething && (!travel || !data.open || !data.canManage)) return null;

  const lines: string[] = [];
  if (data.staff) {
    if (!data.transportOpen) lines.push(tr('Transportul nu e pornit.'));
    else {
      const { inRide, own, missing } = data.staff.counts;
      lines.push([
        tr('{0} în mașini', { '0': inRide }),
        own ? tr('{0} pe cont propriu', { '0': own }) : null,
        missing ? tr('{0} fără transport', { '0': missing }) : null,
      ].filter(Boolean).join(' · '));
    }
  } else if (data.family && data.transportOpen) {
    data.family.children.forEach((child) => lines.push(tr(childStateLabel(child, data.rides))));
    const free = data.rides.reduce((sum, ride) => sum + freeSeats(ride), 0);
    if (data.family.children.some((child) => child.mode === 'none') && free) {
      lines.push(free === 1 ? tr('1 loc liber în mașini') : tr('{0} libere în mașini', { '0': plural(free, 'loc', 'locuri') }));
    }
  }
  if (data.tasks.length) {
    const open = data.tasks.reduce((sum, task) => sum + Math.max(0, task.slots - task.filled), 0);
    lines.push(open
      ? tr('Ajutor: {0}', { '0': `${plural(open, 'loc', 'locuri')} ${open === 1 ? 'liber' : 'libere'}` })
      : tr('Ajutor: toate locurile sunt ocupate'));
  }

  const actionLabel = data.staff && !data.transportOpen && !data.tasks.length ? tr('Organizează deplasarea') : tr('Deschide deplasarea');
  return (
    <View
      className={`rounded-[14px] border px-4 py-3 gap-2 ${variant === 'card' ? 'lg:p-5' : ''}`}
      style={{ borderColor: 'var(--c-border)', backgroundColor: variant === 'card' ? 'var(--c-surface)' : 'var(--c-surface-2)', boxShadow: variant === 'card' ? 'var(--e-sm)' : undefined } as any}
    >
      <View className="flex-row items-center gap-2">
        <MaterialIcons name="directions-car" size={16} color="var(--c-brand-fg)" />
        <Text accessibilityRole="header" aria-level={3} className="t-eyebrow" style={{ color: 'var(--c-brand-fg)' }}>{tr('Deplasare')}</Text>
      </View>
      {lines.map((line) => (
        <Text key={line} className="text-[13.5px] font-medium leading-5" style={{ color: 'var(--c-ink-soft)' }}>{line}</Text>
      ))}
      <Pressable
        onPress={onOpen}
        accessibilityRole="link"
        className="ui-press self-start flex-row items-center gap-1 min-h-[36px]"
      >
        <Text className="text-[13.5px] font-semibold" style={{ color: 'var(--c-brand-fg)' }}>{actionLabel}</Text>
        <MaterialIcons name="chevron-right" size={18} color="var(--c-brand-fg)" />
      </Pressable>
    </View>
  );
}
