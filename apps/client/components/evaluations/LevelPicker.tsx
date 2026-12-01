import { useRef } from 'react';
import { Pressable, Text, View } from '@/src/web/reactNative';
import { LEVELS, levelLabel } from '../../utils/evaluations';
import { tr } from '../../i18n';

/**
 * Four named levels for one criterion, as a radio group: one Tab stop, the
 * arrows move between levels and Space/Enter choose (the same pattern as
 * „Participi?”). Pressing the chosen level again clears it.
 */
export function LevelPicker({ label, value, previous, onChange }: {
  label: string;
  value: number | null;
  /** The level on the last published sheet, shown as a hint. */
  previous?: number | null;
  onChange: (next: number | null) => void;
}) {
  const groupRef = useRef<HTMLDivElement | null>(null);
  const tabStop = value ? LEVELS.indexOf(value as 1) : 0;

  const onKeyDown = (keyEvent: { key: string; preventDefault: () => void }) => {
    const radios = Array.from(groupRef.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []);
    const at = radios.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const last = radios.length - 1;
    const next = keyEvent.key === 'ArrowRight' || keyEvent.key === 'ArrowDown' ? (at === last ? 0 : at + 1)
      : keyEvent.key === 'ArrowLeft' || keyEvent.key === 'ArrowUp' ? (at === 0 ? last : at - 1)
        : keyEvent.key === 'Home' ? 0 : keyEvent.key === 'End' ? last : null;
    if (next === null) return;
    keyEvent.preventDefault();
    radios[next]?.focus();
  };

  return (
    <View className="gap-1.5">
      <View className="flex-row items-baseline justify-between gap-2">
        <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-ink)' }}>{label}</Text>
        {previous ? (
          <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Înainte: {0}', { '0': levelLabel(previous) })}</Text>
        ) : null}
      </View>
      <View
        ref={groupRef}
        className="flex-row gap-1.5"
        accessibilityRole={'radiogroup' as any}
        accessibilityLabel={label}
        onKeyDown={onKeyDown}
      >
        {LEVELS.map((level, index) => {
          const selected = value === level;
          return (
            <Pressable
              key={level}
              onPress={() => onChange(selected ? null : level)}
              accessibilityRole={'radio' as any}
              accessibilityState={{ checked: selected }}
              accessibilityLabel={levelLabel(level)}
              {...({ tabIndex: index === tabStop ? 0 : -1 } as any)}
              className="ui-press flex-1 min-w-0 h-11 rounded-[10px] items-center justify-center px-1"
              style={{
                backgroundColor: selected ? 'var(--c-surface-tint)' : 'var(--c-surface)',
                border: selected ? '1.5px solid var(--c-brand-fg)' : '1px solid var(--c-border)',
              } as any}
            >
              <Text
                className="text-[13px] font-semibold text-center"
                style={{ color: selected ? 'var(--c-brand-fg)' : 'var(--c-ink-soft)' }}
                numberOfLines={1}
              >
                {levelLabel(level)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A read-only level: four short bars and the name. */
export function LevelBars({ value }: { value: number | null | undefined }) {
  return (
    <View className="flex-row items-center gap-2.5">
      <View className="flex-row gap-[3px] w-[64px]" aria-hidden>
        {LEVELS.map((level) => (
          <View
            key={level}
            className="flex-1 h-2 rounded-[2px]"
            style={{ backgroundColor: value && level <= value ? 'var(--c-brand-fg)' : 'var(--c-border)' }}
          />
        ))}
      </View>
      <Text className="text-[13.5px] font-semibold min-w-[64px]" style={{ color: 'var(--c-ink)' }}>{levelLabel(value)}</Text>
    </View>
  );
}
