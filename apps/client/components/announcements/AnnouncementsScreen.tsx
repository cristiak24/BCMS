import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { useLocalSearchParams, useRouter, usePathname } from '@/src/web/expoRouter';
import { useSession } from '../../context/AuthContext';
import { useHeader } from '../HeaderContext';
import PageContainer from '../ui/PageContainer';
import PageHero from '../admin/PageHero';
import Button from '../ui/Button';
import ConfirmDialog from '../ui/ConfirmDialog';
import FilterChips from '../ui/FilterChips';
import { DenseList, DenseRow } from '../ui/DenseList';
import { Skeleton } from '../ui/Skeleton';
import { EmptyState, ErrorState } from '../ui/ScreenState';
import { ToastHost, useToasts } from '../ui/Toast';
import { useResponsive } from '../../hooks/useResponsive';
import { isNotFound } from '../../services/apiClient';
import { clubDocumentsApi } from '../../services/clubDocumentsApi';
import {
  announcementsApi,
  type Announcement,
  type AnnouncementFilter,
  type AnnouncementReceipts,
} from '../../services/announcementsApi';
import { metaLine, progressLabel, receiptLabel, receiptTone } from '../../utils/announcements';
import { formatDate, formatDateTime } from '../../utils/dates';
import { loadFailureMessage } from '../../utils/errorMessages';
import { AnnouncementText, DocumentRow, ProgressBar, Tag, UnreadDot } from './AnnouncementParts';
import ComposeAnnouncement from './ComposeAnnouncement';
import { tr } from '../../i18n';

/**
 * „Anunțuri” (Val 5): one screen for every role — /announcements (player,
 * parent), /coach/announcements, /admin/announcements (admin, accountant,
 * staff). A list with a reading pane on desktop; on a phone the list, and
 * the announcement on its own page (?a=<id>). Opening one marks it read
 * (and its notification); „Am citit” only when the author asked for it.
 * Authors and admins also see who confirmed and can remind the rest.
 */

const PAGE = 30;

function ListRow({ item, selected, onPress }: { item: Announcement; selected: boolean; onPress: () => void }) {
  const unread = !item.read && !item.scheduled && !item.canManage;
  return (
    <DenseRow selected={selected} stacked>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={`${item.title}${unread ? `, ${tr('necitit')}` : ''}`}
        className="ui-press gap-1 -mx-3 -my-2.5 px-3 py-2.5"
      >
        <View className="flex-row items-start gap-2">
          <Text
            className={`flex-1 min-w-0 text-[14px] leading-5 ${unread ? 'font-bold' : 'font-semibold'}`}
            style={{ color: 'var(--c-ink)' }}
            numberOfLines={2}
          >
            {item.title}
          </Text>
          {item.pinned ? <Tag label={tr('Fixat')} tone="warning" icon="push-pin" /> : null}
          {item.scheduled ? <Tag label={tr('Programat')} /> : null}
          {unread ? <View className="pt-1.5"><UnreadDot /></View> : null}
        </View>
        <Text className="t-meta" style={{ color: 'var(--c-muted)' }} numberOfLines={1}>{metaLine(item)}</Text>
        {item.progress && item.progress.total > 0 ? (
          <View className="flex-row items-center gap-2 mt-1">
            <ProgressBar value={item.progress.confirmed} total={item.progress.total} />
            <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{`${item.progress.confirmed} / ${item.progress.total}`}</Text>
          </View>
        ) : item.requiresAck && !item.canManage && !item.scheduled ? (
          <Text className="t-meta" style={{ color: item.ackedAt ? 'var(--c-success-fg)' : 'var(--c-warning-fg)' }}>
            {item.ackedAt ? tr('Ai confirmat') : tr('Cere confirmare')}
          </Text>
        ) : null}
      </Pressable>
    </DenseRow>
  );
}

function Receipts({ item, onReminded }: { item: Announcement; onReminded: (message: string, ok: boolean) => void }) {
  const [data, setData] = useState<AnnouncementReceipts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'pending'>('all');
  const [reminding, setReminding] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await announcementsApi.receipts(item.id));
    } catch (err) {
      setError(loadFailureMessage(err));
    }
  }, [item.id]);

  useEffect(() => { setData(null); void load(); }, [load]);

  if (error) return <ErrorState title={tr('Nu am putut încărca confirmările')} message={error} actionLabel={tr('Reîncearcă')} onAction={load} />;
  if (!data) return <View className="gap-2">{[0, 1, 2].map((key) => <Skeleton key={key} className="h-[48px] w-full rounded-[10px]" />)}</View>;

  const staff = data.audience === 'staff';
  const rows = staff
    ? data.people.map((person) => ({ key: `u${person.userId}`, name: person.name, state: person.state, detail: person.at ? formatDateTime(person.at) : '' }))
    : data.families.map((family) => ({
        key: `p${family.playerId}`,
        name: family.number != null ? `${family.name} · #${family.number}` : family.name,
        state: family.state,
        detail: family.by
          ? `${family.by.name}${family.by.role === 'parent' ? tr(' (părinte)') : ''}${family.by.at ? ` · ${formatDateTime(family.by.at)}` : ''}`
          : family.state === 'no_account' ? tr('nimeni nu poate primi anunțul') : family.accounts > 1 ? tr('{0} conturi legate', { '0': family.accounts }) : '',
      }));
  const pending = rows.filter((row) => row.state === 'unread' || row.state === 'opened');
  const shown = filter === 'pending' ? pending : rows;

  const remind = async () => {
    setReminding(true);
    try {
      const result = await announcementsApi.remind(item.id);
      onReminded(result.reminded ? tr('Amintire trimisă către {0}.', { '0': result.reminded }) : tr('Toți au confirmat deja.'), true);
      void load();
    } catch (err) {
      onReminded(err instanceof Error ? err.message : tr('Nu am putut trimite amintirea.'), false);
    } finally {
      setReminding(false);
    }
  };

  return (
    <View className="gap-3">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <FilterChips
          label={tr('Filtru confirmări')}
          value={filter}
          onChange={setFilter}
          options={[
            { key: 'all', label: tr('Toți'), count: rows.length },
            { key: 'pending', label: data.requiresAck ? tr('Neconfirmat') : tr('Necitit'), count: pending.length },
          ]}
        />
        {data.requiresAck && pending.length ? (
          <Button
            size="sm"
            variant="primary"
            icon="notifications-active"
            label={data.nextReminderAt ? tr('Amintire după {0}', { '0': formatDateTime(data.nextReminderAt) }) : tr('Trimite amintire ({0})', { '0': pending.length })}
            disabled={Boolean(data.nextReminderAt) || reminding}
            loading={reminding}
            onPress={remind}
          />
        ) : null}
      </View>
      {shown.length ? (
        <DenseList label={tr('Confirmări')}>
          {shown.map((row) => (
            <DenseRow key={row.key}>
              <View className="flex-1 min-w-0">
                <Text className="text-[13.5px] font-semibold" style={{ color: 'var(--c-ink)' }} numberOfLines={1}>{row.name}</Text>
                {row.detail ? <Text className="t-meta" style={{ color: 'var(--c-muted)' }} numberOfLines={1}>{row.detail}</Text> : null}
              </View>
              <Tag label={receiptLabel(row.state, data.requiresAck)} tone={receiptTone(row.state)} />
            </DenseRow>
          ))}
        </DenseList>
      ) : (
        <EmptyState compact icon="done-all" title={tr('Toți au confirmat')} message={tr('Nu mai e nimeni de amintit.')} />
      )}
    </View>
  );
}

function Reader({
  item,
  busyDocument,
  onBack,
  onAck,
  acking,
  onOpenDocument,
  onEdit,
  onWithdraw,
  showToast,
  isPhone,
}: {
  item: Announcement;
  busyDocument: boolean;
  onBack?: () => void;
  onAck: () => void;
  acking: boolean;
  onOpenDocument: () => void;
  onEdit: () => void;
  onWithdraw: () => void;
  showToast: (message: string, ok: boolean) => void;
  isPhone: boolean;
}) {
  const [tab, setTab] = useState<'message' | 'receipts'>('message');
  useEffect(() => { setTab('message'); }, [item.id]);
  const showReceipts = item.canManage && !item.scheduled;
  const needsAck = item.requiresAck && !item.canManage && !item.scheduled;

  const ackBlock = needsAck ? (
    item.ackedAt ? (
      <View className="flex-row items-center gap-2 rounded-[12px] px-3.5 py-3" style={{ backgroundColor: 'var(--c-success-bg)' }}>
        <MaterialIcons name="check-circle" size={18} color="var(--c-success-fg)" />
        <Text className="text-[13.5px] font-semibold" style={{ color: 'var(--c-success-fg)' }}>{tr('Ai confirmat · {0}', { '0': formatDateTime(item.ackedAt) })}</Text>
      </View>
    ) : (
      <View className="gap-1.5">
        <Button variant="primary" icon="check" label={tr('Am citit')} onPress={onAck} loading={acking} className="w-full" />
        <Text className="t-meta text-center" style={{ color: 'var(--c-muted)' }}>{item.signedAs === 'club' ? tr('Clubul vede că ai citit anunțul.') : tr('Antrenorul vede că ai citit anunțul.')}</Text>
      </View>
    )
  ) : null;

  return (
    <View className="gap-4 min-w-0">
      {onBack ? (
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel={tr('Înapoi la anunțuri')} className="ui-press flex-row items-center gap-1 self-start -ml-1 py-1">
          <MaterialIcons name="chevron-left" size={20} color="var(--c-brand-fg)" />
          <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-brand-fg)' }}>{tr('Anunțuri')}</Text>
        </Pressable>
      ) : null}
      <View className="flex-row items-start gap-3">
        <View className="flex-1 min-w-0 gap-1.5">
          <Text accessibilityRole="header" aria-level={2} className="text-[20px] font-bold leading-7" style={{ color: 'var(--c-ink)', overflowWrap: 'anywhere' } as any}>{item.title}</Text>
          <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>
            {[metaLine(item), item.pinned && item.pinnedUntil ? tr('fixat până pe {0}', { '0': formatDate(item.pinnedUntil) }) : null, item.editedAt ? tr('editat') : null, item.requiresAck ? tr('cere confirmare') : null].filter(Boolean).join(' · ')}
          </Text>
        </View>
        {item.canManage ? (
          <View className="flex-row gap-2 shrink-0">
            <Button size="sm" icon="edit" label={tr('Editează')} iconOnlyOnMobile onPress={onEdit} />
            <Button size="sm" variant="ghost" icon="delete-outline" label={item.scheduled ? tr('Anulează') : tr('Retrage')} iconOnlyOnMobile onPress={onWithdraw} />
          </View>
        ) : null}
      </View>

      {showReceipts ? (
        <FilterChips
          label={tr('Secțiune')}
          value={tab}
          onChange={setTab}
          scrollOnMobile={false}
          options={[
            { key: 'message', label: tr('Mesaj') },
            { key: 'receipts', label: item.progress ? `${tr('Confirmări')} · ${item.progress.confirmed} / ${item.progress.total}` : tr('Confirmări') },
          ]}
        />
      ) : null}

      {tab === 'receipts' && showReceipts ? (
        <Receipts item={item} onReminded={showToast} />
      ) : (
        <View className="gap-4">
          <AnnouncementText body={item.body} />
          {item.document ? <DocumentRow title={item.document.title} onOpen={onOpenDocument} busy={busyDocument} /> : null}
          {item.progress && showReceipts ? (
            <View className="flex-row items-center gap-2">
              <ProgressBar value={item.progress.confirmed} total={item.progress.total} />
              <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{progressLabel(item.progress, item.requiresAck)}</Text>
            </View>
          ) : null}
          {!isPhone ? ackBlock : null}
        </View>
      )}
      {isPhone && ackBlock ? (
        // A phone keeps „Am citit” at the bottom of the screen.
        <View
          className="sticky bottom-0 -mx-4 px-4 pt-3 border-t"
          style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', paddingBottom: 'max(12px, env(safe-area-inset-bottom))' } as any}
        >
          {ackBlock}
        </View>
      ) : null}
    </View>
  );
}

export default function AnnouncementsScreen() {
  const { session } = useSession();
  const role = String(session?.role ?? '');
  const router = useRouter();
  const pathname = usePathname();
  const { a: requested, nou } = useLocalSearchParams<{ a?: string; nou?: string }>();
  const { isDesktop } = useResponsive();
  const { setHeaderActions, setMobileFab } = useHeader();
  const { toasts, showToast, dismissToast } = useToasts();

  const [filter, setFilter] = useState<AnnouncementFilter>('all');
  const [items, setItems] = useState<Announcement[] | null>(null);
  const [total, setTotal] = useState(0);
  const [canWrite, setCanWrite] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState<Announcement | null>(null);
  const [missing, setMissing] = useState(false);
  const [acking, setAcking] = useState(false);
  const [busyDocument, setBusyDocument] = useState(false);
  const [composing, setComposing] = useState<{ editing: Announcement | null } | null>(null);
  const [confirmWithdraw, setConfirmWithdraw] = useState<Announcement | null>(null);

  const selectedId = requested ? Number(requested) : null;

  // „Anunț nou” on Acasă lands here with ?nou=1.
  useEffect(() => {
    if (nou === '1') {
      setComposing({ editing: null });
      router.replace(pathname as any);
    }
  }, [nou, router, pathname]);

  useEffect(() => {
    setHeaderActions(null);
    setMobileFab(null);
    return () => { setHeaderActions(null); setMobileFab(null); };
  }, [setHeaderActions, setMobileFab]);

  const load = useCallback(async () => {
    try {
      setError(null);
      const list = await announcementsApi.list(filter, 0, PAGE);
      setItems(list.items);
      setTotal(list.total);
      setCanWrite(list.canWrite);
    } catch (err) {
      setError(loadFailureMessage(err));
    }
  }, [filter]);

  useEffect(() => { setItems(null); void load(); }, [load]);

  const loadMore = async () => {
    if (!items) return;
    setLoadingMore(true);
    try {
      const list = await announcementsApi.list(filter, items.length, PAGE);
      setItems([...items, ...list.items.filter((next) => !items.some((item) => item.id === next.id))]);
      setTotal(list.total);
    } catch (err) {
      showToast({ variant: 'error', message: loadFailureMessage(err) });
    } finally {
      setLoadingMore(false);
    }
  };

  const patchItem = useCallback((id: number, changes: Partial<Announcement>) => {
    setItems((current) => current?.map((item) => (item.id === id ? { ...item, ...changes } : item)) ?? current);
    setSelected((current) => (current && current.id === id ? { ...current, ...changes } : current));
  }, []);

  // The announcement in ?a=: from the list, else fetched (an old push link).
  useEffect(() => {
    if (selectedId == null || !Number.isInteger(selectedId)) {
      setSelected(null);
      setMissing(false);
      return;
    }
    const known = items?.find((item) => item.id === selectedId);
    if (known) {
      setSelected(known);
      setMissing(false);
      return;
    }
    let cancelled = false;
    announcementsApi.get(selectedId)
      .then((item) => { if (!cancelled) { setSelected(item); setMissing(false); } })
      .catch((err) => { if (!cancelled) { setSelected(null); setMissing(isNotFound(err)); if (!isNotFound(err)) showToast({ variant: 'error', message: loadFailureMessage(err) }); } });
    return () => { cancelled = true; };
    // items: a list refresh may bring it in; showToast is stable enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, items]);

  // Opening it reads it (and its notice in the bell).
  useEffect(() => {
    if (!selected || selected.read || selected.scheduled || selected.canManage) return;
    patchItem(selected.id, { read: true });
    announcementsApi.markRead(selected.id).catch(() => { /* next open retries */ });
  }, [selected, patchItem]);

  // Desktop: the first one opens in the reading pane.
  useEffect(() => {
    if (isDesktop && selectedId == null && items && items.length) router.replace(`${pathname}?a=${items[0].id}` as any);
  }, [isDesktop, selectedId, items, router, pathname]);

  const open = (item: Announcement) => {
    if (isDesktop) router.replace(`${pathname}?a=${item.id}` as any);
    else router.push(`${pathname}?a=${item.id}` as any);
  };
  const back = () => router.replace(pathname as any);

  const acknowledge = async () => {
    if (!selected) return;
    setAcking(true);
    try {
      const result = await announcementsApi.acknowledge(selected.id);
      patchItem(selected.id, { read: true, ackedAt: result.ackedAt, readAt: result.readAt });
    } catch (err) {
      showToast({ variant: 'error', message: err instanceof Error ? err.message : tr('Nu am putut confirma. Reîncearcă.') });
    } finally {
      setAcking(false);
    }
  };

  const openDocument = async () => {
    if (!selected?.document) return;
    const tab = window.open('about:blank', '_blank');
    setBusyDocument(true);
    try {
      const url = await clubDocumentsApi.openUrl(selected.document.id);
      if (tab) tab.location.href = url;
      else window.location.assign(url);
    } catch (err) {
      tab?.close();
      showToast({ variant: 'error', message: err instanceof Error ? err.message : tr('Documentul nu mai este disponibil.') });
    } finally {
      setBusyDocument(false);
    }
  };

  const withdraw = async (item: Announcement) => {
    try {
      await announcementsApi.withdraw(item.id);
      setItems((current) => current?.filter((row) => row.id !== item.id) ?? current);
      setTotal((count) => Math.max(0, count - 1));
      back();
      showToast({ variant: 'success', message: item.scheduled ? tr('Anunțul programat a fost anulat.') : tr('Anunțul a fost retras.') });
    } catch (err) {
      showToast({ variant: 'error', message: err instanceof Error ? err.message : tr('Nu am putut retrage anunțul.') });
    }
  };

  const ackCount = useMemo(() => items?.filter((item) => item.requiresAck && !item.ackedAt && !item.canManage && !item.scheduled).length ?? 0, [items]);
  const filterOptions = [
    { key: 'all' as const, label: tr('Toate') },
    { key: 'ack' as const, label: tr('De confirmat'), count: filter === 'ack' ? total : ackCount || undefined },
    ...(canWrite ? [{ key: 'mine' as const, label: tr('Trimise de mine') }] : []),
  ];

  const showReaderOnly = !isDesktop && selectedId != null;

  const reader = selected ? (
    <Reader
      item={selected}
      isPhone={!isDesktop}
      busyDocument={busyDocument}
      onBack={isDesktop ? undefined : back}
      onAck={acknowledge}
      acking={acking}
      onOpenDocument={openDocument}
      onEdit={() => setComposing({ editing: selected })}
      onWithdraw={() => setConfirmWithdraw(selected)}
      showToast={(message, ok) => showToast({ variant: ok ? 'success' : 'error', message })}
    />
  ) : missing ? (
    <EmptyState
      icon="campaign"
      title={tr('Anunțul a fost retras')}
      message={tr('Nu mai este disponibil sau linkul nu mai e valid.')}
      actionLabel={tr('Înapoi')}
      onAction={back}
    />
  ) : selectedId != null ? (
    <View className="py-10 items-center"><ActivityIndicator color="var(--c-brand-fg)" /></View>
  ) : null;

  const list = error ? (
    <ErrorState title={tr('Nu am putut încărca anunțurile')} message={error} actionLabel={tr('Reîncearcă')} onAction={load} />
  ) : !items ? (
    <View className="gap-2" accessibilityRole="progressbar" accessibilityLabel={tr('Se încarcă anunțurile')}>
      {[0, 1, 2].map((key) => <Skeleton key={key} className="h-[72px] w-full rounded-[12px]" />)}
    </View>
  ) : items.length === 0 ? (
    <EmptyState
      compact
      icon="campaign"
      title={filter === 'ack' ? tr('Nimic de confirmat') : filter === 'mine' ? tr('Nu ai trimis anunțuri') : tr('Niciun anunț încă')}
      message={canWrite ? tr('Anunțurile tale ajung pe Acasă și ca notificare pe telefon.') : tr('Anunțurile clubului și ale antrenorului apar aici.')}
      actionLabel={canWrite && filter !== 'ack' ? tr('Scrie primul anunț') : undefined}
      onAction={canWrite ? () => setComposing({ editing: null }) : undefined}
    />
  ) : (
    <View className="gap-3">
      <DenseList label={tr('Anunțuri')}>
        {items.map((item) => <ListRow key={item.id} item={item} selected={isDesktop && item.id === selectedId} onPress={() => open(item)} />)}
      </DenseList>
      {items.length < total ? (
        <Button label={tr('Mai multe')} onPress={loadMore} loading={loadingMore} className="self-center" />
      ) : null}
    </View>
  );

  return (
    <View className="flex-1" style={{ backgroundColor: 'var(--c-bg)' }}>
      <ScrollView className="flex-1" contentContainerClassName="pb-32" showsVerticalScrollIndicator={false}>
        <PageContainer>
          {showReaderOnly ? (
            <View className="rounded-[16px] border p-4" style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)' } as any}>
              {reader}
            </View>
          ) : (
            <>
              <PageHero
                variant="plain"
                eyebrow={tr('Anunțuri')}
                title={tr('Anunțurile clubului')}
                subtitle={canWrite ? tr('Mesaje către echipe și familii, cu confirmare de citire.') : tr('Ce transmit clubul și antrenorii.')}
                actions={canWrite ? <Button variant="primary" icon="add" label={tr('Anunț nou')} onPress={() => setComposing({ editing: null })} /> : undefined}
              />
              <View className="mb-3">
                <FilterChips label={tr('Filtru anunțuri')} value={filter} onChange={setFilter} options={filterOptions} />
              </View>
              {isDesktop ? (
                <View className="flex-row gap-5 items-start">
                  <View className="w-[380px] shrink-0">{list}</View>
                  <View
                    className="flex-1 min-w-0 rounded-[16px] border p-6 sticky top-4"
                    style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' } as any}
                  >
                    {reader ?? <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Alege un anunț din listă.')}</Text>}
                  </View>
                </View>
              ) : list}
            </>
          )}
        </PageContainer>
      </ScrollView>

      <ComposeAnnouncement
        visible={composing != null}
        role={role}
        userId={session?.id ?? null}
        editing={composing?.editing ?? null}
        onClose={() => setComposing(null)}
        onSaved={(item, kind) => {
          setComposing(null);
          showToast({
            variant: 'success',
            message: kind === 'scheduled' ? tr('Anunțul a fost programat.') : kind === 'updated' ? tr('Anunțul a fost actualizat.') : tr('Anunțul a fost trimis.'),
          });
          void load();
          router.replace(`${pathname}?a=${item.id}` as any);
        }}
      />
      <ConfirmDialog
        visible={confirmWithdraw != null}
        destructive
        icon="delete-outline"
        title={confirmWithdraw?.scheduled ? tr('Anulezi anunțul programat?') : tr('Retragi anunțul?')}
        message={confirmWithdraw?.scheduled ? tr('Nu se mai trimite nimănui.') : tr('Dispare pentru toți, împreună cu notificările lui. Confirmările se pierd.')}
        confirmLabel={confirmWithdraw?.scheduled ? tr('Anulează anunțul') : tr('Retrage')}
        cancelLabel={tr('Renunță')}
        onConfirm={() => { if (confirmWithdraw) void withdraw(confirmWithdraw); setConfirmWithdraw(null); }}
        onCancel={() => setConfirmWithdraw(null)}
      />
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </View>
  );
}
