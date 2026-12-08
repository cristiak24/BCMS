import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { eventResponsesApi, type EventResponsesSummary, type StaffResponseRow } from '../../services/eventResponsesApi';
import { RESPONSE_META, eventTakesResponses, goingWord, groupStaffRows } from '../../utils/rsvp';
import { appLocale, tr } from '../../i18n';
import { formatDayLong, parseApiDate } from '../../utils/dates';
import { plural } from '../../utils/plural';
import Button from '../ui/Button';
import FilterChips from '../ui/FilterChips';
import ConfirmDialog from '../ui/ConfirmDialog';
import { Skeleton } from '../ui/Skeleton';
import { announce } from '../ui/LiveRegion';

function formatWhen(value: string | null, withDay = true) {
  if (!value) return '';
  const date = parseApiDate(value);
  const time = date.toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' });
  if (!withDay) return time;
  const day = formatDayLong(date);
  return tr('{0}, la {1}', { '0': day, '1': time });
}

/** The thin four-part bar: Vin, Nu vin, Poate, Fără răspuns (track). */
export function ResponseMeter({ summary }: { summary: EventResponsesSummary }) {
  const { going, notGoing, maybe, none } = summary.counts;
  const total = going + notGoing + maybe + none;
  if (!total) return null;
  return (
    <View className="flex-row h-1.5 rounded-full overflow-hidden gap-[2px]" style={{ backgroundColor: 'var(--c-surface-3)' }} accessibilityElementsHidden>
      {going ? <View style={{ flex: going, backgroundColor: RESPONSE_META.going.solid }} /> : null}
      {notGoing ? <View style={{ flex: notGoing, backgroundColor: RESPONSE_META.not_going.solid }} /> : null}
      {maybe ? <View style={{ flex: maybe, backgroundColor: RESPONSE_META.maybe.solid }} /> : null}
      {none ? <View style={{ flex: none }} /> : null}
    </View>
  );
}

export function ResponseCountsRow({ summary }: { summary: EventResponsesSummary }) {
  const cells = [
    { label: goingWord(), value: summary.counts.going, dot: { backgroundColor: RESPONSE_META.going.solid } },
    { label: tr('Nu vin'), value: summary.counts.notGoing, dot: { backgroundColor: RESPONSE_META.not_going.solid } },
    { label: tr('Poate'), value: summary.counts.maybe, dot: { backgroundColor: RESPONSE_META.maybe.solid } },
    { label: tr('Fără răspuns'), value: summary.counts.none, dot: { boxShadow: 'inset 0 0 0 1.5px var(--c-faint)' } },
  ];
  return (
    <View className="flex-row gap-2">
      {cells.map((cell) => (
        // Labels may wrap at 375 px („Fără răspuns”): the figures stay on one line.
        <View key={cell.label} className="flex-1 min-w-0 justify-between" accessible accessibilityLabel={`${cell.label}: ${cell.value}`}>
          <View className="flex-row items-center gap-1.5">
            <View className="w-2 h-2 rounded-full shrink-0" style={cell.dot as any} />
            <Text className="text-[11.5px] font-semibold" style={{ color: 'var(--c-muted)' }}>{cell.label}</Text>
          </View>
          <Text className="f-display t-num text-[22px] font-bold leading-none mt-1.5" style={{ color: 'var(--c-ink-strong)' }}>{cell.value}</Text>
        </View>
      ))}
    </View>
  );
}

/**
 * Loads GET /events/:id/responses for the team's coach or the admin. `null`
 * while loading; a refusal (another squad) or an error hides the block.
 */
export function useEventResponses(eventId: number | null | undefined, enabled = true) {
  const [summary, setSummary] = useState<EventResponsesSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    if (!eventId || !enabled) return;
    try {
      const data = await eventResponsesApi.forEvent(eventId);
      setSummary(data);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [eventId, enabled]);
  useEffect(() => {
    setSummary(null);
    setFailed(false);
    void load();
  }, [load]);
  return { summary, failed, reload: load };
}

/** „Amintește-le (N)” with its confirmation. */
export function RemindButton({ summary, onSent, size = 'md', className, noticeOwnRow = false }: {
  summary: EventResponsesSummary;
  onSent: () => void;
  size?: 'sm' | 'md';
  className?: string;
  /** The message after sending takes a row of its own (beside a title it was squeezed at 375 px). */
  noticeOwnRow?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; sent: boolean } | null>(null);
  const pending = summary.counts.none;
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!summary.canRemind || (pending === 0 && !notice)) return null;

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      const result = await eventResponsesApi.remind(summary.eventId);
      const sent = result.notifications > 0;
      // Nothing went out: say so without a success tick, and what helps instead
      // (audit 2026-11-29 P2-6).
      const message = sent
        ? tr('Amintire trimisă pentru {0}.', { '0': plural(result.players, tr('jucător'), tr('jucători')) })
        : tr('Nu s-a trimis: niciunul dintre ei nu are cont în aplicație. Trimite-le codul echipei din Acces & invitații.');
      setNotice({ text: message, sent });
      announce(message);
      setConfirming(false);
      onSent();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : tr('Nu s-a trimis. Reîncearcă.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      {notice ? (
        <View className={`flex-row items-start gap-1.5 min-h-8 ${noticeOwnRow ? 'basis-full w-full' : ''} ${className ?? ''}`}>
          <MaterialIcons name={notice.sent ? 'check' : 'info-outline'} size={14} color={notice.sent ? 'var(--c-success-fg)' : 'var(--c-muted)'} style={{ marginTop: 2 } as any} />
          <Text className="text-[12.5px] font-semibold flex-1 min-w-0" style={{ color: 'var(--c-ink-soft)' }}>{notice.text}</Text>
        </View>
      ) : (
        <Button
          size={size}
          icon="notifications-none"
          label={tr('Amintește-le ({0})', { '0': pending })}
          onPress={() => { setError(null); setConfirming(true); }}
          className={className}
        />
      )}
      <ConfirmDialog
        visible={confirming}
        title={tr('Trimiți o amintire?')}
        message={tr('{0} fără răspuns și părinții lor primesc o notificare în aplicație și pe telefon, dacă au activat notificările. Se poate trimite o dată la 12 ore.', { '0': plural(pending, tr('jucător'), tr('jucători')) })}
        confirmLabel={tr('Trimite amintirea')}
        icon="notifications-none"
        loading={sending}
        focusCancel
        footerNote={error ?? undefined}
        onConfirm={() => void send()}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}

function relationLabel(row: StaffResponseRow) {
  if (!row.respondedByName || row.respondedByRelation !== 'parent') return null;
  return tr('de {0} (părinte)', { '0': row.respondedByName });
}

const GROUP_TITLE: Record<'not_going' | 'maybe' | 'none' | 'going', string> = {
  not_going: tr('Nu vin'),
  maybe: tr('Poate'),
  none: tr('Fără răspuns'),
  going: goingWord(),
};

/** Rows a group shows before „Arată toți”; „Nu vin” always shows in full. */
const GROUP_PREVIEW = 3;

/**
 * The roster grouped by what needs attention (admin event page). „Nu vin” is
 * open; the other groups show three rows and „Arată toți cei N”. With no
 * answer at all there is no list, only the counts (audit 2026-11-29 P2-2).
 */
function ResponseList({ summary }: { summary: EventResponsesSummary }) {
  const [expanded, setExpanded] = useState<Partial<Record<string, boolean>>>({});
  const groups = groupStaffRows(summary.players);
  const answered = summary.counts.going + summary.counts.notGoing + summary.counts.maybe;
  if (!groups.length || answered === 0) return null;
  return (
    <View className="rounded-[12px] border overflow-hidden mt-3.5" style={{ borderColor: 'var(--c-border)' } as any}>
      {groups.map((group) => {
        const collapsible = group.key !== 'not_going' && group.rows.length > GROUP_PREVIEW;
        const open = !collapsible || expanded[group.key];
        const rows = open ? group.rows : group.rows.slice(0, GROUP_PREVIEW);
        return (
          <View key={group.key}>
            <Text
              accessibilityRole="header"
              className="t-label px-3 pt-2.5 pb-1.5 border-t first:border-t-0"
              style={{ color: 'var(--c-muted)', backgroundColor: 'var(--c-surface-2)', borderColor: 'var(--c-border-soft)' } as any}
            >
              {`${GROUP_TITLE[group.key]} · ${group.rows.length}`}
            </Text>
            {rows.map((row) => {
              const by = relationLabel(row);
              const name = `${row.firstName} ${row.lastName}`.trim();
              return (
                <View key={row.playerId} className="flex-row items-center gap-2.5 px-3 py-2.5 border-t min-h-[48px]" style={{ borderColor: 'var(--c-border-soft)' } as any}>
                  {/* The group header already says the answer: no chip on the row,
                      so the name gets the width (audit 2026-11-29 P2-8). */}
                  <View className="flex-1 min-w-0">
                    <View className="flex-row items-baseline gap-1.5 min-w-0">
                      <Text className="text-[13.5px] font-semibold flex-1 min-w-0" style={{ color: 'var(--c-ink)', overflowWrap: 'anywhere' } as any} numberOfLines={2} {...({ title: name } as any)}>
                        {name}
                      </Text>
                      {row.number != null ? <Text className="t-num text-[12.5px] font-semibold shrink-0" style={{ color: 'var(--c-faint)' }}>{`#${row.number}`}</Text> : null}
                    </View>
                    {row.reason || by || (row.status === 'not_going' && !row.reason) ? (
                      <Text className="text-[12.5px] font-medium mt-0.5" style={{ color: 'var(--c-muted)', overflowWrap: 'anywhere' } as any}>
                        {[row.reason ? `„${row.reason}”` : row.status === 'not_going' ? tr('fără motiv') : null, by].filter(Boolean).join(' · ')}
                      </Text>
                    ) : null}
                  </View>
                </View>
              );
            })}
            {collapsible ? (
              <Pressable
                onPress={() => setExpanded((value) => ({ ...value, [group.key]: !value[group.key] }))}
                accessibilityRole="button"
                accessibilityState={{ expanded: Boolean(open) }}
                className="ui-press hit-44 min-h-[44px] px-3 py-3 border-t text-left justify-center"
                style={{ borderColor: 'var(--c-border-soft)' } as any}
              >
                <Text className="text-[12.5px] font-semibold" style={{ color: 'var(--c-brand-fg)' }}>
                  {open ? tr('Arată mai puțini') : tr('Arată toți cei {0}', { '0': group.rows.length })}
                </Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/**
 * „Răspunsuri” for staff: the bar, four counts and the actions. `variant`
 * `sheet` (the coach's event sheet in Program) links to the list in Prezență;
 * `card` (the admin event page) shows the grouped list itself.
 */
export default function RsvpStaffSummary({ eventId, variant, onOpenList }: {
  eventId: number;
  variant: 'sheet' | 'card';
  onOpenList?: () => void;
}) {
  const { summary, failed, reload } = useEventResponses(eventId);
  if (failed) return null;
  if (!summary) {
    return <Skeleton className={variant === 'card' ? 'h-[150px] w-full rounded-[14px]' : 'h-[132px] w-full rounded-[14px]'} />;
  }
  if (!summary.enabled) return null;
  // A session that started without a single answer has nothing to say.
  const answered = summary.counts.going + summary.counts.notGoing + summary.counts.maybe;
  if (!summary.open && answered === 0) return null;

  const deadline = summary.open
    ? tr('Se închid {0}', { '0': formatWhen(summary.closesAt) })
    : tr('Închise la începutul evenimentului');
  const reminded = summary.lastReminderAt ? tr('ultima amintire: {0}', { '0': formatWhen(summary.lastReminderAt) }) : null;

  const body = (
    <>
      <ResponseMeter summary={summary} />
      <View className="mt-3"><ResponseCountsRow summary={summary} /></View>
    </>
  );

  if (variant === 'card') {
    return (
      <View
        className="rounded-[14px] border p-4"
        style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' } as any}
      >
        <View className="flex-row flex-wrap items-start justify-between gap-x-3 gap-y-1.5 mb-1">
          <Text accessibilityRole="header" className="f-display text-[15px] font-bold" style={{ color: 'var(--c-ink)' }}>Răspunsuri</Text>
          <RemindButton summary={summary} onSent={reload} size="sm" noticeOwnRow />
        </View>
        <Text className="t-meta mb-3" style={{ color: 'var(--c-muted)' }}>{[deadline, reminded].filter(Boolean).join(' · ')}</Text>
        {body}
        <ResponseList summary={summary} />
      </View>
    );
  }

  return (
    <View className="rounded-[14px] border p-3.5" style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface)' } as any}>
      <View className="flex-row items-baseline justify-between gap-3 mb-2.5 flex-wrap">
        <Text accessibilityRole="header" className="text-[15px] font-bold" style={{ color: 'var(--c-ink)' }}>{tr('Răspunsuri')}</Text>
        <Text className="text-[12px] font-medium" style={{ color: 'var(--c-muted)' }}>{deadline}</Text>
      </View>
      {body}
      <View className="flex-row gap-2 mt-3.5 flex-wrap">
        {onOpenList ? <Button icon="fact-check" label={tr('Vezi lista')} onPress={onOpenList} className="flex-1 min-w-[160px]" /> : null}
        <RemindButton summary={summary} onSent={reload} className="flex-1 min-w-[160px]" />
      </View>
      {reminded ? <Text className="text-[12px] font-medium mt-2" style={{ color: 'var(--c-faint)' }}>{reminded.charAt(0).toUpperCase() + reminded.slice(1)}</Text> : null}
    </View>
  );
}

/** Prezență: which answers the roster shows ('any' = everyone). */
export type ResponseFilter = 'any' | 'not_going' | 'maybe' | 'none' | 'going';

export function matchesResponseFilter(filter: ResponseFilter, status: StaffResponseRow['status'] | null | undefined) {
  if (filter === 'any') return true;
  if (filter === 'none') return !status;
  return status === filter;
}

/**
 * The answer counts as filters over the attendance list (audit 2026-11-29
 * P2-3): „Nu vin 11” shows the eleven, with their reasons, without scrolling
 * the whole squad. Attendance itself is still marked by hand.
 */
export function ResponseFilterChips({ summary, value, onChange }: {
  summary: EventResponsesSummary;
  value: ResponseFilter;
  onChange: (next: ResponseFilter) => void;
}) {
  const { going, notGoing, maybe, none } = summary.counts;
  return (
    <FilterChips
      label={tr('Filtru răspunsuri')}
      // Wrap rather than scroll: next to „Amintește-le” a scrolling row cut a chip in half.
      scrollOnMobile={false}
      value={value}
      onChange={onChange}
      options={[
        { key: 'any', label: tr('Toți'), count: going + notGoing + maybe + none },
        { key: 'not_going', label: tr('Nu vin'), dot: RESPONSE_META.not_going.solid, count: notGoing },
        { key: 'maybe', label: tr('Poate'), dot: RESPONSE_META.maybe.solid, count: maybe },
        { key: 'none', label: tr('Fără răspuns'), dot: 'var(--c-border-strong)', count: none },
        { key: 'going', label: goingWord(), dot: RESPONSE_META.going.solid, count: going },
      ]}
    />
  );
}

/** „11 nu vin · 10 fără răspuns · 19 vin” — what needs attention first. */
function shortCounts(summary: EventResponsesSummary) {
  const { going, notGoing, maybe, none } = summary.counts;
  return [
    notGoing ? tr('{0} nu vin', { '0': notGoing }) : null,
    maybe ? tr('{0} poate', { '0': maybe }) : null,
    none ? tr('{0} fără răspuns', { '0': none }) : null,
    going ? tr('{0} vin', { '0': going }) : null,
  ].filter(Boolean).join(' · ');
}

/**
 * The answers to the next session on the staff home pages (audit 2026-11-29
 * P2-4): a thin bar and one line. One request, for one event; hidden while it
 * loads, when answers are closed, or when the account may not read them.
 * With `onPress` it is a link (coach home → Prezență); without, plain content
 * inside a card that already links to the event (admin „Următorul eveniment”).
 */
export function NextSessionResponses({ event, title, onPress, className }: {
  event: { id: number; type: string; teamId: number | null; status?: string | null } | null | undefined;
  title?: string;
  onPress?: () => void;
  className?: string;
}) {
  const takes = eventTakesResponses(event);
  const { summary, failed } = useEventResponses(takes ? event!.id : null, takes);
  if (!takes || failed || !summary || !summary.enabled || !summary.open) return null;
  const line = shortCounts(summary) || tr('Niciun jucător în lot');
  const body = (
    <View className="flex-1 min-w-0 gap-1.5">
      <View className="flex-row items-baseline justify-between gap-2">
        <Text className="t-label" style={{ color: 'var(--c-muted)' }} numberOfLines={2}>{title ?? tr('Răspunsuri')}</Text>
      </View>
      <ResponseMeter summary={summary} />
      <Text className="text-[12.5px] font-semibold" style={{ color: summary.counts.notGoing ? 'var(--c-ink)' : 'var(--c-ink-soft)' }}>{line}</Text>
    </View>
  );
  if (!onPress) return <View className={`mt-2.5 ${className ?? ''}`}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={`${title ?? tr('Răspunsuri')}: ${line}`}
      className={`ui-press ui-lift rounded-[14px] border px-4 py-3 flex-row items-center gap-3 text-left ${className ?? ''}`}
      style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' } as any}
    >
      {body}
      <MaterialIcons name="chevron-right" size={18} color="var(--c-faint)" />
    </Pressable>
  );
}
