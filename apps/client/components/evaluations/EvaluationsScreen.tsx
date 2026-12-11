import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { useSession } from '../../context/AuthContext';
import { useHeader } from '../HeaderContext';
import PageContainer from '../ui/PageContainer';
import PageHero from '../admin/PageHero';
import Button from '../ui/Button';
import ConfirmDialog from '../ui/ConfirmDialog';
import SelectField from '../ui/SelectField';
import { DenseList, DenseRow } from '../ui/DenseList';
import { Skeleton } from '../ui/Skeleton';
import { EmptyState, ErrorState } from '../ui/ScreenState';
import { ToastHost, useToasts } from '../ui/Toast';
import { useResponsive } from '../../hooks/useResponsive';
import { evaluationsApi, type Goal, type Scores, type SquadPlayer, type TeamSheet } from '../../services/evaluationsApi';
import { formatDate } from '../../utils/dates';
import { loadFailureMessage } from '../../utils/errorMessages';
import { SUMMARY_MAX, periodFor, ratedCount, sheetState, sheetStateLabel, type SheetState } from '../../utils/evaluations';
import { normalizeRole } from '../../utils/authSession';
import { plural } from '../../utils/plural';
import { LevelPicker } from './LevelPicker';
import GoalsEditor from './GoalsEditor';
import CriteriaDialog from './CriteriaDialog';
import { tr } from '../../i18n';

/**
 * „Fișe de evoluție” for staff — /coach/evaluations and /admin/evaluations.
 * Pick a team and a period; the squad with where each sheet stands; one
 * player's sheet at a time (beside the list on desktop, on its own on a
 * phone): a level per criterion, the last published level as a hint, a short
 * message for the family and the goals. Sheets save themselves as drafts;
 * „Publică” sends the rated ones to the families at once.
 */

const SAVE_DELAY_MS = 800;
const NEW_PERIOD = '__new__';

type Draft = { scores: Scores; summary: string };
type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const STATE_TONE: Record<SheetState, { fg: string; bg: string }> = {
  published: { fg: 'var(--c-success-fg)', bg: 'var(--c-success-bg)' },
  draft: { fg: 'var(--c-warning-fg)', bg: 'var(--c-warning-bg)' },
  empty: { fg: 'var(--c-muted)', bg: 'var(--c-surface-2)' },
};

function StateTag({ state }: { state: SheetState }) {
  const tone = STATE_TONE[state];
  return (
    <View className="rounded-[6px] px-2 py-0.5 shrink-0" style={{ backgroundColor: tone.bg }}>
      <Text className="text-[12px] font-semibold" style={{ color: tone.fg }}>{sheetStateLabel(state)}</Text>
    </View>
  );
}

function SheetEditor({ sheet, player, period, onSaved, onGoals, onNext, onBack, nextName, showToast }: {
  sheet: TeamSheet;
  player: SquadPlayer;
  period: string;
  onSaved: (playerId: number, evaluation: NonNullable<SquadPlayer['evaluation']>) => void;
  onGoals: (playerId: number, goals: Goal[]) => void;
  onNext?: () => void;
  onBack?: () => void;
  nextName?: string;
  showToast: (message: string, ok: boolean) => void;
}) {
  const [draft, setDraft] = useState<Draft>({ scores: player.evaluation?.scores ?? {}, summary: player.evaluation?.summary ?? '' });
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Draft | null>(null);

  const flush = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    setSaveState('saving');
    try {
      const saved = await evaluationsApi.save(sheet.team.id, player.id, { period, scores: next.scores, summary: next.summary });
      onSaved(player.id, saved);
      setSaveState('saved');
    } catch (err) {
      pending.current = pending.current ?? next;
      setSaveState('error');
      showToast(err instanceof Error ? err.message : tr('Nu am putut salva fișa.'), false);
    }
  }, [sheet.team.id, player.id, period, onSaved, showToast]);

  // Leaving the player (or the page) saves what is pending.
  useEffect(() => () => { void flush(); }, [flush]);

  const change = (next: Draft) => {
    setDraft(next);
    pending.current = next;
    setSaveState('idle');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, SAVE_DELAY_MS);
  };

  const criterionIds = sheet.criteria.map((item) => item.id);
  const rated = ratedCount(draft.scores, criterionIds);
  const published = player.evaluation?.status === 'published';
  const saveLabel = saveState === 'saving' ? tr('Se salvează…') : saveState === 'saved' ? tr('Salvat') : saveState === 'error' ? tr('Nesalvat') : '';

  return (
    <View className="gap-4">
      {onBack ? (
        <Pressable onPress={onBack} accessibilityRole="button" className="ui-press flex-row items-center gap-1 self-start min-h-[44px] -ml-1 pr-2">
          <MaterialIcons name="chevron-left" size={22} color="var(--c-ink-soft)" />
          <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-ink-soft)' }}>{tr('Lista echipei')}</Text>
        </Pressable>
      ) : null}

      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1 min-w-0 gap-0.5">
          <Text accessibilityRole="header" aria-level={2} className="text-[18px] font-bold" style={{ color: 'var(--c-ink)' }}>
            {player.number != null ? `${player.name} · #${player.number}` : player.name}
          </Text>
          <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>
            {player.previous
              ? tr('Evaluarea trecută: {0}', { '0': player.previous.period })
              : tr('Prima evaluare')}
            {published ? ` · ${tr('publicată; modificările se văd imediat la familie')}` : ''}
          </Text>
        </View>
        <View className="flex-row items-center gap-1 min-h-[24px]" accessibilityLiveRegion="polite">
          {saveState === 'saved' ? <MaterialIcons name="check" size={14} color="var(--c-success-fg)" /> : null}
          <Text className="t-meta" style={{ color: saveState === 'error' ? 'var(--c-danger-fg)' : 'var(--c-muted)' }}>{saveLabel}</Text>
        </View>
      </View>

      <View className="gap-3.5">
        {sheet.criteria.map((criterion) => (
          <LevelPicker
            key={criterion.id}
            label={criterion.label}
            value={draft.scores[String(criterion.id)] ?? null}
            previous={player.previous?.scores[String(criterion.id)] ?? null}
            onChange={(level) => {
              const scores = { ...draft.scores };
              if (level) scores[String(criterion.id)] = level;
              else delete scores[String(criterion.id)];
              change({ ...draft, scores });
            }}
          />
        ))}
        <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('{0} din {1} criterii notate', { '0': rated, '1': criterionIds.length })}</Text>
      </View>

      <View className="gap-1.5">
        <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-ink)' }}>{tr('Mesaj pentru jucător și familie')}</Text>
        <TextInput
          value={draft.summary}
          onChangeText={(value: string) => change({ ...draft, summary: value.slice(0, SUMMARY_MAX) })}
          onBlur={() => void flush()}
          accessibilityLabel={tr('Mesaj pentru jucător și familie')}
          placeholder={tr('ex. Mult mai sigur pe mâna stângă. Următorul pas: aruncarea din oprire.')}
          placeholderTextColor="var(--c-faint)"
          maxLength={SUMMARY_MAX}
          multiline
          className="w-full min-h-[76px] max-h-[200px] rounded-[11px] border px-3 py-2.5 text-[14px] font-medium outline-none"
          style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface-2)', color: 'var(--c-ink)', resize: 'none', fieldSizing: 'content', lineHeight: '20px' }}
        />
        <Text className="t-meta" style={{ color: 'var(--c-faint)' }}>
          {tr('Fără date medicale. Familia nu vede media echipei.')}
          {draft.summary.length > SUMMARY_MAX - 100 ? ` ${tr('{0}/{1} caractere', { '0': draft.summary.length, '1': SUMMARY_MAX })}` : ''}
        </Text>
      </View>

      <View className="h-px" style={{ backgroundColor: 'var(--c-border)' }} />

      <GoalsEditor
        playerId={player.id}
        goals={player.goals}
        onChange={(goals) => onGoals(player.id, goals)}
        onError={(message) => showToast(message, false)}
      />

      {onNext ? (
        <View className="flex-row justify-end pt-1">
          <Button
            variant="primary"
            label={nextName ? tr('Următorul: {0}', { '0': nextName }) : tr('Următorul jucător')}
            icon="arrow-forward"
            onPress={() => { void flush(); onNext(); }}
          />
        </View>
      ) : null}
    </View>
  );
}

export default function EvaluationsScreen() {
  const { session } = useSession();
  const role = normalizeRole(session?.role);
  const isAdmin = role === 'admin' || role === 'superadmin';
  const { setHeaderActions, setMobileFab } = useHeader();
  const { isDesktop } = useResponsive();
  const { toasts, showToast, dismissToast } = useToasts();

  const [teams, setTeams] = useState<Array<{ id: number; name: string }> | null>(null);
  const [periods, setPeriods] = useState<string[]>([]);
  const [teamId, setTeamId] = useState<number | null>(null);
  const [period, setPeriod] = useState(() => periodFor(new Date()));
  const [newPeriod, setNewPeriod] = useState<string | null>(null);
  // Keyboard: closing the new-period field or publishing puts focus back on
  // the control it came from, not on the page (whose next Tab restarted at
  // „Sari la conținut” and the whole menu).
  const controlsRef = useRef<HTMLElement | null>(null);
  const summaryRef = useRef<HTMLElement | null>(null);
  const refocus = (box: { current: HTMLElement | null }, selector: string) => {
    setTimeout(() => (box.current?.querySelector(selector) as HTMLElement | null)?.focus(), 0);
  };
  const closeNewPeriod = (value?: string) => {
    if (value) setPeriod(value);
    setNewPeriod(null);
    refocus(controlsRef, 'select');
  };
  const [sheet, setSheet] = useState<TeamSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [editingCriteria, setEditingCriteria] = useState(false);

  useEffect(() => {
    setHeaderActions(null);
    setMobileFab(null);
    return () => { setHeaderActions(null); setMobileFab(null); };
  }, [setHeaderActions, setMobileFab]);

  const loadTeams = useCallback(async () => {
    try {
      setError(null);
      const data = await evaluationsApi.teams();
      setTeams(data.teams);
      setPeriods(data.periods);
      if (data.periods.length) setPeriod((current) => (data.periods.includes(current) ? current : data.periods[0]));
      setTeamId((current) => (current != null && data.teams.some((team) => team.id === current) ? current : data.teams[0]?.id ?? null));
    } catch (err) {
      setError(loadFailureMessage(err));
    }
  }, []);

  useEffect(() => { void loadTeams(); }, [loadTeams]);

  const loadSheet = useCallback(async () => {
    if (teamId == null) return;
    try {
      setError(null);
      setSheet(await evaluationsApi.team(teamId, period));
    } catch (err) {
      setError(loadFailureMessage(err));
    }
  }, [teamId, period]);

  useEffect(() => { setSheet(null); setSelectedId(null); void loadSheet(); }, [loadSheet]);

  // Desktop: the first player opens beside the list.
  useEffect(() => {
    if (isDesktop && sheet && selectedId == null && sheet.players.length) setSelectedId(sheet.players[0].id);
  }, [isDesktop, sheet, selectedId]);

  const toast = useCallback((message: string, ok: boolean) => showToast({ variant: ok ? 'success' : 'error', message }), [showToast]);

  const patchPlayer = useCallback((playerId: number, changes: Partial<SquadPlayer>) => {
    setSheet((current) => current && { ...current, players: current.players.map((row) => (row.id === playerId ? { ...row, ...changes } : row)) });
  }, []);
  const onSaved = useCallback((playerId: number, evaluation: NonNullable<SquadPlayer['evaluation']>) => patchPlayer(playerId, { evaluation }), [patchPlayer]);
  const onGoals = useCallback((playerId: number, goals: Goal[]) => patchPlayer(playerId, { goals }), [patchPlayer]);

  const criterionIds = useMemo(() => sheet?.criteria.map((item) => item.id) ?? [], [sheet]);
  const states = useMemo(() => new Map(sheet?.players.map((row) => [row.id, sheetState(row.evaluation, criterionIds)]) ?? []), [sheet, criterionIds]);
  const counts = useMemo(() => {
    const values = Array.from(states.values());
    return { published: values.filter((s) => s === 'published').length, draft: values.filter((s) => s === 'draft').length };
  }, [states]);

  const publish = async () => {
    if (teamId == null) return;
    setPublishing(true);
    try {
      const result = await evaluationsApi.publish(teamId, period);
      toast(tr('Am publicat {0}. Familiile au primit o notificare.', { '0': plural(result.published, tr('fișă'), tr('fișe')) }), true);
      await loadSheet();
      // The button turns into „Nimic de publicat” (disabled): the count says what changed.
      refocus(summaryRef, '[data-publish-count]');
    } catch (err) {
      toast(err instanceof Error ? err.message : tr('Nu am putut publica fișele.'), false);
    } finally {
      setPublishing(false);
      setConfirmPublish(false);
    }
  };

  const periodOptions = [
    ...Array.from(new Set([period, ...periods])).map((value) => ({ key: value, label: value })),
    { key: NEW_PERIOD, label: tr('Altă perioadă…') },
  ];

  const selectedIndex = sheet ? sheet.players.findIndex((row) => row.id === selectedId) : -1;
  const selected = selectedIndex >= 0 && sheet ? sheet.players[selectedIndex] : null;
  const next = sheet && selectedIndex >= 0 ? sheet.players[selectedIndex + 1] : undefined;

  const editor = sheet && selected ? (
    <SheetEditor
      key={`${selected.id}:${period}`}
      sheet={sheet}
      player={selected}
      period={period}
      onSaved={onSaved}
      onGoals={onGoals}
      onNext={next ? () => setSelectedId(next.id) : undefined}
      nextName={next?.name}
      onBack={isDesktop ? undefined : () => setSelectedId(null)}
      showToast={toast}
    />
  ) : null;

  const controls = teams && teams.length ? (
    <View ref={controlsRef} className="flex-row flex-wrap items-center gap-2 mb-3">
      {teams.length > 1 ? (
        <SelectField
          label={tr('Echipa')}
          icon="groups"
          value={String(teamId ?? '')}
          onChange={(value) => setTeamId(Number(value))}
          options={teams.map((team) => ({ key: String(team.id), label: team.name }))}
          className="min-w-[160px]"
        />
      ) : null}
      {newPeriod != null ? (
        <View className="flex-row items-center gap-2">
          <TextInput
            value={newPeriod}
            onChangeText={(value: string) => setNewPeriod(value.slice(0, 40))}
            onSubmitEditing={() => { if (newPeriod.trim().length >= 2) closeNewPeriod(newPeriod.trim()); }}
            onKeyDown={(event: { key: string }) => { if (event.key === 'Escape') closeNewPeriod(); }}
            accessibilityLabel={tr('Perioada nouă')}
            placeholder={tr('ex. Primăvară 2027')}
            placeholderTextColor="var(--c-faint)"
            autoFocus
            className="h-11 w-[180px] rounded-[10px] border px-3 text-[14px] outline-none"
            style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface)', color: 'var(--c-ink)' }}
          />
          <Button label={tr('Folosește')} disabled={newPeriod.trim().length < 2} onPress={() => closeNewPeriod(newPeriod.trim())} />
          <Button variant="ghost" label={tr('Renunță')} onPress={() => closeNewPeriod()} />
        </View>
      ) : (
        <SelectField
          label={tr('Perioada')}
          icon="event"
          value={period}
          onChange={(value) => (value === NEW_PERIOD ? setNewPeriod('') : setPeriod(value))}
          options={periodOptions}
          className="min-w-[170px]"
        />
      )}
    </View>
  ) : null;

  const list = sheet ? (
    sheet.players.length ? (
      <DenseList label={tr('Jucătorii echipei')}>
        {sheet.players.map((row) => {
          const state = states.get(row.id) ?? 'empty';
          const isSelected = isDesktop && row.id === selectedId;
          return (
            <DenseRow key={row.id} selected={isSelected}>
              <Pressable
                onPress={() => setSelectedId(row.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={`${row.name}, ${sheetStateLabel(state)}`}
                className="ui-press flex-1 min-w-0 flex-row items-center gap-3 -mx-3 -my-2.5 px-3 py-2.5 min-h-[56px]"
              >
                <View className="flex-1 min-w-0">
                  <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-ink)' }} numberOfLines={1}>
                    {row.number != null ? `${row.name} · #${row.number}` : row.name}
                  </Text>
                  <Text className="t-meta" style={{ color: 'var(--c-muted)' }} numberOfLines={1}>
                    {row.evaluation?.status === 'published' && row.evaluation.publishedAt
                      ? tr('publicată pe {0}', { '0': formatDate(row.evaluation.publishedAt) })
                      : tr('{0} din {1} criterii', { '0': ratedCount(row.evaluation?.scores, criterionIds), '1': criterionIds.length })}
                  </Text>
                </View>
                <StateTag state={state} />
                {!isDesktop ? <MaterialIcons name="chevron-right" size={20} color="var(--c-faint)" /> : null}
              </Pressable>
            </DenseRow>
          );
        })}
      </DenseList>
    ) : (
      <EmptyState compact icon="groups" title={tr('Echipa nu are jucători')} message={tr('Adaugă jucători în lot, apoi completează fișele aici.')} />
    )
  ) : (
    <View className="gap-2" accessibilityRole="progressbar" accessibilityLabel={tr('Se încarcă fișele')}>
      {[0, 1, 2, 3].map((key) => <Skeleton key={key} className="h-[56px] w-full rounded-[12px]" />)}
    </View>
  );

  const summary = sheet && sheet.players.length ? (
    <View ref={summaryRef} className="flex-row flex-wrap items-center justify-between gap-3 mb-3">
      <Text className="text-[13.5px] font-medium outline-none" style={{ color: 'var(--c-ink-soft)' }} tabIndex={-1} data-publish-count>
        {tr('Publicate: {0} · Ciorne: {1} · {2}', { '0': counts.published, '1': counts.draft, '2': plural(sheet.players.length, tr('jucător'), tr('jucători')) })}
      </Text>
      <Button
        variant="primary"
        icon="send"
        label={counts.draft ? tr('Publică {0}', { '0': plural(counts.draft, tr('fișă'), tr('fișe')) }) : tr('Nimic de publicat')}
        disabled={!counts.draft}
        onPress={() => setConfirmPublish(true)}
      />
    </View>
  ) : null;

  const showEditorOnly = !isDesktop && selected != null;

  let body;
  if (error) {
    body = <ErrorState title={tr('Nu am putut încărca fișele')} message={error} actionLabel={tr('Reîncearcă')} onAction={() => { void loadTeams(); void loadSheet(); }} />;
  } else if (teams && !teams.length) {
    body = (
      <EmptyState
        icon="trending-up"
        title={isAdmin ? tr('Nicio echipă activă') : tr('Nu antrenezi încă o echipă')}
        message={isAdmin ? tr('Creează o echipă în Clubul meu, apoi completează fișele aici.') : tr('Poți completa fișe după ce ești antrenorul unei echipe.')}
      />
    );
  } else if (showEditorOnly) {
    body = (
      <View className="rounded-[16px] border p-4" style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' }}>
        {editor}
      </View>
    );
  } else {
    body = (
      <>
        {controls}
        {summary}
        {isDesktop ? (
          <View className="flex-row gap-5 items-start">
            <View className="w-[360px] shrink-0">{list}</View>
            <View
              className="flex-1 min-w-0 rounded-[16px] border p-6 sticky top-4"
              style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' }}
            >
              {editor ?? <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Alege un jucător din listă.')}</Text>}
            </View>
          </View>
        ) : list}
      </>
    );
  }

  return (
    <View className="flex-1" style={{ backgroundColor: 'var(--c-bg)' }}>
      <ScrollView className="flex-1" contentContainerClassName="pb-32" showsVerticalScrollIndicator={false}>
        <PageContainer>
          {showEditorOnly ? null : (
            <PageHero
              variant="plain"
              eyebrow={tr('Evoluție')}
              title={tr('Fișe de evoluție')}
              subtitle={tr('Un nivel pe fiecare criteriu și 1–3 obiective. Familia vede fișa după ce o publici.')}
              actions={isAdmin ? <Button icon="tune" label={tr('Criterii')} onPress={() => setEditingCriteria(true)} /> : undefined}
            />
          )}
          {body}
        </PageContainer>
      </ScrollView>

      <ConfirmDialog
        visible={confirmPublish}
        icon="send"
        title={tr('Publici {0}?', { '0': plural(counts.draft, tr('fișă'), tr('fișe')) })}
        message={tr('Jucătorii și părinții lor le văd în „Evoluție” și primesc o notificare. Fișele fără niciun nivel rămân ciorne.')}
        confirmLabel={tr('Publică')}
        cancelLabel={tr('Renunță')}
        loading={publishing}
        onConfirm={() => void publish()}
        onCancel={() => setConfirmPublish(false)}
      />
      {isAdmin ? (
        <CriteriaDialog
          visible={editingCriteria}
          onClose={() => setEditingCriteria(false)}
          onSaved={() => { setEditingCriteria(false); toast(tr('Criteriile au fost salvate.'), true); void loadSheet(); }}
        />
      ) : null}
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </View>
  );
}
