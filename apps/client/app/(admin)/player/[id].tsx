import { calendarDayToIso, parseApiDate, toCalendarDay } from '@/utils/dates';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { useLocalSearchParams, useRouter } from '@/src/web/expoRouter';
import { teamsApi, type Player } from '../../../services/teamsApi';
import { ApiError, isNotFound } from '../../../services/apiClient';
import PageContainer from '../../../components/ui/PageContainer';
import PageHero, { GlassStat, StatStrip } from '../../../components/admin/PageHero';
import Button from '../../../components/ui/Button';
import UnsavedBar from '../../../components/ui/UnsavedBar';
import ConfirmDialog from '../../../components/ui/ConfirmDialog';
import { useLeaveGuard } from '../../../hooks/useLeaveGuard';
import SelectField from '../../../components/ui/SelectField';
import { FormField } from '../../../components/ui/FormField';
import { Skeleton } from '../../../components/ui/Skeleton';
import { ErrorState } from '../../../components/ui/ScreenState';
import { ToastHost, useToasts } from '../../../components/ui/Toast';
import GuardiansPanel from '../../../components/family/GuardiansPanel';
import SeasonStatsCard from '../../../components/stats/SeasonStatsCard';
import { AuditEntries } from '../../../components/audit/AuditLogList';
import type { AuditLogEntry } from '../../../services/clubAdminApi';
import { MEDICAL_META, formatDate, medicalStatus } from '../../../components/myclub/teamDisplay';
import { PLAYER_STATUS_OPTIONS } from '../../../utils/playerStatus';

/**
 * Admin view of one player: identity form, medical visa, payments and family
 * links. Every figure on the page comes from the player record — the old
 * screen padded it with "Specialty camps 0%", a mock match calendar and a
 * "Remove player" button that did nothing.
 */

const PAID = ['paid', 'processed', 'succeeded', 'success'];

function Card({ title, icon, right, children }: { title: string; icon: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <View className="ui-rise rounded-[16px] border p-4 md:p-5" style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-xs)' } as any}>
      <View className="flex-row items-center gap-2.5 mb-4">
        <MaterialIcons name={icon} size={18} color="var(--c-muted)" />
        <Text accessibilityRole="header" className="f-display flex-1 text-[15px] font-bold" style={{ color: 'var(--c-ink-strong)' }}>{title}</Text>
        {right}
      </View>
      {children}
    </View>
  );
}

export default function PlayerProfile() {
  const { id, returnTo } = useLocalSearchParams();
  const router = useRouter();
  const { toasts, showToast, dismissToast } = useToasts();
  const [player, setPlayer] = useState<Player | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Gone (404): the page offers „Înapoi la Lot”, retrying can't help.
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  // The last save didn't reach the server: the draft stays, the bar says so.
  const [saveFailed, setSaveFailed] = useState(false);

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [number, setNumber] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [status, setStatus] = useState('active');
  const [medicalExpiry, setMedicalExpiry] = useState('');

  const hydrate = (data: Player) => {
    setFirstName(data.firstName || '');
    setLastName(data.lastName || '');
    setEmail(data.email || '');
    setNumber(data.number?.toString() || '');
    setBirthYear(data.birthYear?.toString() || '');
    setStatus(data.status || 'active');
    // Romanian calendar day: the UTC day showed a midnight visa as the day before (WP3.3).
    setMedicalExpiry(toCalendarDay(data.medicalCheckExpiry));
  };

  const [history, setHistory] = useState<AuditLogEntry[] | null>(null);

  const fetchPlayer = useCallback(async () => {
    if (!id) return;
    try {
      setLoadError(null);
      setMissing(false);
      const data = await teamsApi.getPlayerById(parseInt(id as string, 10));
      setPlayer(data);
      hydrate(data);
    } catch (err) {
      setMissing(isNotFound(err));
      setLoadError(err instanceof Error ? err.message : 'Nu am putut încărca jucătorul.');
    }
    // History is secondary: an older server (404) or an error just hides it.
    teamsApi.getPlayerHistory(parseInt(id as string, 10))
      .then((result) => setHistory(result.logs))
      .catch(() => setHistory([]));
  }, [id]);

  useEffect(() => {
    fetchPlayer();
  }, [fetchPlayer]);

  const handleGoBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back('/admin/roster');
      return;
    }
    if (typeof returnTo === 'string' && returnTo.startsWith('/')) {
      router.replace(returnTo as any);
      return;
    }
    router.replace('/admin/roster' as any);
  }, [returnTo, router]);

  const dirty = useMemo(() => {
    if (!player) return false;
    const original = {
      firstName: player.firstName || '',
      lastName: player.lastName || '',
      email: player.email || '',
      number: player.number?.toString() || '',
      birthYear: player.birthYear?.toString() || '',
      status: player.status || 'active',
      medicalExpiry: toCalendarDay(player.medicalCheckExpiry),
    };
    return JSON.stringify(original) !== JSON.stringify({ firstName, lastName, email, number, birthYear, status, medicalExpiry });
  }, [player, firstName, lastName, email, number, birthYear, status, medicalExpiry]);

  // Save lived only in the hero: on a phone the clearance date is ~1.500px
  // below it, and „Înapoi” dropped the edit without a word. The guard now
  // covers every way out (Înapoi, the sidebar, the bottom bar, a link), not
  // only closing the tab.
  const leaveGuard = useLeaveGuard(dirty);
  const requestBack = () => handleGoBack();

  const numberError = number && !/^\d{1,2}$/.test(number) ? 'Un număr între 0 și 99.' : null;
  const yearError = birthYear && !/^(19|20)\d{2}$/.test(birthYear) ? 'An de forma 2010.' : null;

  /** True when the profile was saved (the leave dialog then carries on). */
  const handleSave = async (): Promise<boolean> => {
    if (!player || numberError || yearError) return false;
    setSaving(true);
    try {
      const payload: Partial<Player> = {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim() || null,
        number: number ? parseInt(number, 10) : null,
        birthYear: birthYear ? parseInt(birthYear, 10) : null,
        status,
        medicalCheckExpiry: medicalExpiry ? calendarDayToIso(medicalExpiry) : null,
      };
      await teamsApi.updatePlayer(player.id, payload);
      const next = { ...player, ...payload } as Player;
      setPlayer(next);
      hydrate(next);
      setSaveFailed(false);
      showToast({ variant: 'success', message: 'Profilul a fost salvat.' });
      return true;
    } catch (err) {
      // Nothing was saved, but the edits stay (a visa date typed in a gym with
      // no signal used to vanish): the bar says so and „Reîncearcă” sends them again.
      // The bar carries the message (a toast over it hid „Reîncearcă” on a phone);
      // a conflict still explains itself.
      setSaveFailed(true);
      if (err instanceof ApiError && err.status === 409) showToast({ variant: 'error', message: err.message });
      return false;
    } finally {
      setSaving(false);
    }
  };

  if (loadError) {
    return (
      <View className="flex-1 items-center justify-center p-6" style={{ backgroundColor: 'var(--c-bg)' }}>
        {missing ? (
          <ErrorState title="Jucătorul nu mai există" message="A fost șters din club sau linkul nu mai e valid." actionLabel="Înapoi la Lot" onAction={() => router.replace('/admin/roster' as any)} />
        ) : (
          <ErrorState title="Nu am putut încărca jucătorul" message={loadError} actionLabel="Reîncearcă" onAction={fetchPlayer} />
        )}
      </View>
    );
  }

  if (!player) {
    return (
      <View className="flex-1" style={{ backgroundColor: 'var(--c-bg)' }}>
        <PageContainer>
          <View className="gap-4" accessibilityRole="progressbar" accessibilityLabel="Se încarcă profilul">
            <Skeleton className="h-9 w-28 rounded-[10px]" />
            <Skeleton className="h-[120px] w-full rounded-[16px]" />
            <Skeleton className="h-[320px] w-full rounded-[16px]" />
          </View>
        </PageContainer>
      </View>
    );
  }

  const initials = `${firstName?.[0] || ''}${lastName?.[0] || ''}`.toUpperCase() || '?';
  const teams = player.teamNames?.length ? player.teamNames : player.teamName ? [player.teamName] : [];
  const isActive = status.toLowerCase() === 'active';
  const med = medicalStatus(medicalExpiry || null);
  const medMeta = MEDICAL_META[med];

  const currency = (player.paymentCurrency || 'ron').toUpperCase();
  const transactions = player.paymentTransactions ?? [];
  const amountDue = player.outstandingAmount ?? player.amountDue ?? 0;
  // Restanță only for what is past due; the rest of the balance is „de plată”.
  const overdue = player.overdueAmount ?? 0;
  const paid = PAID.includes(player.paymentStatus?.toLowerCase() ?? '') && amountDue <= 0;
  const money = (amount: number, cur = currency) => new Intl.NumberFormat('ro-RO', { style: 'currency', currency: cur.toUpperCase() }).format(amount);
  const attendance = player.attendanceRate;

  return (
    <View className="flex-1" style={{ backgroundColor: 'var(--c-bg)' }}>
      <ScrollView className="flex-1" contentContainerClassName="pb-36" showsVerticalScrollIndicator={false}>
        <PageContainer>
          <View className="mb-3 self-start">
            <Button icon="chevron-left" label="Înapoi" size="sm" onPress={requestBack} />
          </View>

          <PageHero
            eyebrow="Jucător"
            title={`${firstName} ${lastName}`.trim() || 'Jucător fără nume'}
            subtitle={[player.position, teams.join(', ') || 'Fără echipă'].filter(Boolean).join(' · ')}
            className="mb-5"
            leading={(
              <View className="w-14 h-14 md:w-16 md:h-16 rounded-[16px] items-center justify-center shrink-0" style={{ backgroundColor: 'var(--c-surface-tint)' }}>
                <Text className="f-display text-[20px] md:text-[22px] font-extrabold" style={{ color: 'var(--c-brand-fg)' }}>{initials}</Text>
              </View>
            )}
            // While there are changes the bar at the bottom carries „Salvează”:
            // one save button on screen, not two. Saved is a state, not a
            // (disabled) button.
            actions={dirty ? undefined : (
              <View className="flex-row items-center gap-2 py-2">
                <View className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: 'var(--c-success)' }} />
                <Text className="text-[13px] font-medium" style={{ color: 'var(--c-muted)' }}>Totul este salvat</Text>
              </View>
            )}
          >
            <View className="flex-row flex-wrap gap-1.5">
              <View className="flex-row items-center gap-1.5 rounded-full px-2.5 py-1" style={{ backgroundColor: isActive ? 'var(--c-success-bg)' : 'var(--c-surface-3)' }}>
                <View className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: isActive ? 'var(--c-success)' : 'var(--c-faint)' }} />
                <Text className="text-[11.5px] font-semibold" style={{ color: isActive ? 'var(--c-success-fg)' : 'var(--c-muted)' }}>{isActive ? 'Activ' : 'Inactiv'}</Text>
              </View>
              {/* The category chip only when it adds something: many clubs name the
                 team after its category, and the subtitle already shows the team. */}
              {player.category && !teams.some((t) => t.trim().toLowerCase() === player.category!.trim().toLowerCase()) ? (
                <View className="rounded-full px-2.5 py-1" style={{ backgroundColor: 'var(--c-surface-3)' }}>
                  <Text className="text-[11.5px] font-semibold" style={{ color: 'var(--c-ink-soft)' }}>{player.category}</Text>
                </View>
              ) : null}
            </View>
            <StatStrip className="grid-cols-2 lg:grid-cols-4">
              <GlassStat value={number ? `#${number}` : '—'} label="Tricou" dot="var(--c-purple)" />
              <GlassStat
                value={attendance != null ? Math.round(attendance) : '—'}
                suffix={attendance != null ? '%' : undefined}
                label="Prezență"
                dot={attendance == null ? 'var(--c-faint)' : attendance < 60 ? 'var(--c-danger)' : attendance < 75 ? 'var(--c-warning)' : 'var(--c-success)'}
                bar={attendance ?? undefined}
              />
              <GlassStat value={medMeta.label} label="Viză medicală" dot={medMeta.fg} />
              <GlassStat
                // The same figure as the Plăți card („De plătit”): the strip used to show
                // only the past-due part, so the page carried two different sums.
                value={paid ? 'Plătit' : amountDue > 0 ? money(amountDue) : '—'}
                label={overdue > 0 ? 'De plată, cu restanță' : amountDue > 0 ? 'De plată' : 'Plată'}
                dot={paid ? 'var(--c-success)' : overdue > 0 ? 'var(--c-danger)' : 'var(--c-faint)'}
                danger={overdue > 0}
              />
            </StatStrip>
          </PageHero>

          <View className="flex-col lg:flex-row lg:items-start gap-5">
            <View className="flex-1 min-w-0 gap-5">
              <Card title="Date personale" icon="badge">
                <View className="gap-4">
                  <View className="flex-col sm:flex-row gap-4">
                    <View className="flex-1"><FormField label="Prenume" value={firstName} onChangeText={setFirstName} /></View>
                    <View className="flex-1"><FormField label="Nume" value={lastName} onChangeText={setLastName} /></View>
                  </View>
                  <FormField label="Email" icon="mail-outline" value={email} onChangeText={setEmail} placeholder="nume@exemplu.ro" keyboardType="email-address" autoCapitalize="none" />
                  <View className="flex-col sm:flex-row gap-4">
                    <View className="flex-1"><FormField label="An naștere" value={birthYear} onChangeText={setBirthYear} keyboardType="numeric" placeholder="ex. 2012" error={yearError} /></View>
                    <View className="flex-1"><FormField label="Număr tricou" value={number} onChangeText={setNumber} keyboardType="numeric" placeholder="—" error={numberError} /></View>
                  </View>
                  {player.birthDate && player.birthDate.slice(0, 4) === birthYear ? (
                    <Text className="t-meta -mt-2" style={{ color: 'var(--c-muted)' }}>
                      Data nașterii: {player.birthDate.slice(8, 10)}.{player.birthDate.slice(5, 7)}.{player.birthDate.slice(0, 4)} (din cererea de înscriere)
                    </Text>
                  ) : null}
                  <View>
                    <Text className="text-[12.5px] font-semibold mb-1.5" style={{ color: 'var(--c-ink-soft)' }}>Stare în club</Text>
                    <SelectField
                      label="Stare în club"
                      options={PLAYER_STATUS_OPTIONS}
                      value={isActive ? 'active' : 'inactive'}
                      onChange={setStatus}
                      className="sm:max-w-[240px]"
                    />
                  </View>
                </View>
              </Card>

              {Number(id) > 0 ? <SeasonStatsCard playerId={Number(id)} /> : null}

              {Number(id) > 0 ? (
                <GuardiansPanel playerId={Number(id)} playerName={`${firstName} ${lastName}`.trim() || 'jucător'} onNotify={showToast} />
              ) : null}
            </View>

            <View className="w-full lg:w-[380px] gap-5 shrink-0">
              <Card
                title="Viză medicală"
                icon="medical-services"
                right={(
                  <View className="rounded-full px-2.5 py-1" style={{ backgroundColor: medMeta.bg }}>
                    <Text className="text-[11.5px] font-semibold" style={{ color: medMeta.fg }}>{medMeta.label}</Text>
                  </View>
                )}
              >
                <Text className="text-[12.5px] font-semibold mb-1.5" style={{ color: 'var(--c-ink-soft)' }}>Valabilă până la</Text>
                <input
                  type="date"
                  value={medicalExpiry}
                  onChange={(e) => setMedicalExpiry(e.target.value)}
                  aria-label="Viză valabilă până la"
                  style={{
                    width: '100%',
                    height: 44,
                    borderRadius: 11,
                    border: '1px solid var(--c-border)',
                    backgroundColor: 'var(--c-surface-2)',
                    color: 'var(--c-ink)',
                    padding: '0 12px',
                    fontSize: 14,
                    fontWeight: 600,
                    colorScheme: 'light dark',
                  }}
                />
                <Text className="t-meta mt-2" style={{ color: med === 'expired' ? 'var(--c-danger-fg)' : 'var(--c-muted)' }}>
                  {!medicalExpiry ? 'Nicio viză înregistrată.' : med === 'expired' ? `A expirat pe ${formatDate(medicalExpiry)}: nu poate juca.` : `Expiră pe ${formatDate(medicalExpiry)}.`}
                  {medicalExpiry !== toCalendarDay(player.medicalCheckExpiry) ? ' Salvează ca să aplici.' : ''}
                </Text>
              </Card>

              <Card title="Plăți" icon="payments">
                <View className="rounded-[12px] px-3.5 py-3 mb-3" style={{ backgroundColor: 'var(--c-surface-2)' }}>
                  <Text className="t-label" style={{ color: 'var(--c-muted)' }}>{amountDue > 0 ? 'De plătit' : 'Plătit total'}</Text>
                  <Text className="t-num text-[24px] font-bold mt-1" style={{ color: overdue > 0 ? 'var(--c-danger-fg)' : amountDue > 0 ? 'var(--c-warning-fg)' : 'var(--c-ink)' }}>
                    {money(amountDue > 0 ? amountDue : player.paidAmount ?? transactions.reduce((sum, t) => sum + t.amount, 0))}
                  </Text>
                  {/* The hero shows only the past-due part („340 Restanță”); here the whole
                      balance („560 De plătit”) said nothing of how the two relate. */}
                  {amountDue > 0 ? (
                    <Text className="t-meta mt-1" style={{ color: 'var(--c-muted)' }}>
                      {overdue > 0
                        ? overdue >= amountDue
                          ? 'Toată suma e restantă.'
                          : `Din care ${money(overdue)} restanță și ${money(amountDue - overdue)} cu scadență viitoare.`
                        : 'Nimic restant: totul are scadență viitoare.'}
                    </Text>
                  ) : null}
                </View>
                {transactions.length === 0 ? (
                  <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>Nicio tranzacție încă.</Text>
                ) : (
                  <View>
                    {transactions.slice(0, 6).map((t, index) => (
                      <View key={t.id} className="flex-row items-center gap-3 py-2.5" style={index > 0 ? ({ borderTopWidth: 1, borderTopColor: 'var(--c-border)' } as any) : undefined}>
                        <View className="flex-1 min-w-0">
                          <Text className="text-[13.5px] font-semibold" style={{ color: 'var(--c-ink)' }} numberOfLines={1}>{t.label}</Text>
                          <Text className="t-meta" style={{ color: t.status === 'success' ? 'var(--c-muted)' : 'var(--c-danger-fg)' }}>
                            {parseApiDate(t.date).toLocaleDateString('ro-RO')} · {t.status === 'success' ? 'Plătit' : 'Eșuat'}
                          </Text>
                        </View>
                        <Text className="t-num text-[13.5px] font-bold" style={{ color: 'var(--c-ink)' }}>{money(t.amount, t.currency)}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </Card>

              <Card title="Istoric modificări" icon="history">
                {history == null ? (
                  <Skeleton className="h-[60px] w-full rounded-[12px]" />
                ) : history.length === 0 ? (
                  <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>Nicio modificare înregistrată încă.</Text>
                ) : (
                  <AuditEntries logs={history.slice(0, 20)} />
                )}
              </Card>
            </View>
          </View>
        </PageContainer>
      </ScrollView>
      {dirty ? (
        <UnsavedBar
          label={numberError || yearError ? 'Corectează câmpurile marcate' : saveFailed ? 'Nu s-a salvat' : 'Modificări nesalvate'}
          saving={saving}
          saveLabel={saveFailed ? 'Reîncearcă' : 'Salvează'}
          onSave={() => void handleSave()}
          onDiscard={() => { if (player) hydrate(player); setSaveFailed(false); }}
        />
      ) : null}
      <ConfirmDialog
        visible={leaveGuard.pending}
        icon="save"
        title="Salvezi modificările?"
        message={`Ai modificări nesalvate în profilul ${`${firstName} ${lastName}`.trim() || 'jucătorului'}. Dacă pleci fără să le salvezi, se pierd.`}
        confirmLabel="Salvează și pleacă"
        cancelLabel="Rămân pe pagină"
        loading={saving}
        confirmDisabled={!!numberError || !!yearError}
        onConfirm={() => { void handleSave().then((saved) => { if (saved) leaveGuard.leave(); }); }}
        onCancel={leaveGuard.stay}
      >
        <Button
          variant="danger"
          label="Pleacă fără salvare"
          disabled={saving}
          onPress={() => { if (player) hydrate(player); leaveGuard.leave(); }}
          className="self-start"
        />
      </ConfirmDialog>
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </View>
  );
}
