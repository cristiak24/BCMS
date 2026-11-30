import { useEffect, useState } from 'react';
import { Pressable, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import Button from '../ui/Button';
import { clubAdminApi } from '../../services/clubAdminApi';
import { financeApi } from '../../services/financeApi';
import { eventsApi } from '../../services/eventsApi';

/**
 * „Pornește clubul”: the five things a new club needs before the home page means
 * anything. Each step ticks itself from the club's data, on every device the
 * same way; the card goes away once all five are done, or for good when the
 * admin hides it („Ascunde lista”: a club without a fee, or one that started
 * before the card existed). Audit 2026-11-29 P2-5: no per-device „started”
 * flag any more, and a step ticks only when it is really done (an account, a
 * player), not when a code merely exists.
 */

type StepKey = 'team' | 'coach' | 'players' | 'fee' | 'training';

type Step = { key: StepKey; title: string; detail: string; action: string; href: string };

const STEPS: Step[] = [
  { key: 'team', title: 'Creează prima echipă', detail: 'Manual sau importată din FRB.', action: 'Creează echipa', href: '/admin/my-club-admin' },
  { key: 'coach', title: 'Invită un antrenor', detail: 'Primește un link sau un cod. Echipa i-o alegi apoi din Clubul meu.', action: 'Invită', href: '/admin/manage-access?invita=1' },
  { key: 'players', title: 'Adaugă jucători', detail: 'Îi adaugi tu sau le trimiți codul echipei.', action: 'Adaugă jucători', href: '/admin/roster' },
  { key: 'fee', title: 'Stabilește cotizația', detail: 'Suma lunară și ziua scadenței.', action: 'Deschide setările', href: '/admin/finance?tab=setari' },
  { key: 'training', title: 'Programează primul antrenament', detail: 'Apare în calendarul echipei și al părinților.', action: 'Deschide Program', href: '/admin/schedule' },
];

const storage = () => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};
const read = (key: string) => {
  try { return storage()?.getItem(key) ?? null; } catch { return null; }
};
const write = (key: string, value: string) => {
  try { storage()?.setItem(key, value); } catch { /* private mode: the card simply re-checks */ }
};

export default function ClubSetupCard({
  clubKey,
  teamCount,
  playerCount,
  onNavigate,
  onActiveChange,
}: {
  /** Club id (or name) — the done/started flags are per club. */
  clubKey: string;
  teamCount: number;
  playerCount: number;
  onNavigate: (href: string) => void;
  /** Whether the checklist is on screen (the home page then demotes its own primary button). */
  onActiveChange?: (active: boolean) => void;
}) {
  // „done” caches a finished checklist (saves the four requests); „hidden” is the admin's choice.
  const doneKey = `bcms.setup.done.${clubKey}`;
  const hiddenKey = `bcms.setup.hidden.${clubKey}`;
  const [done, setDone] = useState<Partial<Record<StepKey, boolean>> | null>(null);
  const [hidden, setHidden] = useState(() => read(doneKey) === '1' || read(hiddenKey) === '1');
  const active = !hidden;
  const shown = active && done != null && !Object.values(done).every(Boolean);

  useEffect(() => {
    onActiveChange?.(shown);
    return () => onActiveChange?.(false);
  }, [shown, onActiveChange]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    // A training from the last 30 days or the next 90 is enough to tick the
    // step; a two-year window downloaded every event on each home visit.
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30).toISOString();
    const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 90).toISOString();
    Promise.allSettled([
      clubAdminApi.listAccounts(),
      financeApi.getSettings(),
      eventsApi.getEvents({ start: from, end: to, type: 'training' }),
    ]).then(([accounts, settings, events]) => {
      if (cancelled) return;
      // A coach who has an account in the club (an unused code isn't a coach yet).
      const coach = accounts.status === 'fulfilled'
        && accounts.value.users.some((u) => u.role === 'coach' && (u.status ?? 'active') === 'active');
      const players = playerCount > 0;
      const fee = settings.status === 'fulfilled' && Number(settings.value.monthlyPlayerFee) > 0;
      const training = events.status === 'fulfilled' && events.value.some((e) => e.status !== 'cancelled' && e.type === 'training');
      const next = { team: teamCount > 0, coach, players, fee, training };
      setDone(next);
      if (Object.values(next).every(Boolean)) {
        write(doneKey, '1');
        setHidden(true);
      }
    });
    return () => { cancelled = true; };
  }, [active, teamCount, playerCount, doneKey]);

  if (!shown || !done) return null;
  const count = STEPS.filter((s) => done[s.key]).length;
  const nextStep = STEPS.find((s) => !done[s.key]);

  return (
    <View className="ui-rise rounded-[14px] border overflow-hidden" style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' } as any}>
      <View className="flex-row items-center gap-3 px-4 md:px-5 py-3" style={{ borderBottomWidth: 1, borderBottomColor: 'var(--c-border-soft)' } as any}>
        <MaterialIcons name="flag" size={18} color="var(--c-muted)" />
        <View className="flex-1 min-w-0">
          <Text accessibilityRole="header" aria-level={2} className="f-display text-[15px] font-bold" style={{ color: 'var(--c-ink)', letterSpacing: '-0.015em' } as any}>Pornește clubul</Text>
          <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{count} din 5 pași · lista dispare când sunt gata toți</Text>
        </View>
        <Pressable
          onPress={() => { write(hiddenKey, '1'); setHidden(true); }}
          accessibilityRole="button"
          accessibilityLabel="Ascunde lista Pornește clubul"
          className="ui-press hit-44 shrink-0 rounded-[8px] px-2 py-1"
        >
          <Text className="text-[12.5px] font-semibold" style={{ color: 'var(--c-muted)' }}>Ascunde lista</Text>
        </Pressable>
      </View>
      <View className="h-1" style={{ backgroundColor: 'var(--c-surface-3)' }}>
        <View className="ui-bar h-full" style={{ width: `${(count / 5) * 100}%`, backgroundColor: 'var(--c-success-fg)' }} />
      </View>
      <View accessibilityRole={'list' as never}>
        {STEPS.map((step, index) => {
          const ok = Boolean(done[step.key]);
          const isNext = step === nextStep;
          return (
            <View
              key={step.key}
              accessibilityRole={'listitem' as never}
              className={`flex-row flex-wrap items-center gap-x-3 gap-y-2 px-4 md:px-5 py-3 ${index > 0 ? 'border-t' : ''}`}
              style={{ borderColor: 'var(--c-border-soft)' } as any}
            >
              <View
                className="w-6 h-6 rounded-full items-center justify-center shrink-0"
                style={ok ? { backgroundColor: 'var(--c-success-bg)' } : { borderWidth: 1.5, borderColor: 'var(--c-border)' } as any}
              >
                {ok ? <MaterialIcons name="check" size={15} color="var(--c-success-fg)" /> : <Text className="t-num text-[11px] font-bold" style={{ color: 'var(--c-muted)' }}>{index + 1}</Text>}
              </View>
              <View className="flex-1 min-w-[180px] max-[479px]:basis-full">
                <Text className="text-[14px] font-semibold" style={{ color: ok ? 'var(--c-muted)' : 'var(--c-ink)', textDecorationLine: ok ? 'line-through' : 'none' } as any}>
                  {step.title}
                  {ok ? <Text style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' } as any}> (făcut)</Text> : null}
                </Text>
                {!ok ? <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{step.detail}</Text> : null}
              </View>
              {!ok ? (
                // Under 480 px the button always sits under the text (aligned with it),
                // so the steps don't alternate between beside and below.
                <View className="max-[479px]:ml-9">
                  <Button size="sm" variant={isNext ? 'primary' : 'secondary'} label={step.action} onPress={() => onNavigate(step.href)} />
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}
