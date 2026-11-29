import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from '@/src/web/reactNative';
import { useRouter } from '@/src/web/expoRouter';
import Button from '../ui/Button';
import { announcementsApi, type Announcement, type AnnouncementSummary } from '../../services/announcementsApi';
import { announcementsPath, metaLine, progressLabel } from '../../utils/announcements';
import { AnnouncementText, ProgressBar, Tag, UnreadDot } from './AnnouncementParts';
import { tr } from '../../i18n';

/**
 * The „Anunțuri” card on Acasă (Val 5).
 *  - member (player, parent): only when something is pinned or unread, at
 *    most two, „Am citit” right there; otherwise nothing, Acasă stays as is.
 *  - coach: what is pinned or unread for them, and how their latest
 *    announcement is doing, with „Anunț nou”.
 *  - admin: the club's latest three (scheduled too) with their progress.
 */

type Variant = 'member' | 'coach' | 'admin';

function Row({ item, onOpen, onAck, acking }: { item: Announcement; onOpen: () => void; onAck?: () => void; acking?: boolean }) {
  // Authors and admins watch an announcement; they don't read or confirm it.
  const unread = !item.read && !item.scheduled && !item.canManage;
  const needsAck = item.requiresAck && !item.canManage && !item.scheduled && !item.ackedAt;
  return (
    <View className="px-4 py-3 gap-1">
      <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={item.title} className="ui-press gap-1">
        <View className="flex-row items-start gap-2">
          {item.pinned ? <Tag label={tr('Fixat')} tone="warning" icon="push-pin" /> : null}
          <Text className={`flex-1 min-w-0 text-[14px] leading-5 ${unread ? 'font-bold' : 'font-semibold'}`} style={{ color: 'var(--c-ink)' }} numberOfLines={2}>{item.title}</Text>
          {item.scheduled ? <Tag label={tr('Programat')} /> : null}
          {unread ? <View className="pt-1.5"><UnreadDot /></View> : null}
        </View>
        {unread ? <AnnouncementText body={item.body} clamp={2} /> : null}
      </Pressable>
      <View className="flex-row items-center justify-between gap-3 flex-wrap">
        <Text className="t-meta flex-1 min-w-[140px]" style={{ color: 'var(--c-muted)' }} numberOfLines={1}>
          {metaLine(item)}{item.requiresAck && item.ackedAt && !item.canManage ? ` · ${tr('ai confirmat')}` : ''}
        </Text>
        {needsAck && onAck ? <Button size="sm" variant="primary" label={tr('Am citit')} onPress={onAck} loading={acking} /> : null}
      </View>
      {item.progress && item.progress.total > 0 ? (
        <View className="flex-row items-center gap-2">
          <ProgressBar value={item.progress.confirmed} total={item.progress.total} />
          <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{progressLabel(item.progress, item.requiresAck)}</Text>
        </View>
      ) : null}
    </View>
  );
}

export default function AnnouncementsHomeCard({ variant, role, className }: { variant: Variant; role: string | null | undefined; className?: string }) {
  const router = useRouter();
  const base = announcementsPath(role);
  const [data, setData] = useState<AnnouncementSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const [ackingId, setAckingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setFailed(false);
      setData(await announcementsApi.summary());
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const acknowledge = async (item: Announcement) => {
    setAckingId(item.id);
    try {
      const result = await announcementsApi.acknowledge(item.id);
      setData((current) => current && {
        ...current,
        unreadCount: Math.max(0, current.unreadCount - (item.read ? 0 : 1)),
        items: current.items.map((row) => (row.id === item.id ? { ...row, read: true, ackedAt: result.ackedAt } : row)),
      });
    } catch {
      router.push(`${base}?a=${item.id}` as any);
    } finally {
      setAckingId(null);
    }
  };

  // A home card never blocks the page: no data, no card (the page has its own errors).
  if (failed || !data) return null;

  const items = variant === 'member' ? data.items.slice(0, 2) : data.items;
  const extra = variant === 'coach' && data.latestOwn && !items.some((item) => item.id === data.latestOwn!.id) ? [data.latestOwn] : [];
  const rows = [...items, ...extra];
  if (variant === 'member' && rows.length === 0) return null;

  const open = (item: Announcement) => router.push(`${base}?a=${item.id}` as any);

  return (
    <View
      className={`rounded-[16px] border overflow-hidden ${className ?? ''}`}
      style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' } as any}
      accessibilityRole={'region' as any}
      accessibilityLabel={tr('Anunțuri')}
    >
      <View className="flex-row items-center justify-between gap-3 px-4 pt-3.5 pb-2">
        <View className="flex-row items-center gap-2 min-w-0">
          <Text accessibilityRole="header" aria-level={2} className="text-[15px] font-bold" style={{ color: 'var(--c-ink)' }}>{tr('Anunțuri')}</Text>
          {data.unreadCount ? <Tag label={data.unreadCount === 1 ? tr('1 nou') : tr('{0} noi', { '0': data.unreadCount })} tone="brand" /> : null}
        </View>
        <View className="flex-row items-center gap-2">
          <Button size="sm" variant="ghost" label={data.total ? tr('Toate ({0})', { '0': data.total }) : tr('Toate')} onPress={() => router.push(base as any)} />
          {data.canWrite && variant !== 'member' ? (
            <Button size="sm" variant="primary" icon="add" label={tr('Anunț nou')} iconOnlyOnMobile onPress={() => router.push(`${base}?nou=1` as any)} />
          ) : null}
        </View>
      </View>
      {rows.length ? (
        <View className="[&>*+*]:border-t [&>*+*]:border-t-[color:var(--c-border-soft)] border-t" style={{ borderColor: 'var(--c-border-soft)' }}>
          {rows.map((item) => (
            <Row key={item.id} item={item} onOpen={() => open(item)} onAck={() => acknowledge(item)} acking={ackingId === item.id} />
          ))}
        </View>
      ) : (
        <Text className="px-4 pb-4 t-meta" style={{ color: 'var(--c-muted)' }}>
          {tr('Niciun anunț încă. Ce scrii aici ajunge pe Acasă la familii și ca notificare pe telefon.')}
        </Text>
      )}
    </View>
  );
}
