import { parseApiDate } from '@/utils/dates';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useCachedState } from '../../hooks/useCachedState';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { useRouter } from '@/src/web/expoRouter';
import { useFocusEffect } from '@/src/web/reactNavigationNative';
import { eventsApi, CalendarEvent } from '../../services/eventsApi';
import { basketballApi, Match } from '../../services/basketballApi';
import { teamsApi, Player, Team } from '../../services/teamsApi';
import { AuthUser, normalizeRole } from '../../utils/authSession';
import {
  loadPlayerAttendanceDetails,
  isPresentAttendanceStatus,
  isCountedAttendanceStatus,
  PlayerAttendanceRecord,
  PlayerAttendanceSummary,
} from '../../utils/playerAttendance';
import { useSession } from '../../context/AuthContext';
import { useResponsive } from '../../hooks/useResponsive';
import { useHeader, DEFAULT_SEARCH_PLACEHOLDER } from '../../components/HeaderContext';
import { Navigate } from 'react-router-dom';
import GlassCard from '../../components/ui/GlassCard';
import { Skeleton } from '../../components/ui/Skeleton';
import PageContainer from '../../components/ui/PageContainer';
import { formatToday, getGreeting } from '../../components/ui/HeroBanner';
import Button from '../../components/ui/Button';
import PageHero from '../../components/admin/PageHero';
import { loadFamily, useActiveChild } from '../../components/family/useActiveChild';
import ProgressRing from '../../components/ui/ProgressRing';
import DateTile from '../../components/ui/DateTile';
import { PLAYER_FEATURE_FLAGS } from '../../config/playerFeatureFlags';
import SectionHeader from '../../components/ui/SectionHeader';
import { EmptyState, ErrorState } from '../../components/ui/ScreenState';
import { PlayerEventDetailModal } from '../../components/schedule/player/PlayerEventDetailModal';
import RsvpChip from '../../components/rsvp/RsvpChip';
import QuickRsvp from '../../components/rsvp/QuickRsvp';
import { loadMyResponses, useMyResponses } from '../../hooks/useMyResponses';
import { eventTakesResponses, responseLabel, responsesOpen } from '../../utils/rsvp';
import TeamStandingsCard from '../../components/standings/TeamStandingsCard';
import { getEventTypeMeta } from '../../components/schedule/scheduleShared';
import { internalMatchResult, type MatchOutcome } from '../../utils/matchResult';
import { activityLabel, isOngoing, upcomingActivities } from '../../utils/homeAgenda';
import { isEliteRhythm } from '../../utils/attendanceBadge';
import { plural, pluralWord } from '../../utils/plural';
import { ATTENDANCE_MIN_SESSIONS, ATTENDANCE_PERIOD_LABEL } from '../../utils/attendanceRate';
import { DenseList, DenseRow } from '../../components/ui/DenseList';

import AnnouncementsHomeCard from '../../components/announcements/AnnouncementsHomeCard';
import { tr, appLocale } from '../../i18n';
type HubEvent = CalendarEvent & {
  source?: 'internal' | 'frb';
  frbMatch?: Match;
  teamDisplayName?: string;
  categoryName?: string;
  seasonName?: string;
  venueName?: string | null;
};

/**
 * Home is a digest, not an archive: each section shows at most this many rows
 * and links to /schedule for the full list. The old screen carried a 4-field
 * filter bar and 12-item lists, which made the landing page longer than the
 * dedicated schedule screen it was supposed to summarise.
 */
const SECTION_LIMIT = 4;
/** How far back the home screen loads events (results, form, attendance). */
const HISTORY_MONTHS = 6;
const RO_LOCALE = appLocale();

/** Accent per section — fg for text/icons, bg for the tinted chip behind it. */
const palette = {
  royal: 'var(--c-brand-fg)',
  royalBg: 'var(--c-surface-tint)',
  orange: 'var(--c-warning-fg)',
  orangeBg: 'var(--c-warning-bg)',
  green: 'var(--c-success-fg)',
  greenBg: 'var(--c-success-bg)',
};

function getSessionTeamIds(user: AuthUser | null) {
  return new Set(
    (user?.teamIds ?? [])
      .map((teamId) => Number(teamId))
      .filter((teamId) => Number.isFinite(teamId))
  );
}

function getEventTime(value: string) {
  const date = parseApiDate(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "5 nov." */
function formatShortDay(value: string) {
  const date = getEventTime(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat(RO_LOCALE, { day: 'numeric', month: 'short' }).format(date);
}

function formatTimeRange(start: string, end: string) {
  const startDate = getEventTime(start);
  const endDate = getEventTime(end);

  if (!startDate) {
    return start;
  }

  const formatter = new Intl.DateTimeFormat(RO_LOCALE, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  if (!endDate) {
    return formatter.format(startDate);
  }

  return `${formatter.format(startDate)} - ${formatter.format(endDate)}`;
}

function hasFrbIds(team: Team) {
  return Boolean(team.frbLeagueId && team.frbSeasonId && team.frbTeamId);
}

function normalizeTeamName(value?: string | null) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * The player's own team names, from every source that is scoped to *them*
 * rather than to their club:
 *   • their own player record (GET /players/me), and
 *   • the roster (GET /players/roster), which the server already narrows to
 *     the requesting player's team(s).
 * `teamsApi.getTeams()` is deliberately NOT a source — it returns every team
 * in the club, which is what used to leak other squads' fixtures onto this
 * page.
 */
function getPlayerTeamNames(myRecord: Player | null, roster: Player[]) {
  const names = [
    ...(myRecord ? [myRecord.teamName, ...(myRecord.teamNames ?? [])] : []),
    ...roster.flatMap((item) => [item.teamName, ...(item.teamNames ?? [])]),
  ];

  return new Set(names.map(normalizeTeamName).filter(Boolean));
}

/**
 * Team-name comparison that tolerates the drift between how a squad is named
 * in our DB and how the federation spells it in a fixture ("CSM 2007 Focsani"
 * vs "CSM 2007 Focsani U16"), by accepting either as a substring of the other.
 */
function namesOverlap(candidate: string | null | undefined, names: Set<string>) {
  const normalized = normalizeTeamName(candidate);
  if (!normalized) {
    return false;
  }

  if (names.has(normalized)) {
    return true;
  }

  for (const name of names) {
    if (name.length >= 4 && (normalized.includes(name) || name.includes(normalized))) {
      return true;
    }
  }

  return false;
}

/**
 * Whether an event belongs to a team the player is actually on.
 *
 * The previous rule returned `true` for everything whenever the session
 * carried no team ids, so a player whose squad was "CSM 2007 Focsani" saw the
 * club's other squads' results (Oradea fixtures on a Focsani player's home
 * page). Identity now also comes from the player's own record and roster, and
 * when at least one signal exists it is enforced instead of ignored.
 */
function belongsToPlayerTeams(event: CalendarEvent, teamIds: Set<number>, teamNames: Set<string>) {
  if (teamIds.size === 0 && teamNames.size === 0) {
    // No signal at all: fall back to the server's club scoping rather than
    // showing the player a blank page.
    return true;
  }

  if (event.teamId != null && teamIds.has(Number(event.teamId))) {
    return true;
  }

  return namesOverlap(event.teamName, teamNames);
}

function isPlayerTeam(team: Team, teamIds: Set<number>, teamNames: Set<string>) {
  if (teamIds.size === 0 && teamNames.size === 0) {
    // Unlike internal events, federation fixtures are fetched per-team from an
    // external API — with no identity signal there is nothing to scope them
    // to, and pulling every club team's fixtures is exactly the leak above.
    return false;
  }

  return teamIds.has(Number(team.id)) || namesOverlap(team.name, teamNames);
}

function hashToNegativeId(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0;
  }

  return -Math.abs(hash || value.length || 1);
}

function parseFrbDateTime(dateValue: string, timeValue?: string) {
  const match = dateValue.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (!match) {
    return null;
  }

  const [, day, month, year] = match;
  const [hour = '12', minute = '00'] = (timeValue || '12:00').split(':');
  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    0,
    0
  );

  return Number.isNaN(date.getTime()) ? null : date;
}

function frbMatchToHubEvent(match: Match, team: Team, index: number): HubEvent | null {
  const startDate = parseFrbDateTime(match.date, match.time);
  if (!startDate) {
    return null;
  }

  const endDate = new Date(startDate.getTime() + 2 * 60 * 60 * 1000);
  const scoreDescription = match.homeScore && match.awayScore ? `score: ${match.homeScore}-${match.awayScore}` : null;
  const title = `${match.homeTeam} vs ${match.awayTeam}`;
  const key = `${team.id}-${match.date}-${match.time}-${title}-${index}`;

  return {
    id: hashToNegativeId(key),
    type: 'match',
    title,
    description: scoreDescription,
    location: match.league || team.leagueName || null,
    // Same shape as API events (ISO with `Z`); a zone-less string would be
    // read as UTC by parseApiDate and shift FRB matches by 2-3 h.
    startTime: startDate.toISOString(),
    endTime: endDate.toISOString(),
    teamId: team.id,
    coachId: null,
    amount: null,
    status: match.status,
    teamName: team.name,
    coachName: 'FRB',
    source: 'frb',
    frbMatch: match,
    teamDisplayName: team.name,
    categoryName: team.leagueName || match.league || 'FRB',
    seasonName: team.seasonName || '',
    venueName: match.league || null,
  };
}

function getEventCategory(event: HubEvent) {
  if (event.categoryName) {
    return event.categoryName;
  }

  return activityLabel(event.type);
}

function getMonthKey(value: string) {
  const date = getEventTime(value);
  if (!date) {
    return 'unknown';
  }

  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function getEventIdentity(event: CalendarEvent) {
  const eventDate = getEventTime(event.startTime);
  const dateKey = eventDate
    ? `${eventDate.getFullYear()}-${eventDate.getMonth() + 1}-${eventDate.getDate()}`
    : event.startTime;
  return `${event.type}:${dateKey}:${(event.title ?? '').trim().toLowerCase()}`;
}

function dedupeHubEvents(events: HubEvent[]) {
  const seen = new Set<string>();
  return events.filter((event) => {
    const key = getEventIdentity(event);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

async function loadFrbMatchesForTeam(team: Team) {
  const currentMonth = new Date().getMonth() + 1;
  const nextMonth = currentMonth === 12 ? 1 : currentMonth + 1;
  const requests = ['all', String(currentMonth), String(nextMonth)];
  const groups = await Promise.all(
    requests.map(async (month) => {
      try {
        return await basketballApi.getMatches(team.frbLeagueId, team.frbSeasonId, team.frbTeamId, month);
      } catch (matchError) {
        console.error('[player hub frb matches]', matchError);
        return [] as Match[];
      }
    })
  );
  const seen = new Set<string>();

  return groups.flat().filter((match) => {
    const key = `${match.date}-${match.time}-${match.homeTeam}-${match.awayTeam}-${match.homeScore}-${match.awayScore}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function getEventTimestamp(event: CalendarEvent) {
  return getEventTime(event.startTime)?.getTime() ?? 0;
}

function isCancelled(event: CalendarEvent) {
  return String(event.status ?? '').toLowerCase() === 'cancelled';
}

function isUpcoming(event: CalendarEvent) {
  return !isCancelled(event) && getEventTimestamp(event) >= Date.now();
}

function isFinishedGame(event: CalendarEvent) {
  const status = String(event.status ?? '').toLowerCase();
  const finishedStatuses = new Set(['finished', 'completed', 'graded']);
  return event.type === 'match' && !isCancelled(event)
    && (internalMatchResult(event) != null || finishedStatuses.has(status) || Boolean(getScoreFromText(event)));
}

/**
 * The score shown on a card: the club's own scorer first (our score on the
 * left, matching `getMatchSides`), else an FRB score read from the text.
 */
function getEventScore(event: HubEvent) {
  const own = internalMatchResult(event);
  if (own) return { home: String(own.us), away: String(own.them), label: own.label };
  return getScoreFromText(event);
}

/** The two lines of a result card, in the same order as `getEventScore`. */
function getMatchSides(event: HubEvent) {
  const own = internalMatchResult(event);
  return own ? { home: own.ourName, away: own.theirName } : splitMatchTitle(event.title);
}

function getStatusCopy(event: CalendarEvent) {
  const status = String(event.status ?? '').trim();
  if (!status) {
    return tr('Programat');
  }

  return status.charAt(0).toUpperCase() + status.slice(1);
}

function getScoreFromText(event: CalendarEvent) {
  const source = `${event.title} ${event.description ?? ''}`;
  const explicitScore = source.match(/score:\s*(\d{1,3})\s*[-:]\s*(\d{1,3})/i);
  const fallbackScore = source.match(/\b(\d{1,3})\s*[-:]\s*(\d{1,3})\b/);
  const match = explicitScore ?? fallbackScore;
  return match ? { home: match[1], away: match[2], label: `${match[1]} - ${match[2]}` } : null;
}

function sessionMatchesSearch(event: CalendarEvent, query: string) {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return true;
  }

  return [
    event.title,
    event.location,
    event.teamName,
    event.coachName,
    event.description,
    event.type,
  ].some((value) => String(value ?? '').toLowerCase().includes(normalized));
}

function getFirstName(session: AuthUser | null) {
  const name = session?.name?.trim();
  if (!name) return tr('Panoul meu');
  return name.split(/\s+/)[0];
}

function splitMatchTitle(title: string) {
  const parts = title.split(/\s+vs\s+/i);
  return parts.length === 2 ? { home: parts[0], away: parts[1] } : { home: title, away: '' };
}

/** Win/loss/draw from the player's own side, resolved against their team names. */
function getMatchOutcome(event: HubEvent, teamNames: Set<string>): MatchOutcome | null {
  // The club's own sheet knows which side is ours.
  const own = internalMatchResult(event);
  if (own) return own.outcome;

  const score = getScoreFromText(event);
  if (!score) {
    return null;
  }

  const home = Number(score.home);
  const away = Number(score.away);
  if (Number.isNaN(home) || Number.isNaN(away)) {
    return null;
  }

  if (home === away) {
    return 'draw';
  }

  // Prefer the player's own team names; fall back to the event's team when the
  // session could not resolve any (so a solitary event still reads correctly).
  const ourNames = teamNames.size > 0
    ? teamNames
    : new Set([normalizeTeamName(event.teamName || event.teamDisplayName)].filter(Boolean));

  const teams = splitMatchTitle(event.title);
  const isHome = namesOverlap(teams.home, ourNames);
  const isAway = namesOverlap(teams.away, ourNames);
  if (isHome === isAway) {
    // Neither side (or ambiguously both) is us — not a result we can score.
    return null;
  }

  const weWon = isHome ? home > away : away > home;
  return weWon ? 'win' : 'loss';
}

/** Consecutive "present" records from the most recent one, stopping at the first counted-but-absent record. Unmarked records are skipped, not counted as a break. */
function getAttendanceStreak(recordsDescending: PlayerAttendanceRecord[]) {
  let streak = 0;
  for (const record of recordsDescending) {
    if (!isCountedAttendanceStatus(record.status)) {
      continue;
    }
    if (isPresentAttendanceStatus(record.status)) {
      streak += 1;
      continue;
    }
    break;
  }
  return streak;
}

/** Rate delta between the most recent chunk and the one before it, or null when there isn't enough counted history to compare. */
function getAttendanceTrend(countedDescending: PlayerAttendanceRecord[], chunkSize = 5) {
  if (countedDescending.length < chunkSize + 2) {
    return null;
  }

  const recent = countedDescending.slice(0, chunkSize);
  const previous = countedDescending.slice(chunkSize, chunkSize * 2);
  if (previous.length === 0) {
    return null;
  }

  const rate = (chunk: PlayerAttendanceRecord[]) => chunk.filter((r) => isPresentAttendanceStatus(r.status)).length / chunk.length;
  return Math.round((rate(recent) - rate(previous)) * 100);
}

function getAttendanceTone(rate: number | null, sessions: number) {
  if (rate == null) {
    return { label: tr('În așteptare'), color: 'var(--c-muted)' };
  }

  // 1 of 1 is 100%, not a verdict.
  if (sessions < ATTENDANCE_MIN_SESSIONS) {
    return { label: tr('Prea puține sesiuni'), color: 'var(--c-muted)' };
  }

  if (isEliteRhythm(rate, sessions)) {
    return { label: tr('Ritm de elită'), color: palette.green };
  }

  if (rate >= 80) {
    return { label: tr('Pe drumul bun'), color: 'var(--c-brand-fg)' };
  }

  return { label: tr('Necesită atenție'), color: 'var(--c-warning-fg)' };
}

/**
 * Card header: a tinted icon chip + uppercase label — the one card-header
 * treatment used everywhere on this page. `accent`/`accentBg` colour the chip.
 */
function CardLabel({
  icon,
  children,
  accent = 'var(--c-muted)',
  accentBg,
}: {
  icon: keyof typeof MaterialIcons.glyphMap;
  children: ReactNode;
  accent?: string;
  accentBg?: string;
}) {
  return (
    <View className="flex-row items-center gap-2 min-w-0">
      {accentBg ? (
        <View className="w-7 h-7 rounded-[8px] items-center justify-center shrink-0" style={{ backgroundColor: accentBg }}>
          <MaterialIcons name={icon} size={15} color={accent} />
        </View>
      ) : (
        <MaterialIcons name={icon} size={14} color="var(--c-faint)" />
      )}
      <Text className="t-label flex-1 min-w-0" style={{ color: 'var(--c-muted)' }} numberOfLines={1}>
        {children}
      </Text>
    </View>
  );
}

/** Glass tile in the hero: attendance ring plus a one-word verdict. */
function HeroAttendance({
  playerAttendance,
  attendanceRate,
}: {
  playerAttendance: PlayerAttendanceSummary | null;
  attendanceRate: number | null;
}) {
  const tone = getAttendanceTone(attendanceRate, playerAttendance?.total ?? 0);
  // Below the session threshold the ring shows „—”, not a 100% that „Prea puține
  // sesiuni” beside it contradicts.
  const tooFew = (playerAttendance?.total ?? 0) < ATTENDANCE_MIN_SESSIONS;
  const shownRate = tooFew ? null : attendanceRate;

  return (
    <View className="flex-row items-center gap-3.5 rounded-[14px] border px-4 py-3 lg:w-[340px]" style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' } as any}>
      <ProgressRing
        value={shownRate}
        size={60}
        stroke={7}
        color={tone.color}
        label={shownRate == null ? tr('Rată prezență indisponibilă') : tr('Rată prezență {attendanceRate}%', { attendanceRate: shownRate })}
      >
        <Text className="f-display t-num text-[15px] font-extrabold" style={{ color: 'var(--c-ink-strong)' }}>
          {shownRate == null ? '—' : `${shownRate}%`}
        </Text>
      </ProgressRing>
      <View className="min-w-0 flex-1">
        <Text className="t-label" style={{ color: 'var(--c-muted)' }}>{tr('Rată prezență')}</Text>
        <Text className="f-display text-[15px] font-bold mt-0.5" style={{ color: tone.color }}>{tone.label}</Text>
        {/* The same window as the coach and admin screens. */}
        <Text className="t-meta mt-0.5" style={{ color: 'var(--c-muted)' }}>
          {playerAttendance?.total
            ? tr('{0} din {1} · {2}', { '0': playerAttendance.present, '1': plural(playerAttendance.total, 'sesiune', 'sesiuni'), '2': ATTENDANCE_PERIOD_LABEL.toLowerCase() })
            : tr('Nicio prezență marcată · {0}', { '0': ATTENDANCE_PERIOD_LABEL.toLowerCase() })}
        </Text>
      </View>
    </View>
  );
}

/** "în 2 zile" / "mâine" style distance, for the next-event cards. */
function getRelativeLabel(value: string) {
  const date = getEventTime(value);
  if (!date) return null;
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((startOf(date) - startOf(new Date())) / 86400000);
  if (diff === 0) return tr('Azi');
  if (diff === 1) return tr('Mâine');
  if (diff === -1) return tr('Ieri');
  if (diff > 1 && diff <= 6) return tr('În {diff} zile', { diff });
  if (diff < -1 && diff >= -6) return tr('Acum {0} zile', { '0': -diff });
  return null;
}

/**
 * One row of „Urmează”: neutral date tile, the type as a dot and a word, title,
 * time and place. A row of one list, not a card — the type used to be coded
 * three times (tinted tile, coloured label, chip).
 */
function AgendaRow({ event, onDetails, isParent, childFirstName }: { event: HubEvent; onDetails: () => void; isParent: boolean; childFirstName?: string | null }) {
  const meta = getEventTypeMeta(event.type);
  // „Vin / Nu vin / Poate” in place of the chevron while it can be given (Val 3).
  const answers = useMyResponses();
  const answer = answers.get(event.id);
  const open = eventTakesResponses(event) && responsesOpen(event.startTime);
  const showResponse = open || Boolean(answer && eventTakesResponses(event));
  const voice = isParent ? 'third' as const : 'self' as const;
  const responseText = answer ? responseLabel(answer.status, voice) : open ? tr('așteaptă răspuns') : '';
  const relative = isOngoing(event) ? tr('În desfășurare') : getRelativeLabel(event.startTime);
  const label = getEventCategory(event);

  // Still to answer: the answer right under the row (audit P3-11).
  const quick = open && !answer;

  return (
    <DenseRow stacked className="!p-0 !gap-0">
      <Pressable
        onPress={onDetails}
        accessibilityRole="button"
        accessibilityLabel={`${label}${relative ? `, ${relative.toLowerCase()}` : ''}: ${event.title}${event.coachNote ? tr(', cu notă de la antrenor') : ''}${showResponse && responseText ? `, ${responseText}` : ''}`}
        className="ui-press flex-1 min-w-0 flex-row items-center gap-3 px-3 py-2.5 min-h-[60px] text-left hover:bg-[var(--c-surface-2)]"
      >
        <DateTile value={event.startTime} fg="var(--c-muted)" bg="var(--c-surface-2)" size={44} dayFirst />
        <View className="flex-1 min-w-0">
          <View className="flex-row items-center gap-1.5 min-w-0">
            <View className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: meta.solid }} />
            {/* One text: as two flex items the row's 6px gap sat before the „·”
                on top of the space after it („Antrenament  · Mâine”). */}
            <Text className="t-label shrink min-w-0" style={{ color: 'var(--c-muted)' }} numberOfLines={1}>
              {label}
              {relative ? (
                <Text style={{ color: relative === tr('Azi') || relative === tr('În desfășurare') ? 'var(--c-brand-fg)' : 'var(--c-muted)' }}>{` · ${relative}`}</Text>
              ) : null}
            </Text>
            {event.coachNote ? (
              <MaterialIcons name="chat-bubble-outline" size={12} color="var(--c-brand-fg)" />
            ) : null}
          </View>
          <Text className="text-[14.5px] font-bold leading-5 mt-0.5" style={{ color: 'var(--c-ink)' }} numberOfLines={2}>
            {event.title}
          </Text>
          <Text className="t-meta mt-0.5" style={{ color: 'var(--c-muted)' }} numberOfLines={1}>
            {[formatTimeRange(event.startTime, event.endTime), event.venueName || event.location || tr('Teren club')].join(' · ')}
          </Text>
        </View>
        {showResponse && !quick ? (
          <RsvpChip status={answer?.status} open={open} voice={voice} />
        ) : (
          <MaterialIcons name="chevron-right" size={20} color="var(--c-faint)" />
        )}
      </Pressable>
      {quick ? (
        <QuickRsvp
          eventId={event.id}
          eventTitle={event.title}
          voice={voice}
          childFirstName={isParent ? childFirstName : null}
          className="pl-3 sm:pl-[68px] pr-3 pb-3"
        />
      ) : null}
    </DenseRow>
  );
}

const OUTCOME_META: Record<MatchOutcome, { label: string; full: string; color: string; bg: string }> = {
  win: { label: tr('V'), full: 'Victorie', color: 'var(--c-success-fg)', bg: 'var(--c-success-bg)' },
  loss: { label: tr('Î'), full: tr('Înfrângere'), color: 'var(--c-danger-fg)', bg: 'var(--c-danger-bg)' },
  draw: { label: tr('E'), full: 'Egal', color: 'var(--c-muted)', bg: 'var(--c-surface-3)' },
};

function ResultCard({ event, outcome }: { event: HubEvent; outcome: MatchOutcome | null }) {
  const score = getEventScore(event);
  const teams = getMatchSides(event);
  const meta = outcome ? OUTCOME_META[outcome] : null;
  const ownTeam = normalizeTeamName(event.teamName);
  const context = [event.categoryName, event.venueName, event.location]
    .map((value) => (value ?? '').trim())
    .find((value) => value && normalizeTeamName(value) !== ownTeam) ?? '';

  return (
    <GlassCard className="ui-lift md:min-h-[128px] h-full justify-between">
      {/* Outcome rail across the top — win/loss is readable before the score. */}
      <View className="absolute left-0 right-0 top-0 h-[3px]" style={{ backgroundColor: meta ? meta.color : 'var(--c-border-strong)' }} />
      <View className="flex-row items-center justify-between gap-2">
        <CardLabel icon="emoji-events">{formatShortDay(event.startTime)}</CardLabel>
        {meta ? (
          <View className="rounded-full px-2.5 py-0.5" style={{ backgroundColor: meta.bg }}>
            <Text className="text-[11.5px] font-semibold" style={{ color: meta.color }}>{meta.full}</Text>
          </View>
        ) : null}
      </View>

      <View className="mt-3 gap-1">
        <Text className="f-display text-[13px] font-bold leading-5" style={{ color: 'var(--c-ink)' }} numberOfLines={1}>
          {teams.home}
        </Text>
        <Text className="f-display t-num text-[24px] font-extrabold leading-none py-0.5" style={{ color: meta ? meta.color : 'var(--c-brand-fg)' }}>
          {score?.label ?? getStatusCopy(event)}
        </Text>
        {teams.away ? (
          <Text className="f-display text-[13px] font-bold leading-5" style={{ color: 'var(--c-ink)' }} numberOfLines={1}>
            {teams.away}
          </Text>
        ) : null}
      </View>

      {/* Competition/venue, NOT event.teamName — the player's own squad is
          already one of the two lines above, so printing it again just
          repeated "CSM 2007 Focsani" twice inside the same card. */}
      {context ? (
        <Text className="text-[12px] font-medium mt-2" style={{ color: 'var(--c-faint)' }} numberOfLines={1}>
          {context}
        </Text>
      ) : null}
    </GlassCard>
  );
}

function attendanceMarkColor(status: string | null) {
  if (isPresentAttendanceStatus(status)) return 'var(--c-success)';
  const normalized = String(status ?? '').toLowerCase();
  if (normalized === 'medical' || normalized === 'excused') return 'var(--c-warning)';
  if (normalized === 'absent') return 'var(--c-danger)';
  return 'var(--c-border-strong)';
}

function FormColumn({ icon, label, children }: { icon: keyof typeof MaterialIcons.glyphMap; label: string; children: ReactNode }) {
  return (
    <View className="flex-1 min-w-[180px]">
      <View className="mb-3">
        <CardLabel icon={icon}>{label}</CardLabel>
      </View>
      {children}
    </View>
  );
}

/**
 * "Formă" — a supporting stats block, not a dashboard: attendance consistency
 * (streak + a status strip of the last 10 marked sessions), the recent match
 * record, and session volume this month vs last. All three are derived from
 * data the page already loads — no extra network calls.
 */
function PlayerFormStats({
  streak,
  strip,
  trendDelta,
  wins,
  losses,
  draws,
  recentOutcomes,
  monthHeld,
  monthMarked,
  monthAttended,
  isMobile,
  title,
}: {
  /** "Forma ta" for the player; a parent is looking at their child. */
  title: string;
  streak: number;
  strip: PlayerAttendanceRecord[];
  trendDelta: number | null;
  wins: number;
  losses: number;
  draws: number;
  recentOutcomes: MatchOutcome[];
  /** Sessions of this month that already took place (not the ones still ahead). */
  monthHeld: number;
  monthMarked: number;
  monthAttended: number;
  isMobile: boolean;
}) {
  const hasAttendanceData = strip.length > 0;
  const hasMatchData = wins + losses + draws > 0;

  if (!hasAttendanceData && !hasMatchData && monthHeld === 0) {
    return null;
  }

  return (
    <GlassCard className="ui-rise">
      <View className="mb-4">
        <Text accessibilityRole="header" className="f-display text-[16px] font-bold" style={{ color: 'var(--c-ink)' }}>{title}</Text>
        <Text className="t-meta mt-0.5" style={{ color: 'var(--c-muted)' }}>{tr('Prezență, rezultate și luna în curs')}</Text>
      </View>
      <View className={`${isMobile ? 'gap-5' : 'flex-row gap-8'}`}>
        <FormColumn icon="event-available" label={tr('Consistență')}>
          {hasAttendanceData ? (
            <>
              {/* One or two bars read as a chart of nothing: same threshold as the rate. */}
              {strip.length >= ATTENDANCE_MIN_SESSIONS ? (
                <View className="flex-row items-end gap-1.5 mb-2.5 ui-stagger" accessibilityRole="image" accessibilityLabel={`${tr('Ultimele {0}', { '0': plural(strip.length, 'sesiune marcată', 'sesiuni marcate') })}: ${tr('{0} cu prezență', { '0': strip.filter((record) => isPresentAttendanceStatus(record.status)).length })}`}>
                  {strip.slice().reverse().map((record) => (
                    <View
                      key={record.event.id}
                      style={{ width: 12, height: 28, borderRadius: 4, backgroundColor: attendanceMarkColor(record.status) }}
                    />
                  ))}
                </View>
              ) : null}
              <Text className="text-[13px] font-semibold" style={{ color: 'var(--c-ink-soft)' }}>
                {streak > 0 ? tr('{0} la rând cu prezență', { '0': plural(streak, 'sesiune', 'sesiuni') }) : tr('Fără sesiuni consecutive momentan')}
              </Text>
              {trendDelta != null ? (
                <Text className="text-[12px] font-semibold mt-1" style={{ color: trendDelta >= 0 ? 'var(--c-success-fg)' : 'var(--c-danger-fg)' }}>
                  {trendDelta === 0 ? tr('Ritm constant') : tr('{0} {1}% față de perioada anterioară', { '0': trendDelta > 0 ? '▲' : '▼', '1': Math.abs(trendDelta) })}
                </Text>
              ) : null}
            </>
          ) : (
            <Text className="text-[12px] font-medium" style={{ color: 'var(--c-faint)' }}>{tr('Nicio prezență marcată încă.')}</Text>
          )}
        </FormColumn>

        <FormColumn icon="scoreboard" label={tr('Bilanț meciuri')}>
          {hasMatchData ? (
            <>
              <View
                className="flex-row items-center gap-1.5 mb-2.5 ui-stagger"
                accessibilityRole="image"
                accessibilityLabel={recentOutcomes.slice().reverse().map((outcome) => tr(OUTCOME_META[outcome].full)).join(', ')}
              >
                {recentOutcomes.slice().reverse().map((outcome, index) => (
                  <View
                    key={index}
                    className="w-7 h-7 rounded-full items-center justify-center"
                    style={{ backgroundColor: OUTCOME_META[outcome].bg }}
                  >
                    <Text className="text-[11.5px] font-bold" style={{ color: OUTCOME_META[outcome].color }}>{OUTCOME_META[outcome].label}</Text>
                  </View>
                ))}
              </View>
              <Text className="text-[13px] font-semibold" style={{ color: 'var(--c-ink-soft)' }}>
                {wins}{tr('V ·')}{' '}{losses}{tr('Î')}{draws ? ` · ${draws}E` : ''}{' '}
                {wins + losses + draws === 1 ? tr('în ultimul meci') : tr('în ultimele {0}', { '0': plural(wins + losses + draws, 'meci', 'meciuri') })}
              </Text>
            </>
          ) : (
            <Text className="text-[12px] font-medium" style={{ color: 'var(--c-faint)' }}>{tr('Niciun rezultat cu scor încă.')}</Text>
          )}
        </FormColumn>

        {/* Only sessions that already took place: counting the month's whole
            calendar, future ones included, read as work done. */}
        <FormColumn icon="calendar-month" label={tr('Luna aceasta')}>
          <Text className="f-display t-num text-[28px] font-extrabold leading-none" style={{ color: 'var(--c-ink-strong)' }}>{monthHeld}</Text>
          <Text className="text-[13px] font-semibold mt-1.5" style={{ color: 'var(--c-ink-soft)' }}>
            {tr('{0} până azi', { '0': pluralWord(monthHeld, tr('sesiune ținută'), tr('sesiuni ținute')) })}</Text>
          {monthMarked > 0 ? (
            <Text className="text-[12px] font-medium mt-1" style={{ color: 'var(--c-muted)' }}>
              {tr('Prezent la {monthAttended} din {1}', { monthAttended, '1': plural(monthMarked, tr('sesiune marcată'), tr('sesiuni marcate')) })}</Text>
          ) : null}
        </FormColumn>
      </View>
    </GlassCard>
  );
}

function PlayerHomeScreen() {
  const router = useRouter();
  const { session } = useSession();
  const isParent = session?.role === 'parent';
  const { active: activeChild, family } = useActiveChild(isParent);
  // A parent with no child linked has no schedule, attendance or form to show: the
  // „Adaugă copil” card (in the layout) is the whole page, without empty stats under it.
  const childless = isParent && family != null && !family.failed && family.children.length === 0;
  const { isMobile } = useResponsive();
  // Search lives in the global app header (components/AppHeader.tsx, wired via
  // HeaderContext) — same as the schedule screen. Home used to render its own
  // search box and its own avatar button, duplicating both of the header's.
  const { setSearchPlaceholder, searchValue, setSearchValue } = useHeader();
  // Remembered per account and selected child (hooks/useCachedState): the
  // home paints last time's figures at once; loadData refreshes them in two
  // rounds (base data with the family check, then FRB fixtures and attendance
  // side by side).
  const [playerAttendance, setPlayerAttendance] = useCachedState<PlayerAttendanceSummary | null>('player-home.attendance', null);
  const [attendanceRecords, setAttendanceRecords] = useCachedState<PlayerAttendanceRecord[]>('player-home.records', []);
  const [events, setEvents, eventsFromCache] = useCachedState<HubEvent[]>('player-home.events', []);
  const [teamNameList, setTeamNameList] = useCachedState<string[]>('player-home.team-names', []);
  const playerTeamNames = useMemo(() => new Set(teamNameList), [teamNameList]);
  const [standingTeams, setStandingTeams] = useCachedState<Team[] | null>('player-home.standings', null);
  const [loading, setLoading] = useState(!eventsFromCache);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attendanceWarning, setAttendanceWarning] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<HubEvent | null>(null);

  useEffect(() => {
    setSearchPlaceholder(tr('Caută sesiuni, echipe, locații...'));
    return () => {
      setSearchPlaceholder(DEFAULT_SEARCH_PLACEHOLDER);
      setSearchValue('');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasData = useRef(eventsFromCache);
  const loadData = useCallback(async (showSpinner = false) => {
    if (showSpinner) {
      setRefreshing(true);
    } else if (!hasData.current) {
      setLoading(true);
    }

    setError(null);
    setAttendanceWarning(null);

    try {
      // Last HISTORY_MONTHS months onward: enough for results, form, the
      // attendance strip and month-over-month volume. This used to fetch the
      // club's entire history on every visit to the home screen.
      const historyStart = new Date();
      historyStart.setMonth(historyStart.getMonth() - HISTORY_MONTHS, 1);
      historyStart.setHours(0, 0, 0, 0);

      // One round of requests, not three: the club data starts together with
      // the parent's family check instead of after it. Only /players/me waits
      // for that check (no child linked → it answered 404 on every visit).
      const base = Promise.all([
        eventsApi.getEvents({ start: historyStart.toISOString() }),
        teamsApi.getTeams(),
        teamsApi.getRoster(),
      ]);
      // Handled below (or dropped for a childless parent): never an unhandled
      // rejection while the family check is still on its way.
      base.catch(() => undefined);
      // A failed family check falls through: the base requests then say what failed.
      const familyCheck = session?.role === 'parent' ? await loadFamily() : null;
      if (familyCheck && !familyCheck.failed && familyCheck.children.length === 0) {
        setEvents([]);
        return;
      }
      // The player's own answers for what comes next (Val 3); never blocks the page.
      void loadMyResponses(new Date(Date.now() - 24 * 60 * 60 * 1000), new Date(Date.now() + 60 * 24 * 60 * 60 * 1000)).catch(() => undefined);

      const [[allEvents, savedTeams, roster], myRecord] = await Promise.all([
        base,
        teamsApi.getMyPlayerRecord().catch(() => null),
      ]);

      const teamIds = getSessionTeamIds(session);
      const teamNames = getPlayerTeamNames(myRecord, roster);
      setTeamNameList(Array.from(teamNames));

      const sessionEvents = allEvents
        .filter((event) => belongsToPlayerTeams(event, teamIds, teamNames))
        .map((event) => ({ ...event, source: 'internal' as const }));

      // Only the player's OWN teams' fixtures — see isPlayerTeam. Teams whose
      // fixtures the club already synced into the calendar are skipped: the
      // live FRB fetch (3 requests per team) would only return duplicates.
      const syncedTeamIds = new Set(
        sessionEvents
          .filter((event) => event.type === 'match' && /FRB/i.test(event.description ?? ''))
          .map((event) => Number(event.teamId)),
      );
      const ownFrbTeams = savedTeams
        .filter(hasFrbIds)
        .filter((team) => isPlayerTeam(team, teamIds, teamNames));
      setStandingTeams(ownFrbTeams);
      const scopedTeams = ownFrbTeams.filter((team) => !syncedTeamIds.has(Number(team.id)));

      // Own attendance and the live FRB fixtures both need only the events
      // above: they load side by side (they used to run one after the other).
      // From the start of the month too, so „Luna aceasta” sees every marked session.
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      const attendanceLoad = loadPlayerAttendanceDetails(session, sessionEvents, 20, monthStart).then(
        (details) => ({ ok: true as const, details }),
        (attendanceError: unknown) => ({ ok: false as const, attendanceError }),
      );

      const frbEventGroups = await Promise.all(
        scopedTeams.map(async (team) => {
          const matches = await loadFrbMatchesForTeam(team);
          return matches
            .map((match, index) => frbMatchToHubEvent(match, team, index))
            .filter((event): event is HubEvent => Boolean(event));
        })
      );

      setEvents(dedupeHubEvents([...sessionEvents, ...frbEventGroups.flat()]));
      hasData.current = true;

      const attendance = await attendanceLoad;
      if (attendance.ok) {
        setPlayerAttendance(attendance.details.summary);
        setAttendanceRecords(attendance.details.records);
      } else {
        const { attendanceError } = attendance;
        setPlayerAttendance(null);
        setAttendanceRecords([]);
        setAttendanceWarning(attendanceError instanceof Error ? attendanceError.message : tr('Nu s-a putut încărca prezența.'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Nu s-a putut încărca panoul.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [session, setTeamNameList, setStandingTeams, setEvents, setPlayerAttendance, setAttendanceRecords]);

  // Refetches on mount AND when the app/tab resumes after a while in the
  // background, instead of leaving a stale or failed load on screen.
  useFocusEffect(useCallback(() => { loadData(); }, [loadData]));

  const filteredEvents = useMemo(
    () => events.filter((event) => sessionMatchesSearch(event, searchValue)),
    [events, searchValue]
  );

  // Everything that isn't a match: trainings, camps, medical and admin
  // entries, each row labelled with its type. Trainings only used to be
  // listed, so a camp in Program never reached a player's home page (R3-17).
  const allUpcomingActivities = useMemo(() => upcomingActivities(filteredEvents), [filteredEvents]);
  const allUpcomingTraining = useMemo(
    () => allUpcomingActivities.filter((event) => event.type === 'training'),
    [allUpcomingActivities]
  );

  const allUpcomingGames = useMemo(
    () => filteredEvents
      .filter((event) => event.type === 'match' && isUpcoming(event))
      .sort((a, b) => getEventTimestamp(a) - getEventTimestamp(b)),
    [filteredEvents]
  );

  const allGameResults = useMemo(
    () => filteredEvents
      .filter(isFinishedGame)
      .sort((a, b) => getEventTimestamp(b) - getEventTimestamp(a)),
    [filteredEvents]
  );

  const gameResults = allGameResults.slice(0, SECTION_LIMIT);

  const attendanceRate = playerAttendance?.rate ?? null;
  const weekAhead = Date.now() + 7 * 86400000;
  const weekTrainingCount = allUpcomingTraining.filter((event) => getEventTimestamp(event) <= weekAhead).length;
  const weekMatchCount = allUpcomingGames.filter((event) => getEventTimestamp(event) <= weekAhead).length;
  const weekCampCount = allUpcomingActivities.filter((event) => event.type === 'camp' && getEventTimestamp(event) <= weekAhead).length;

  // ── "Formă" derived stats — all computed from data already on the page. ──
  const countedAttendance = useMemo(
    () => attendanceRecords.filter((record) => isCountedAttendanceStatus(record.status)),
    [attendanceRecords]
  );
  const attendanceStreak = useMemo(() => getAttendanceStreak(attendanceRecords), [attendanceRecords]);
  const attendanceTrend = useMemo(() => getAttendanceTrend(countedAttendance), [countedAttendance]);
  const attendanceStrip = useMemo(() => countedAttendance.slice(0, 10), [countedAttendance]);

  // Formă is a season summary, so it reads the UNFILTERED event set. Deriving
  // it from `filteredEvents` meant typing in the global search rewrote the
  // player's win/loss record and monthly volume, while the attendance half of
  // the same card (sourced from attendanceRecords) stayed put — one card
  // showing two different realities.
  const matchOutcomes = useMemo(
    () => events
      .filter(isFinishedGame)
      .sort((a, b) => getEventTimestamp(b) - getEventTimestamp(a))
      .map((event) => getMatchOutcome(event, playerTeamNames))
      .filter((outcome): outcome is MatchOutcome => outcome !== null),
    [events, playerTeamNames]
  );
  const winCount = useMemo(() => matchOutcomes.filter((o) => o === 'win').length, [matchOutcomes]);
  const lossCount = useMemo(() => matchOutcomes.filter((o) => o === 'loss').length, [matchOutcomes]);
  const drawCount = useMemo(() => matchOutcomes.filter((o) => o === 'draw').length, [matchOutcomes]);
  const recentOutcomes = useMemo(() => matchOutcomes.slice(0, 8), [matchOutcomes]);

  const monthSessions = useMemo(() => {
    const now = new Date();
    const currentKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const held = events.filter((event) => !isCancelled(event)
      && (event.type === 'training' || event.type === 'match')
      && getEventTimestamp(event) <= now.getTime()
      && getMonthKey(event.startTime) === currentKey).length;
    const marked = attendanceRecords.filter((record) => isCountedAttendanceStatus(record.status)
      && getMonthKey(record.event.startTime) === currentKey);
    return {
      held,
      marked: marked.length,
      attended: marked.filter((record) => isPresentAttendanceStatus(record.status)).length,
    };
  }, [attendanceRecords, events]);

  // „Urmează”: the next sessions of every kind in one list; the next match is
  // added when it falls beyond them, so it is never out of sight.
  const agendaRows = useMemo(() => {
    const merged = [...allUpcomingActivities, ...allUpcomingGames]
      .sort((a, b) => getEventTimestamp(a) - getEventTimestamp(b));
    const rows = merged.slice(0, SECTION_LIMIT);
    const nextMatch = allUpcomingGames[0];
    if (nextMatch && !rows.includes(nextMatch)) rows.push(nextMatch);
    return rows;
  }, [allUpcomingActivities, allUpcomingGames]);
  const upcomingTotal = allUpcomingActivities.length + allUpcomingGames.length;
  const myAnswers = useMyResponses();
  const awaitingAnswer = [...allUpcomingActivities, ...allUpcomingGames]
    .filter((event) => eventTakesResponses(event) && responsesOpen(event.startTime) && !myAnswers.has(event.id)).length;
  const weekSummary = [
    weekTrainingCount ? plural(weekTrainingCount, tr('antrenament'), tr('antrenamente')) : null,
    weekMatchCount ? plural(weekMatchCount, tr('meci'), tr('meciuri')) : null,
    weekCampCount ? plural(weekCampCount, tr('cantonament'), tr('cantonamente')) : null,
  ].filter(Boolean).join(', ');

  const goToSchedule = () => router.push('/schedule' as any);

  return (
    <ScrollView
      className="flex-1 bg-[var(--c-bg)]"
      contentContainerClassName="pb-24"
      showsVerticalScrollIndicator={false}
    >
      <PageContainer>
        <PageHero
          eyebrow={formatToday()}
          title={session?.name?.trim() ? `${getGreeting()}, ${getFirstName(session)}` : getGreeting()}
          // A parent is greeted by their own name, but everything below is the
          // selected child's — say whose.
          subtitle={isParent
            ? (activeChild ? [tr('Pentru {0}', { '0': activeChild.firstName }), ...activeChild.teams].join(' · ') : childless ? tr('Adaugă copilul ca să-i vezi programul') : session?.clubName || '')
            : [session?.clubName, session?.teamName].filter(Boolean).join(' · ') || tr('Spațiul tău de jucător')}
          className="mb-4"
          actions={
            <>
              {PLAYER_FEATURE_FLAGS.teammatesView ? (
                <Button icon="groups" label={isParent ? tr('Echipa copilului') : tr('Echipa mea')} onPress={() => router.push('/team' as any)} className="hidden sm:flex" />
              ) : null}
              <Pressable
                onPress={() => loadData(true)}
                accessibilityRole="button"
                accessibilityLabel={tr('Reîmprospătează')}
                className="ui-press hidden sm:flex h-10 w-10 rounded-[11px] border items-center justify-center"
                style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)' } as any}
              >
                {refreshing ? <ActivityIndicator size="small" color="var(--c-brand-fg)" /> : <MaterialIcons name="refresh" size={18} color="var(--c-ink-soft)" />}
              </Pressable>
            </>
          }
        >
          {childless ? null : <HeroAttendance playerAttendance={playerAttendance} attendanceRate={attendanceRate} />}
        </PageHero>

        {childless ? null : loading ? (
          <View className="gap-4" accessibilityRole="progressbar" accessibilityLabel={tr('Se încarcă panoul')}>
            <Skeleton className="h-[150px] w-full rounded-[16px]" />
            {Array.from({ length: 2 }).map((_, sectionIndex) => (
              <View key={sectionIndex}>
                <View className="mb-4">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-5 w-52 mt-2" />
                </View>
                <View className="gap-2.5">
                  {Array.from({ length: 3 }).map((_, cardIndex) => (
                    <Skeleton key={cardIndex} className="h-[84px] w-full rounded-[14px]" />
                  ))}
                </View>
              </View>
            ))}
          </View>
        ) : error ? (
          <ErrorState
            title={tr('Nu am putut încărca panoul')}
            message={error}
            actionLabel={tr('Reîncearcă')}
            onAction={() => loadData(true)}
          />
        ) : (
          <View className="gap-5">
            {attendanceWarning ? (
              <View className="rounded-[14px] border px-4 py-3 flex-row items-center gap-3" style={{ backgroundColor: 'var(--c-warning-bg)', borderColor: 'var(--c-warning-border)' } as any}>
                <MaterialIcons name="info-outline" size={18} color="var(--c-warning)" />
                <Text className="text-[12px] font-semibold flex-1" style={{ color: 'var(--c-warning-fg)' }}>{attendanceWarning}</Text>
              </View>
            ) : null}

            {/* Announcements (Val 5): only when something is pinned or unread. */}
            <AnnouncementsHomeCard variant="member" role={session?.role} />

            {/* One list of what comes next and one way to the schedule. The
                hero chips, a card carousel and two lists used to show the same
                sessions three times. */}
            <View>
              <SectionHeader
                title={tr('Urmează')}
                subtitle={[
                  weekSummary ? tr('{weekSummary} în următoarele 7 zile', { weekSummary }) : tr('Nimic programat în următoarele 7 zile'),
                  awaitingAnswer ? tr('{0} așteaptă răspuns', { '0': awaitingAnswer }) : null,
                ].filter(Boolean).join(' · ')}
                trailing={(
                  <Button
                    label={upcomingTotal > agendaRows.length ? tr('Tot programul ({upcomingTotal})', { upcomingTotal }) : tr('Tot programul')}
                    icon="calendar-today"
                    onPress={goToSchedule}
                    className="self-start"
                  />
                )}
                isMobile={isMobile}
              />
              {agendaRows.length ? (
                <DenseList label={tr('Urmează')}>
                  {agendaRows.map((event) => (
                    <AgendaRow key={event.id} event={event} isParent={isParent} childFirstName={activeChild?.firstName ?? null} onDetails={() => setSelectedEvent(event)} />
                  ))}
                </DenseList>
              ) : (
                <EmptyState icon="event-busy" compact title={tr('Nimic programat')} message={isParent ? tr('Antrenamentele și meciurile echipei copilului apar aici.') : tr('Antrenamentele și meciurile echipei tale apar aici.')} />
              )}
            </View>

            <PlayerFormStats
              streak={attendanceStreak}
              strip={attendanceStrip}
              trendDelta={attendanceTrend}
              wins={winCount}
              losses={lossCount}
              draws={drawCount}
              recentOutcomes={recentOutcomes}
              monthHeld={monthSessions.held}
              monthMarked={monthSessions.marked}
              monthAttended={monthSessions.attended}
              isMobile={isMobile}
              title={isParent ? tr('Forma copilului') : tr('Forma ta')}
            />

            {gameResults.length ? (
              <View>
                <SectionHeader
                  title={tr('Rezultate')}
                  subtitle={isParent ? tr('Ultimele meciuri încheiate ale echipei copilului.') : tr('Ultimele meciuri încheiate ale echipei tale.')}
                  isMobile={isMobile}
                />
                <View className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 ui-stagger">
                  {gameResults.map((event) => (
                    <ResultCard key={event.id} event={event} outcome={getMatchOutcome(event, playerTeamNames)} />
                  ))}
                </View>
              </View>
            ) : null}

            <View className="w-full xl:max-w-[640px]">
              <TeamStandingsCard teams={standingTeams} onOpenTeam={(id) => router.push(`/team/${id}` as any)} />
            </View>
          </View>
        )}
      </PageContainer>

      <PlayerEventDetailModal event={selectedEvent} isMobile={isMobile} onClose={() => setSelectedEvent(null)} />
    </ScrollView>
  );
}

export default function HomeScreen() {
  const { session } = useSession();

  // Coaches have their own panel at /coach/dashboard. This route used to render
  // it inline; the redirect keeps old links and bookmarks working.
  if (normalizeRole(session?.role) === 'coach') {
    return <Navigate to="/coach/dashboard" replace />;
  }

  return <PlayerHomeScreen />;
}
