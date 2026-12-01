import { useState } from 'react';
import { Pressable, Text, TextInput, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import Button from '../ui/Button';
import { evaluationsApi, type Goal } from '../../services/evaluationsApi';
import { formatDate } from '../../utils/dates';
import { MAX_OPEN_GOALS } from '../../utils/evaluations';
import { tr } from '../../i18n';

const inputStyle = { borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface-2)', color: 'var(--c-ink)' } as any;

/**
 * A player's goals for staff: at most three in progress; „Atins” marks one
 * achieved, the × drops it (families no longer see it). Saves at once.
 */
export default function GoalsEditor({ playerId, goals, onChange, onError }: {
  playerId: number;
  goals: Goal[];
  onChange: (next: Goal[]) => void;
  onError: (message: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [busy, setBusy] = useState<number | 'add' | null>(null);

  const open = goals.filter((goal) => goal.status === 'open');
  const achieved = goals.filter((goal) => goal.status === 'achieved');
  const full = open.length >= MAX_OPEN_GOALS;

  const add = async () => {
    if (title.trim().length < 3) return;
    setBusy('add');
    try {
      const goal = await evaluationsApi.addGoal(playerId, { title: title.trim(), dueDate: dueDate || null });
      onChange([...goals, goal]);
      setTitle('');
      setDueDate('');
    } catch (err) {
      onError(err instanceof Error ? err.message : tr('Nu am putut adăuga obiectivul.'));
    } finally {
      setBusy(null);
    }
  };

  const update = async (goal: Goal, status: Goal['status']) => {
    setBusy(goal.id);
    try {
      const saved = await evaluationsApi.updateGoal(goal.id, { status });
      onChange(status === 'dropped' ? goals.filter((row) => row.id !== goal.id) : goals.map((row) => (row.id === goal.id ? saved : row)));
    } catch (err) {
      onError(err instanceof Error ? err.message : tr('Nu am putut salva obiectivul.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <View className="gap-2.5">
      <View className="flex-row items-baseline justify-between gap-2">
        <Text accessibilityRole="header" className="text-[14px] font-bold" style={{ color: 'var(--c-ink)' }}>{tr('Obiective')}</Text>
        <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('{0} din {1} în lucru', { '0': open.length, '1': MAX_OPEN_GOALS })}</Text>
      </View>

      {open.length || achieved.length ? (
        <View className="rounded-[12px] border [&>*+*]:border-t [&>*+*]:border-t-[color:var(--c-border)]" style={{ borderColor: 'var(--c-border)' } as any}>
          {[...open, ...achieved].map((goal) => (
            <View key={goal.id} className="flex-row items-center gap-2 px-3 py-2 min-h-[48px]">
              <View className="flex-1 min-w-0">
                <Text
                  className="text-[13.5px] font-semibold"
                  style={{ color: goal.status === 'achieved' ? 'var(--c-muted)' : 'var(--c-ink)', textDecorationLine: goal.status === 'achieved' ? 'line-through' : 'none' } as any}
                >
                  {goal.title}
                </Text>
                <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>
                  {goal.status === 'achieved'
                    ? tr('Atins · {0}', { '0': formatDate(goal.achievedAt) })
                    : goal.dueDate ? tr('până pe {0}', { '0': formatDate(goal.dueDate) }) : tr('fără termen')}
                </Text>
              </View>
              {goal.status === 'open' ? (
                <Button size="sm" icon="check" label={tr('Atins')} loading={busy === goal.id} onPress={() => void update(goal, 'achieved')} accessibilityLabel={tr('Marchează atins: {0}', { '0': goal.title })} />
              ) : (
                <Button size="sm" variant="ghost" label={tr('Redeschide')} disabled={full} loading={busy === goal.id} onPress={() => void update(goal, 'open')} accessibilityLabel={tr('Redeschide: {0}', { '0': goal.title })} />
              )}
              <Pressable
                onPress={() => void update(goal, 'dropped')}
                disabled={busy != null}
                accessibilityRole="button"
                accessibilityLabel={tr('Renunță la obiectiv: {0}', { '0': goal.title })}
                className="ui-press w-10 h-10 rounded-[10px] items-center justify-center"
              >
                <MaterialIcons name="close" size={18} color="var(--c-muted)" />
              </Pressable>
            </View>
          ))}
        </View>
      ) : (
        <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Niciun obiectiv încă. Unul–trei, concrete, pe care familia le poate urmări.')}</Text>
      )}

      {full ? (
        <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Sunt deja {0} obiective în lucru. Bifează sau renunță la unul ca să adaugi altul.', { '0': MAX_OPEN_GOALS })}</Text>
      ) : (
        <View className="flex-row flex-wrap items-center gap-2">
          <TextInput
            value={title}
            onChangeText={(value: string) => setTitle(value.slice(0, 140))}
            onSubmitEditing={() => void add()}
            accessibilityLabel={tr('Obiectiv nou')}
            placeholder={tr('ex. 20 de aruncări libere pe zi')}
            placeholderTextColor="var(--c-faint)"
            className="flex-1 min-w-[200px] h-11 rounded-[10px] border px-3 text-[14px] outline-none"
            style={inputStyle}
          />
          <input
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
            aria-label={tr('Termen (opțional)')}
            className="native-field w-[160px] h-11 rounded-[11px] border px-3 text-[14px] font-medium"
            style={inputStyle}
          />
          <Button icon="add" label={tr('Adaugă')} disabled={title.trim().length < 3} loading={busy === 'add'} onPress={() => void add()} />
        </View>
      )}
    </View>
  );
}
