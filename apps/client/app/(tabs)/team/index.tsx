import { toCalendarDay } from '@/utils/dates';
import { medicalStatus } from '../../../utils/medicalVisa';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { useRouter } from '@/src/web/expoRouter';
import { Skeleton } from '../../../components/ui/Skeleton';
import { EmptyState, ErrorState } from '../../../components/ui/ScreenState';
import PageContainer from '../../../components/ui/PageContainer';
import PageHero from '../../../components/admin/PageHero';
import { teamsApi, MyTeamSummary, Player } from '../../../services/teamsApi';
import { GENDER_LABELS, LEVEL_LABELS } from '../../../components/myclub/teamDisplay';
import { useSession } from '../../../context/AuthContext';
import { attendanceRateColor, eventTypeMeta, formatEventDateTime } from '../../../components/team/playerTeamDisplay';
import { plural } from '../../../utils/plural';
import { ATTENDANCE_MIN_SESSIONS } from '../../../utils/attendanceRate';

import { tr, appLocale } from '../../../i18n';
/**
 * "Echipa mea" — team picker. A player can belong to several squads, so this
 * screen lists the *teams* (never their rosters) and each one opens its own
 * detail page with squad, coach, schedule and the player's own attendance.
 *
 * Everything here comes from GET /players/me/teams, which resolves the caller's
 * memberships server-side and returns nothing about other players.
 */

/** Same rule as Conformitate in admin (utils/medicalVisa): valid through its expiry day, Romanian calendar. */
function getMedicalStatus(expiry: string | null | undefined) {
  const status = medicalStatus(expiry);
  if (status === 'missing') return { label: tr('Necompletată'), bg: 'var(--c-surface-3)', fg: 'var(--c-muted)', icon: 'help-outline' as const };
  if (status === 'expired') return { label: tr('Expirată'), bg: 'var(--c-danger-bg)', fg: 'var(--c-danger-fg)', icon: 'error-outline' as const };
  if (status === 'soon') {
    const days = Math.round((Date.parse(`${toCalendarDay(expiry)}T00:00:00Z`) - Date.parse(`${toCalendarDay(new Date())}T00:00:00Z`)) / 86400000);
    return { label: days === 0 ? tr('Expiră azi') : tr('Expiră în {0}', { '0': plural(days, 'zi', 'zile') }), bg: 'var(--c-warning-bg)', fg: 'var(--c-warning-fg)', icon: 'schedule' as const };
  }
  return { label: tr('Valabilă'), bg: 'var(--c-success-bg)', fg: 'var(--c-success-fg)', icon: 'verified' as const };
}

/** Own medical/compliance status — sourced from GET /players/me (self only, never a teammate's). */
function MyStatusCard({ player, isParent }: { player: Player; isParent: boolean }) {
  const status = getMedicalStatus(player.medicalCheckExpiry);
  const expiryLabel = player.medicalCheckExpiry
    ? new Intl.DateTimeFormat(appLocale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${toCalendarDay(player.medicalCheckExpiry)}T00:00:00Z`))
    : null;

  return (
    <View className="rounded-[14px] border px-3.5 py-3 flex-row items-center gap-3" style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' } as any}>
      <View className="w-9 h-9 rounded-[11px] items-center justify-center shrink-0" style={{ backgroundColor: status.bg }}>
        <MaterialIcons name={status.icon} size={18} color={status.fg} />
      </View>
      <View className="flex-1 min-w-0">
        <Text className="t-eyebrow" style={{ color: 'var(--c-muted)' }}>{isParent ? tr('Statusul copilului') : tr('Statusul meu')}</Text>
        <Text className="f-display text-[14.5px] font-bold mt-0.5" style={{ color: 'var(--c-ink-strong)', letterSpacing: '-0.015em' } as any}>{tr('Vizită medicală')}</Text>
        {expiryLabel ? (
          <Text className="text-[12px] font-medium mt-0.5" style={{ color: 'var(--c-muted)' }}>{tr('Valabilă până la {expiryLabel}', { expiryLabel })}</Text>
        ) : null}
      </View>
      <View className="rounded-full px-2.5 py-1 shrink-0" style={{ backgroundColor: status.bg }}>
        <Text className="text-[11px] font-bold" style={{ color: status.fg }}>{status.label}</Text>
      </View>
    </View>
  );
}

function Chip({ label }: { label: string }) {
  return (
    <View className="rounded-full px-2.5 py-1 border" style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface-2)' } as any}>
      <Text className="text-[11px] font-semibold" style={{ color: 'var(--c-muted)' }}>{label}</Text>
    </View>
  );
}

function MetaRow({ icon, children }: { icon: string; children: string }) {
  return (
    <View className="flex-row items-center gap-2 min-w-0">
      <MaterialIcons name={icon} size={15} color="var(--c-faint)" />
      <Text className="text-[12.5px] font-medium flex-1 min-w-0" style={{ color: 'var(--c-muted)' }} numberOfLines={1}>
        {children}
      </Text>
    </View>
  );
}

function TeamCard({ team, onOpen, isParent }: { team: MyTeamSummary; onOpen: () => void; isParent: boolean }) {
  const chips = [
    team.level ? LEVEL_LABELS[team.level] : null,
    team.gender ? GENDER_LABELS[team.gender] : null,
    team.seasonName || null,
  ].filter(Boolean) as string[];

  const next = team.nextEvent;
  const ownRate = team.attendance.total < ATTENDANCE_MIN_SESSIONS ? null : team.attendance.rate;
  const nextMeta = next ? eventTypeMeta(next.type) : null;

  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={tr('Deschide echipa {0}', { '0': team.name })}
      className="ui-lift rounded-[16px] border p-4 gap-3 text-left w-full"
      style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' } as any}
    >
      <View className="flex-row items-start gap-3">
        <View className="w-11 h-11 rounded-[13px] items-center justify-center shrink-0" style={{ backgroundColor: 'var(--c-surface-2)' }}>
          <MaterialIcons name="shield" size={21} color="var(--c-muted)" />
        </View>

        <View className="flex-1 min-w-0">
          <Text className="f-display text-[17px] font-extrabold leading-tight" style={{ color: 'var(--c-ink-strong)', letterSpacing: '-0.025em' } as any} numberOfLines={2}>
            {team.name}
          </Text>
          {team.leagueName ? (
            <Text className="text-[12.5px] font-medium mt-1" style={{ color: 'var(--c-muted)' }} numberOfLines={1}>
              {team.leagueName}
            </Text>
          ) : null}
        </View>

        <MaterialIcons name="chevron-right" size={22} color="var(--c-faint)" />
      </View>

      {chips.length ? (
        <View className="flex-row flex-wrap gap-1.5">
          {chips.map((chip) => <Chip key={chip} label={chip} />)}
        </View>
      ) : null}

      <View className="gap-1.5">
        <MetaRow icon="sports">{team.coachName ? tr('Antrenor: {0}', { '0': team.coachName }) : tr('Antrenor nealocat')}</MetaRow>
        <MetaRow icon="groups">{`${plural(team.playerCount, tr('jucător în lot'), tr('jucători în lot'))}`}</MetaRow>
        <MetaRow icon={nextMeta ? nextMeta.icon : 'event-busy'}>
          {next ? tr('Urmează: {0} · {1}', { '0': next.title, '1': formatEventDateTime(next.startTime) }) : tr('Niciun eveniment programat')}
        </MetaRow>
      </View>

      {/* Own attendance for this squad — the only number on the card that is
          about the player rather than the team. */}
      <View className="flex-row items-center justify-between gap-3 pt-3 border-t" style={{ borderColor: 'var(--c-border)' } as any}>
        <Text className="t-eyebrow" style={{ color: 'var(--c-faint)' }}>{isParent ? tr('Prezența copilului') : tr('Prezența mea')}</Text>
        <View className="flex-row items-baseline gap-1.5">
          {/* Below the session threshold: „—”, as on Acasă and Prezență. */}
          <Text className="f-display t-num text-[18px] font-extrabold" style={{ color: ownRate == null ? 'var(--c-muted)' : attendanceRateColor(ownRate) }}>
            {ownRate == null ? '—' : `${ownRate}%`}
          </Text>
          {team.attendance.total ? (
            <Text className="text-[12px] font-medium" style={{ color: 'var(--c-muted)' }}>
              {team.attendance.present}/{team.attendance.total}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

function TeamListSkeleton() {
  return (
    <View className="grid grid-cols-1 lg:grid-cols-2 gap-3" accessibilityRole="progressbar" accessibilityLabel={tr('Se încarcă echipele')}>
      {Array.from({ length: 2 }).map((_, index) => (
        <Skeleton key={index} className="h-[210px] w-full rounded-[16px]" />
      ))}
    </View>
  );
}

export default function TeamScreen() {
  const { session } = useSession();
  const isParent = session?.role === 'parent';
  const router = useRouter();
  const [teams, setTeams] = useState<MyTeamSummary[]>([]);
  const [myRecord, setMyRecord] = useState<Player | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true); else setLoading(true);
    setError(null);
    try {
      const [myTeams, self] = await Promise.all([
        teamsApi.getMyTeams(),
        teamsApi.getMyPlayerRecord().catch(() => null),
      ]);
      setTeams(myTeams);
      setMyRecord(self);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Echipele nu au putut fi încărcate.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const subtitle = teams.length
    ? `${plural(teams.length, tr('echipă'), tr('echipe'))} · ${session?.clubName || tr('Clubul tău')}`
    : session?.clubName || (isParent ? tr('Echipele copilului') : tr('Echipele tale'));

  return (
    <ScrollView className="flex-1 bg-[var(--c-bg)]" contentContainerClassName="pb-16">
      <PageContainer>
        <PageHero
          eyebrow={tr('Echipa mea')}
          title={isParent ? tr('Echipele copilului') : tr('Echipele mele')}
          subtitle={subtitle}
          actions={
            <Pressable
              onPress={() => loadData(true)}
              className="ui-press hidden sm:flex w-10 h-10 rounded-[11px] border items-center justify-center"
              style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface)' } as any}
              accessibilityRole="button"
              accessibilityLabel={tr('Reîmprospătează')}
            >
              {refreshing ? <ActivityIndicator size="small" color="var(--c-brand-fg)" /> : <MaterialIcons name="refresh" size={17} color="var(--c-ink-soft)" />}
            </Pressable>
          }
        >
          {!loading && myRecord ? <MyStatusCard player={myRecord} isParent={isParent} /> : null}
        </PageHero>

        <View className="gap-4">
          {loading ? (
            <TeamListSkeleton />
          ) : error ? (
            <ErrorState
              title={tr('Nu am putut încărca echipele')}
              message={error}
              actionLabel={tr('Reîncearcă')}
              onAction={() => loadData(true)}
            />
          ) : teams.length === 0 ? (
            <EmptyState
              icon="groups"
              title={isParent ? tr('Copilul nu e încă într-o echipă') : tr('Nu ai încă o echipă')}
              message={isParent
                ? tr('Când antrenorul adaugă copilul într-o echipă, aceasta apare aici cu lotul, programul și prezența.')
                : tr('Când antrenorul te adaugă într-o echipă, aceasta apare aici cu lotul, programul și prezența ta.')}
            />
          ) : (
            // Two columns from lg up: a player is on one or two squads, so a
            // wider grid would leave a mostly empty row.
            <View className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {teams.map((team) => (
                <TeamCard key={team.id} team={team} isParent={isParent} onOpen={() => router.push(`/team/${team.id}`)} />
              ))}
            </View>
          )}
        </View>
      </PageContainer>
    </ScrollView>
  );
}
