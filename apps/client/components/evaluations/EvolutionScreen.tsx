import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { useSession } from '../../context/AuthContext';
import { useHeader } from '../HeaderContext';
import PageContainer from '../ui/PageContainer';
import PageHero from '../admin/PageHero';
import SelectField from '../ui/SelectField';
import { DenseList, DenseRow } from '../ui/DenseList';
import { Skeleton } from '../ui/Skeleton';
import { EmptyState, ErrorState } from '../ui/ScreenState';
import { evaluationsApi, type MyEvolution } from '../../services/evaluationsApi';
import { formatDate } from '../../utils/dates';
import { loadFailureMessage } from '../../utils/errorMessages';
import { levelLabel, trend } from '../../utils/evaluations';
import { normalizeRole } from '../../utils/authSession';
import { LevelBars } from './LevelPicker';
import { tr } from '../../i18n';

/**
 * „Evoluție” (player, parent): the published sheet — a named level per
 * criterion with ↑ where it grew since the last one, the coach's message —
 * and the goals. Earlier periods from a picker. No team average, no ranking.
 */

const card = { backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' } as any;

export default function EvolutionScreen() {
  const { session } = useSession();
  const isParent = normalizeRole(session?.role) === 'parent';
  const { setHeaderActions, setMobileFab } = useHeader();
  const [data, setData] = useState<MyEvolution | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);

  useEffect(() => {
    setHeaderActions(null);
    setMobileFab(null);
    return () => { setHeaderActions(null); setMobileFab(null); };
  }, [setHeaderActions, setMobileFab]);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await evaluationsApi.mine());
    } catch (err) {
      setError(loadFailureMessage(err));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const evaluations = data?.evaluations ?? [];
  const index = Math.max(0, chosen ? evaluations.findIndex((item) => String(item.id) === chosen) : 0);
  const current = evaluations[index] ?? null;
  const previous = evaluations[index + 1] ?? null;

  // The criteria this sheet was rated on, in the club's order (archived ones included).
  const rows = useMemo(() => {
    if (!data || !current) return [];
    return data.criteria
      .filter((criterion) => current.scores[String(criterion.id)] != null)
      .map((criterion) => {
        const level = current.scores[String(criterion.id)];
        const before = previous?.scores[String(criterion.id)];
        return { id: criterion.id, label: criterion.label, level, direction: trend(level, before) };
      });
  }, [data, current, previous]);

  const open = data?.goals.filter((goal) => goal.status === 'open') ?? [];
  const achieved = data?.goals.filter((goal) => goal.status === 'achieved') ?? [];

  let body;
  if (error) {
    body = <ErrorState title={tr('Nu am putut încărca evoluția')} message={error} actionLabel={tr('Reîncearcă')} onAction={load} />;
  } else if (!data) {
    body = (
      <View className="gap-3" accessibilityRole="progressbar" accessibilityLabel={tr('Se încarcă evoluția')}>
        <Skeleton className="h-[260px] w-full rounded-[16px]" />
        <Skeleton className="h-[120px] w-full rounded-[16px]" />
      </View>
    );
  } else if (!current && !data.goals.length) {
    body = (
      <EmptyState
        icon="trending-up"
        title={tr('Nicio fișă publicată încă')}
        message={isParent
          ? tr('Antrenorul completează fișa de 2–3 ori pe sezon. Când o publică, o vezi aici, cu obiectivele.')
          : tr('Antrenorul completează fișa ta de 2–3 ori pe sezon. Când o publică, o vezi aici, cu obiectivele tale.')}
      />
    );
  } else {
    body = (
      <View className="gap-4 lg:flex-row lg:items-start">
        {current ? (
          <View className="flex-1 min-w-0 rounded-[16px] border p-4 lg:p-5 gap-4" style={card}>
            <View className="flex-row flex-wrap items-start justify-between gap-3">
              <View className="flex-1 min-w-[180px] gap-0.5">
                <Text accessibilityRole="header" aria-level={2} className="text-[17px] font-bold" style={{ color: 'var(--c-ink)' }}>
                  {tr('Evaluarea „{0}”', { '0': current.period })}
                </Text>
                <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>
                  {[current.teamName, current.publishedAt ? tr('publicată pe {0}', { '0': formatDate(current.publishedAt) }) : null].filter(Boolean).join(' · ')}
                </Text>
              </View>
              {evaluations.length > 1 ? (
                <SelectField
                  label={tr('Perioada')}
                  value={String(current.id)}
                  onChange={setChosen}
                  options={evaluations.map((item) => ({ key: String(item.id), label: item.period }))}
                  className="min-w-[160px]"
                />
              ) : null}
            </View>

            <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>
              {tr('Niveluri: Început · În lucru · Sigur · Model')}
              {previous ? ` · ${tr('↑ față de „{0}”', { '0': previous.period })}` : ''}
            </Text>

            <View className="rounded-[12px] border [&>*+*]:border-t [&>*+*]:border-t-[color:var(--c-border)]" style={{ borderColor: 'var(--c-border)' } as any} accessibilityRole={'list' as any} accessibilityLabel={tr('Niveluri pe criterii')}>
              {rows.map((row) => (
                <View
                  key={row.id}
                  accessibilityRole={'listitem' as any}
                  accessibilityLabel={`${row.label}: ${levelLabel(row.level)}${row.direction === 'up' ? `, ${tr('în creștere')}` : ''}`}
                  className="flex-row items-center gap-3 px-3 py-2.5 min-h-[48px]"
                >
                  <Text className="flex-1 min-w-0 text-[14px] font-semibold" style={{ color: 'var(--c-ink)' }}>{row.label}</Text>
                  {row.direction === 'up' ? <MaterialIcons name="arrow-upward" size={16} color="var(--c-success-fg)" /> : <View className="w-4" />}
                  <LevelBars value={row.level} />
                </View>
              ))}
            </View>

            {current.summary ? (
              <View className="rounded-[12px] px-4 py-3 gap-1" style={{ backgroundColor: 'var(--c-surface-2)' }}>
                <Text className="text-[14.5px] leading-6" style={{ color: 'var(--c-ink)', whiteSpace: 'pre-wrap' } as any}>{`„${current.summary}”`}</Text>
                <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{current.coachName ? `— ${current.coachName}` : tr('— antrenorul')}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        <View className="lg:w-[340px] shrink-0 rounded-[16px] border p-4 lg:p-5 gap-3" style={card}>
          <View className="flex-row items-baseline justify-between gap-2">
            <Text accessibilityRole="header" aria-level={2} className="text-[16px] font-bold" style={{ color: 'var(--c-ink)' }}>{tr('Obiective')}</Text>
            {open.length ? <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('{0} în lucru', { '0': open.length })}</Text> : null}
          </View>
          {open.length || achieved.length ? (
            <DenseList label={tr('Obiective')}>
              {[...open, ...achieved].map((goal) => (
                <DenseRow key={goal.id}>
                  <MaterialIcons
                    name={goal.status === 'achieved' ? 'check-circle' : 'flag'}
                    size={18}
                    color={goal.status === 'achieved' ? 'var(--c-success-fg)' : 'var(--c-brand-fg)'}
                  />
                  <View className="flex-1 min-w-0">
                    <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-ink)' }}>{goal.title}</Text>
                    <Text className="t-meta" style={{ color: goal.status === 'achieved' ? 'var(--c-success-fg)' : 'var(--c-muted)' }}>
                      {goal.status === 'achieved'
                        ? tr('Atins · bifat de antrenor pe {0}', { '0': formatDate(goal.achievedAt) })
                        : goal.dueDate ? tr('În lucru · până pe {0}', { '0': formatDate(goal.dueDate) }) : tr('În lucru')}
                    </Text>
                  </View>
                </DenseRow>
              ))}
            </DenseList>
          ) : (
            <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Antrenorul nu a stabilit încă obiective.')}</Text>
          )}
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
            eyebrow={tr('Evoluție')}
            title={isParent && data?.player ? data.player.name : tr('Evoluția mea')}
            subtitle={tr('Ce lucrează acum și cum a crescut de la o evaluare la alta.')}
          />
          {body}
        </PageContainer>
      </ScrollView>
    </View>
  );
}
