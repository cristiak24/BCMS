import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { useLocalSearchParams, useRouter } from '@/src/web/expoRouter';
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
import { isNotFound } from '../../services/apiClient';
import { logisticsApi, type Choice, type EventLogistics, type FamilyChild, type Ride, type RideInput } from '../../services/logisticsApi';
import { formatDateTime, formatDayLong, parseApiDate, upperFirst } from '../../utils/dates';
import { loadFailureMessage } from '../../utils/errorMessages';
import { plural } from '../../utils/plural';
import { normalizeRole } from '../../utils/authSession';
import { childStateLabel, departureLabel, freeSeats, freeSeatsLabel, staffBucket, taskFillLabel, telHref, type StaffFilter } from '../../utils/logistics';
import { RideDialog, TaskDialog } from './LogisticsDialogs';
import { tr } from '../../i18n';

/**
 * „Deplasare” (Val 6): how everyone gets to one event, and the help it needs.
 *
 *  - Families: where their child stands (a seat, on their own, nothing yet),
 *    the cars with free seats to book, „Ofer locuri” for a parent, and the
 *    tasks to sign up for. Other children in a car show as initials.
 *  - Staff: start transport for the event, who still has no way there (with a
 *    reminder), every car with names and phones, and „Cere ajutor”.
 *
 * Nothing changes once the event has started or if it was cancelled.
 * One screen in three shells: /transport/:id, /coach/transport/:id, /admin/transport/:id.
 */

const card = { backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' } as any;

function SectionTitle({ title, meta, action }: { title: string; meta?: string; action?: React.ReactNode }) {
  return (
    <View className="flex-row flex-wrap items-center justify-between gap-2">
      <View className="gap-0.5 flex-1 min-w-[150px]">
        <Text accessibilityRole="header" aria-level={2} className="text-[16px] font-bold" style={{ color: 'var(--c-ink)' }}>{title}</Text>
        {meta ? <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{meta}</Text> : null}
      </View>
      {action}
    </View>
  );
}

/** Seats as small squares: filled = taken. */
function SeatBoxes({ ride }: { ride: Ride }) {
  return (
    <View className="flex-row flex-wrap gap-1" accessibilityLabel={tr('{0} din {1} locuri ocupate', { '0': ride.taken, '1': ride.seats })}>
      {Array.from({ length: ride.seats }).map((_, index) => (
        <View
          key={index}
          className="w-3.5 h-3.5 rounded-[4px] border"
          style={index < ride.taken
            ? { backgroundColor: 'var(--c-brand-fg)', borderColor: 'var(--c-brand-fg)' }
            : { backgroundColor: 'transparent', borderColor: 'var(--c-border-strong)' } as any}
        />
      ))}
    </View>
  );
}

function PhoneLink({ phone, label }: { phone: string; label: string }) {
  return (
    <a href={telHref(phone)} aria-label={label} className="ui-press inline-flex items-center gap-1.5 min-h-[32px] text-[13px] font-semibold" style={{ color: 'var(--c-brand-fg)', textDecoration: 'none' }}>
      <MaterialIcons name="phone" size={15} color="var(--c-brand-fg)" />
      {phone}
    </a>
  );
}

function backPath(role: string, eventId: number) {
  if (role === 'admin' || role === 'superadmin') return `/admin/event/${eventId}`;
  return `/schedule?event=${eventId}`;
}

export default function TransportScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = Number(id);
  const router = useRouter();
  const { session } = useSession();
  const role = normalizeRole(session?.role);
  const { setHeaderActions, setMobileFab } = useHeader();
  const { toasts, showToast, dismissToast } = useToasts();

  const [data, setData] = useState<EventLogistics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<StaffFilter>('missing');
  const [rideDialog, setRideDialog] = useState<{ ride: Ride | null } | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [taskDialog, setTaskDialog] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Ride | null>(null);

  useEffect(() => {
    setHeaderActions(null);
    setMobileFab(null);
    return () => { setHeaderActions(null); setMobileFab(null); };
  }, [setHeaderActions, setMobileFab]);

  const load = useCallback(async () => {
    if (!Number.isInteger(eventId) || eventId <= 0) { setMissing(true); return; }
    try {
      setError(null);
      setData(await logisticsApi.get(eventId));
    } catch (err) {
      if (isNotFound(err)) setMissing(true);
      else setError(loadFailureMessage(err));
    }
  }, [eventId]);

  useEffect(() => { void load(); }, [load]);

  /** Runs one write, then reloads; errors become a toast. */
  const run = useCallback(async (key: string, action: () => Promise<unknown>, success?: string) => {
    setBusy(key);
    try {
      await action();
      if (success) showToast({ variant: 'success', message: success });
      await load();
      return true;
    } catch (err) {
      showToast({ variant: 'error', message: err instanceof Error ? err.message : tr('Nu am putut salva. Reîncearcă.') });
      await load();
      return false;
    } finally {
      setBusy(null);
    }
  }, [load, showToast]);

  const choose = (child: { playerId: number }, choice: Choice, success: string) =>
    run(`choice-${child.playerId}`, () => logisticsApi.choose(eventId, child.playerId, choice), success);

  const saveRide = async (input: RideInput) => {
    if (!rideDialog) return;
    setBusy('ride');
    setDialogError(null);
    try {
      if (rideDialog.ride) await logisticsApi.updateRide(rideDialog.ride.id, input);
      else await logisticsApi.addRide(eventId, input);
      setRideDialog(null);
      showToast({ variant: 'success', message: rideDialog.ride ? tr('Am salvat mașina.') : tr('Mașina apare acum la familiile din echipă.') });
      await load();
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : tr('Nu am putut salva mașina.'));
    } finally {
      setBusy(null);
    }
  };

  const saveTask = async (input: { title: string; slots: number }) => {
    setBusy('task');
    setDialogError(null);
    try {
      await logisticsApi.addTask(eventId, input);
      setTaskDialog(false);
      await load();
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : tr('Nu am putut adăuga sarcina.'));
    } finally {
      setBusy(null);
    }
  };

  const staffRows = useMemo(() => (data?.staff?.players ?? []).filter((row) => staffBucket(row) === filter), [data, filter]);

  if (missing) {
    return (
      <View className="flex-1" style={{ backgroundColor: 'var(--c-bg)' }}>
        <PageContainer>
          <ErrorState
            pageTitle
            title={tr('Evenimentul nu mai există')}
            message={tr('A fost șters sau nu mai ai acces la el.')}
            actionLabel={tr('Înapoi')}
            onAction={() => router.back(role === 'admin' || role === 'superadmin' ? '/admin/schedule' : '/schedule')}
          />
        </PageContainer>
      </View>
    );
  }

  const event = data?.event;
  const start = event?.startTime ? parseApiDate(event.startTime) : null;
  const when = start ? `${upperFirst(formatDayLong(event!.startTime))}, ${start.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' })}` : '';
  const subtitle = event ? [when, event.location, event.teamName].filter(Boolean).join(' · ') : tr('Se încarcă…');
  const family = data?.family ?? null;
  const staff = data?.staff ?? null;
  const open = Boolean(data?.open);
  const transportShown = Boolean(data && (data.transportOpen || staff));
  const totalFree = data ? data.rides.reduce((sum, ride) => sum + freeSeats(ride), 0) : 0;
  const ownChildren = family?.children ?? [];

  let body;
  if (error) {
    body = <ErrorState title={tr('Nu am putut încărca deplasarea')} message={error} actionLabel={tr('Reîncearcă')} onAction={load} />;
  } else if (!data) {
    body = (
      <View className="gap-3" accessibilityRole="progressbar" accessibilityLabel={tr('Se încarcă deplasarea')}>
        <Skeleton className="h-[120px] w-full rounded-[16px]" />
        <Skeleton className="h-[220px] w-full rounded-[16px]" />
      </View>
    );
  } else if (family && !data.transportOpen && !data.tasks.length) {
    body = (
      <EmptyState
        icon="directions-car"
        title={tr('Nimic de organizat încă')}
        message={tr('Când antrenorul pornește transportul sau cere ajutor pentru acest eveniment, le găsești aici.')}
      />
    );
  } else {
    // ── Transport ──────────────────────────────────────────────────────
    const transport = transportShown ? (
      <View className="rounded-[16px] border p-4 lg:p-5 gap-3.5" style={card}>
        <SectionTitle
          title={tr('Transport')}
          meta={data.transportOpen && data.rides.length ? `${plural(data.rides.length, 'mașină', 'mașini')} · ${totalFree === 1 ? tr('1 loc liber') : tr('{0} libere', { '0': plural(totalFree, 'loc', 'locuri') })}` : undefined}
          action={data.transportOpen && open && ((family?.canOffer) || (staff?.canManage))
            ? <Button size="sm" icon="add" label={tr('Ofer locuri')} onPress={() => { setDialogError(null); setRideDialog({ ride: null }); }} />
            : undefined}
        />

        {staff && !data.transportOpen ? (
          <View className="rounded-[12px] px-4 py-3.5 gap-2.5" style={{ backgroundColor: 'var(--c-surface-2)' }}>
            <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-ink)' }}>{tr('Transportul nu e pornit pentru acest eveniment')}</Text>
            <Text className="text-[13px] leading-[19px]" style={{ color: 'var(--c-muted)' }}>
              {tr('Pornește-l pentru o deplasare: familiile primesc o notificare, pot oferi locuri în mașină și pot rezerva un loc pentru copilul lor.')}
            </Text>
            {staff.canManage && open ? (
              <Button
                className="self-start"
                icon="directions-car"
                label={tr('Pornește transportul')}
                loading={busy === 'toggle'}
                onPress={() => void run('toggle', () => logisticsApi.setTransport(eventId, true), tr('Transportul e pornit. Familiile au primit o notificare.'))}
              />
            ) : null}
          </View>
        ) : null}

        {family && data.transportOpen ? ownChildren.map((child) => (
          <ChildCard
            key={child.playerId}
            child={child}
            rides={data.rides}
            eventStart={event?.startTime ?? null}
            open={open}
            busy={busy === `choice-${child.playerId}`}
            onOwn={() => void choose(child, { mode: 'own' }, tr('Am notat: {0} merge pe cont propriu.', { '0': child.firstName }))}
            onClear={() => void choose(child, { mode: 'none' }, tr('Am anulat alegerea.'))}
          />
        )) : null}

        {data.transportOpen ? (
          data.rides.length ? (
            <DenseList label={tr('Mașini')}>
              {data.rides.map((ride) => (
                <RideRow
                  key={ride.id}
                  ride={ride}
                  eventStart={event?.startTime ?? null}
                  open={open}
                  childrenToSeat={ownChildren.filter((child) => child.rideId !== ride.id)}
                  busyKey={busy}
                  onBook={(child) => void choose(child, { mode: 'ride', rideId: ride.id }, tr('Am rezervat un loc pentru {0}.', { '0': child.firstName }))}
                  onEdit={() => { setDialogError(null); setRideDialog({ ride }); }}
                  onDelete={() => setConfirmDelete(ride)}
                  onRemove={(playerId) => void run(`remove-${playerId}`, () => logisticsApi.removePassenger(ride.id, playerId), tr('Am scos copilul din mașină. Familia a primit o notificare.'))}
                />
              ))}
            </DenseList>
          ) : (
            <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>
              {family?.canOffer ? tr('Nicio mașină încă. Dacă ai locuri libere, oferă-le.') : tr('Nicio mașină încă.')}
            </Text>
          )
        ) : null}

        {data.transportOpen ? (
          <View className="flex-row items-start gap-2">
            <MaterialIcons name="info-outline" size={15} color="var(--c-faint)" style={{ marginTop: 2 }} />
            <Text className="flex-1 text-[12.5px] leading-[18px]" style={{ color: 'var(--c-muted)' }}>{tr(data.terms)}</Text>
          </View>
        ) : null}
      </View>
    ) : null;

    // ── Staff overview ────────────────────────────────────────────────
    const overview = staff && data.transportOpen ? (
      <View className="rounded-[16px] border p-4 lg:p-5 gap-3" style={card}>
        <SectionTitle
          title={tr('Cine are transport')}
          action={staff.canManage && open ? (
            <Button
              size="sm"
              variant="secondary"
              icon="notifications-active"
              label={staff.counts.missing ? tr('Amintește celor {0}', { '0': staff.counts.missing }) : tr('Amintește')}
              disabled={!staff.counts.missing}
              loading={busy === 'remind'}
              onPress={() => void run('remind', () => logisticsApi.remind(eventId), tr('Familiile fără transport au primit o amintire.'))}
            />
          ) : undefined}
        />
        {staff.lastRemindedAt ? (
          <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Ultima amintire: {0}', { '0': formatDateTime(staff.lastRemindedAt) })}</Text>
        ) : null}
        <FilterChips
          label={tr('Arată')}
          value={filter}
          onChange={setFilter}
          scrollOnMobile={false}
          options={[
            { key: 'missing', label: tr('Fără transport'), count: staff.counts.missing },
            { key: 'ride', label: tr('În mașini'), count: staff.counts.inRide },
            { key: 'own', label: tr('Pe cont propriu'), count: staff.counts.own },
            { key: 'unanswered', label: tr('Fără răspuns'), count: staff.counts.unanswered },
            { key: 'not_going', label: tr('Nu vin'), count: staff.counts.notGoing },
          ]}
        />
        {staffRows.length ? (
          <DenseList label={tr('Jucători')}>
            {staffRows.map((row) => {
              const ride = row.rideId != null ? data.rides.find((item) => item.id === row.rideId) : null;
              return (
                <DenseRow key={row.playerId}>
                  <View className="flex-1 min-w-0">
                    <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-ink)' }}>
                      {row.name}{row.number != null ? <Text style={{ color: 'var(--c-muted)', fontWeight: 500 }}>{` · #${row.number}`}</Text> : null}
                    </Text>
                    <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>
                      {ride ? ride.label
                        : row.mode === 'own' ? tr('pe cont propriu')
                          : row.response === 'going' ? tr('vine · fără loc')
                            : row.response === 'maybe' ? tr('poate · fără loc')
                              : row.response === 'not_going' ? tr('nu vine')
                                : tr('nu a răspuns')}
                    </Text>
                  </View>
                </DenseRow>
              );
            })}
          </DenseList>
        ) : (
          <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>
            {filter === 'missing' ? tr('Toți cei care vin au transport.') : tr('Nimeni aici.')}
          </Text>
        )}
        {staff.canManage && open ? (
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            label={tr('Oprește transportul')}
            loading={busy === 'toggle'}
            onPress={() => void run('toggle', () => logisticsApi.setTransport(eventId, false), tr('Transportul e oprit. Mașinile rămân salvate.'))}
          />
        ) : null}
      </View>
    ) : null;

    // ── Help at the match ─────────────────────────────────────────────
    const tasks = data.tasks.length || (staff?.canManage && open) ? (
      <View className="rounded-[16px] border p-4 lg:p-5 gap-3" style={card}>
        <SectionTitle
          title={tr('Ajutor la eveniment')}
          action={staff?.canManage && open ? (
            <Button size="sm" variant="secondary" icon="add" label={tr('Cere ajutor')} onPress={() => { setDialogError(null); setTaskDialog(true); }} />
          ) : undefined}
        />
        {data.tasks.length ? (
          <DenseList label={tr('Sarcini')}>
            {data.tasks.map((task) => {
              const full = task.filled >= task.slots;
              return (
                <DenseRow key={task.id}>
                  <View className="flex-1 min-w-0">
                    <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-ink)' }}>{task.title}</Text>
                    <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>
                      {[taskFillLabel(task), task.volunteers.map((person) => (person.mine ? tr('tu') : person.name)).join(', ')].filter(Boolean).join(' · ')}
                    </Text>
                    {staff ? task.volunteers.filter((person) => person.phone).map((person) => (
                      <PhoneLink key={`${task.id}-${person.name}`} phone={person.phone!} label={tr('Sună: {0}', { '0': person.name })} />
                    )) : null}
                  </View>
                  {family?.canVolunteer && open ? (
                    task.mine ? (
                      <Button size="sm" variant="secondary" label={tr('Renunț')} loading={busy === `task-${task.id}`} onPress={() => void run(`task-${task.id}`, () => logisticsApi.signup(task.id, false))} accessibilityLabel={tr('Renunț la: {0}', { '0': task.title })} />
                    ) : (
                      <Button size="sm" label={full ? tr('Complet') : tr('Mă înscriu')} disabled={full} loading={busy === `task-${task.id}`} onPress={() => void run(`task-${task.id}`, () => logisticsApi.signup(task.id, true), tr('Mulțumim! Te-ai înscris la „{0}”.', { '0': task.title }))} accessibilityLabel={tr('Mă înscriu la: {0}', { '0': task.title })} />
                    )
                  ) : null}
                  {staff?.canManage && open ? (
                    <Pressable
                      onPress={() => void run(`task-del-${task.id}`, () => logisticsApi.deleteTask(task.id))}
                      accessibilityRole="button"
                      accessibilityLabel={tr('Șterge sarcina: {0}', { '0': task.title })}
                      className="ui-press w-11 h-11 rounded-[10px] items-center justify-center"
                    >
                      <MaterialIcons name="close" size={18} color="var(--c-muted)" />
                    </Pressable>
                  ) : null}
                </DenseRow>
              );
            })}
          </DenseList>
        ) : (
          <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('La meciurile de acasă: masa oficială, apă, poze. Părinții se înscriu din aplicație.')}</Text>
        )}
      </View>
    ) : null;

    body = (
      <View className="gap-4">
        {!open ? (
          <View className="flex-row items-center gap-2 rounded-[12px] px-4 py-3" style={{ backgroundColor: 'var(--c-surface-2)' }}>
            <MaterialIcons name="lock" size={16} color="var(--c-muted)" />
            <Text className="flex-1 text-[13px]" style={{ color: 'var(--c-muted)' }}>{tr('Evenimentul a început sau a fost anulat: lista nu se mai schimbă.')}</Text>
          </View>
        ) : null}
        <View className="gap-4 lg:flex-row lg:items-start">
          <View className="flex-1 min-w-0 gap-4">{transport}{!staff ? tasks : null}</View>
          {staff ? <View className="lg:w-[380px] shrink-0 gap-4">{overview}{tasks}</View> : null}
        </View>
      </View>
    );
  }

  return (
    <View className="flex-1" style={{ backgroundColor: 'var(--c-bg)' }}>
      <ScrollView className="flex-1" contentContainerClassName="pb-32" showsVerticalScrollIndicator={false}>
        <PageContainer>
          <PageHero
            variant="plain"
            eyebrow={tr('Deplasare')}
            title={event?.title ?? tr('Deplasare')}
            subtitle={subtitle}
            leading={(
              <Pressable
                onPress={() => router.back(backPath(role, eventId))}
                accessibilityRole="button"
                accessibilityLabel={tr('Înapoi la eveniment')}
                className="ui-press w-11 h-11 rounded-full items-center justify-center border"
                style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface)' } as any}
              >
                <MaterialIcons name="arrow-back" size={18} color="var(--c-ink-soft)" />
              </Pressable>
            )}
          />
          {body}
        </PageContainer>
      </ScrollView>

      <RideDialog
        visible={rideDialog !== null}
        ride={rideDialog?.ride ?? null}
        eventStart={event?.startTime ?? null}
        ownChildren={rideDialog?.ride || !family ? [] : ownChildren}
        terms={data?.terms ?? ''}
        saving={busy === 'ride'}
        error={dialogError}
        onSave={(input) => void saveRide(input)}
        onCancel={() => setRideDialog(null)}
      />
      <TaskDialog
        visible={taskDialog}
        saving={busy === 'task'}
        error={dialogError}
        onSave={(input) => void saveTask(input)}
        onCancel={() => setTaskDialog(false)}
      />
      <ConfirmDialog
        visible={confirmDelete !== null}
        destructive
        title={tr('Anulezi mașina?')}
        message={confirmDelete?.taken
          ? tr('Familiile celor {0} din ea primesc o notificare și trebuie să aleagă altă mașină.', { '0': plural(confirmDelete.taken, 'copil', 'copii') })
          : tr('Nimeni nu a rezervat încă un loc în ea.')}
        confirmLabel={tr('Anulează mașina')}
        cancelLabel={tr('Păstrează')}
        focusCancel
        loading={busy === 'delete'}
        onConfirm={() => {
          const ride = confirmDelete;
          if (!ride) return;
          void run('delete', () => logisticsApi.deleteRide(ride.id), tr('Mașina a fost anulată.')).then(() => setConfirmDelete(null));
        }}
        onCancel={() => setConfirmDelete(null)}
      />
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </View>
  );
}

/** A family's child: where they stand, and the two quick answers. */
function ChildCard({ child, rides, eventStart, open, busy, onOwn, onClear }: {
  child: FamilyChild;
  rides: Ride[];
  eventStart: string | null;
  open: boolean;
  busy: boolean;
  onOwn: () => void;
  onClear: () => void;
}) {
  const ride = child.rideId != null ? rides.find((item) => item.id === child.rideId) : null;
  const tone = child.mode === 'none'
    ? { fg: 'var(--c-warning-fg)', bg: 'var(--c-warning-bg)', icon: 'schedule' }
    : { fg: 'var(--c-success-fg)', bg: 'var(--c-success-bg)', icon: 'check-circle' };
  return (
    <View className="rounded-[12px] border px-4 py-3 gap-2.5" style={{ borderColor: 'var(--c-border)' } as any} accessibilityLabel={childStateLabel(child, rides)}>
      <View className="flex-row items-start gap-2.5">
        <View className="w-7 h-7 rounded-full items-center justify-center mt-0.5" style={{ backgroundColor: tone.bg }}>
          <MaterialIcons name={tone.icon} size={15} color={tone.fg} />
        </View>
        <View className="flex-1 min-w-0 gap-0.5">
          <Text className="text-[14.5px] font-semibold" style={{ color: 'var(--c-ink)' }}>{tr(childStateLabel(child, rides))}</Text>
          {ride ? (
            <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>
              {[tr('Pleacă din {0}', { '0': ride.departurePlace }), departureLabel(ride.departureAt, eventStart)].filter(Boolean).join(', ')}
            </Text>
          ) : child.mode === 'none' ? (
            <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Rezervă un loc într-o mașină de mai jos sau alege „Pe cont propriu”.')}</Text>
          ) : null}
          {ride?.driverPhone ? <PhoneLink phone={ride.driverPhone} label={tr('Sună șoferul: {0}', { '0': ride.driverName })} /> : null}
        </View>
      </View>
      {open ? (
        <View className="flex-row flex-wrap gap-2">
          {child.mode !== 'own' ? (
            <Button size="sm" variant="secondary" label={tr('Pe cont propriu')} loading={busy} onPress={onOwn} accessibilityLabel={tr('{0} merge pe cont propriu', { '0': child.firstName })} />
          ) : null}
          {child.mode !== 'none' ? (
            <Button size="sm" variant="ghost" label={child.mode === 'ride' ? tr('Renunță la loc') : tr('Anulează')} loading={busy} onPress={onClear} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function RideRow({ ride, eventStart, open, childrenToSeat, busyKey, onBook, onEdit, onDelete, onRemove }: {
  ride: Ride;
  eventStart: string | null;
  open: boolean;
  childrenToSeat: FamilyChild[];
  busyKey: string | null;
  onBook: (child: FamilyChild) => void;
  onEdit: () => void;
  onDelete: () => void;
  onRemove: (playerId: number) => void;
}) {
  const free = freeSeats(ride);
  const when = departureLabel(ride.departureAt, eventStart);
  return (
    <DenseRow stacked>
      <View className="flex-row flex-wrap items-start justify-between gap-2">
        <View className="flex-1 min-w-[180px] gap-0.5">
          <Text className="text-[14.5px] font-semibold" style={{ color: 'var(--c-ink)' }}>
            {ride.label}{ride.mine ? <Text style={{ color: 'var(--c-muted)', fontWeight: 500 }}>{` · ${tr('mașina ta')}`}</Text> : null}
          </Text>
          <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>
            {[tr('Pleacă din {0}', { '0': ride.departurePlace }), when].filter(Boolean).join(', ')}
          </Text>
          {ride.note ? <Text className="t-meta" style={{ color: 'var(--c-ink-soft)' }}>{ride.note}</Text> : null}
        </View>
        <View className="items-end gap-1">
          <SeatBoxes ride={ride} />
          <Text className="text-[12px] font-semibold" style={{ color: free ? 'var(--c-ink-soft)' : 'var(--c-muted)' }}>{tr(freeSeatsLabel(ride))}</Text>
        </View>
      </View>

      {ride.passengers.length ? (
        <View className="flex-row flex-wrap gap-1.5">
          {ride.passengers.map((passenger) => (
            <View key={passenger.playerId} className="flex-row items-center rounded-full pl-2.5 pr-1 min-h-[28px]" style={{ backgroundColor: passenger.mine ? 'var(--c-surface-tint)' : 'var(--c-surface-2)' }}>
              <Text className="text-[12.5px] font-semibold pr-1.5" style={{ color: passenger.mine ? 'var(--c-brand-fg)' : 'var(--c-ink-soft)' }}>{passenger.name}</Text>
              {ride.canEdit && open ? (
                <Pressable
                  onPress={() => onRemove(passenger.playerId)}
                  disabled={busyKey === `remove-${passenger.playerId}`}
                  accessibilityRole="button"
                  accessibilityLabel={tr('Scoate din mașină: {0}', { '0': passenger.name })}
                  className="ui-press w-7 h-7 rounded-full items-center justify-center"
                >
                  <MaterialIcons name="close" size={14} color="var(--c-muted)" />
                </Pressable>
              ) : <View className="w-1.5" />}
            </View>
          ))}
        </View>
      ) : null}

      {/* Phones: staff and the driver reach the families in the car; staff also reach the driver. */}
      {(!ride.mine && ride.canEdit && ride.driverPhone) || ride.passengers.some((passenger) => passenger.bookedByPhone) ? (
        <View className="flex-row flex-wrap gap-x-4 gap-y-0.5">
          {!ride.mine && ride.canEdit && ride.driverPhone ? (
            <PhoneLink phone={ride.driverPhone} label={tr('Sună șoferul: {0}', { '0': ride.driverName })} />
          ) : null}
          {ride.passengers.filter((passenger) => passenger.bookedByPhone).map((passenger) => (
            <PhoneLink key={passenger.playerId} phone={passenger.bookedByPhone!} label={tr('Sună familia: {0}', { '0': passenger.name })} />
          ))}
        </View>
      ) : null}

      {open && (childrenToSeat.length || ride.canEdit) ? (
        <View className="flex-row flex-wrap gap-2">
          {childrenToSeat.map((child) => (
            <Button
              key={child.playerId}
              size="sm"
              label={tr('Rezervă pentru {0}', { '0': child.firstName })}
              disabled={!free}
              loading={busyKey === `choice-${child.playerId}`}
              onPress={() => onBook(child)}
            />
          ))}
          {ride.canEdit ? <Button size="sm" variant="secondary" icon="edit" label={tr('Editează')} onPress={onEdit} accessibilityLabel={tr('Editează mașina: {0}', { '0': ride.label })} /> : null}
          {ride.canEdit ? <Button size="sm" variant="ghost" label={tr('Anulează mașina')} onPress={onDelete} accessibilityLabel={tr('Anulează mașina: {0}', { '0': ride.label })} /> : null}
        </View>
      ) : null}
    </DenseRow>
  );
}
