import { Fragment } from 'react';
import { Pressable, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { splitLinks } from '../../utils/announcements';
import { tr } from '../../i18n';

/** Small labels and the body text shared by the list, the reader and the home cards. */

export function Tag({ label, tone = 'neutral', icon }: { label: string; tone?: 'neutral' | 'warning' | 'success' | 'brand'; icon?: string }) {
  const colors = {
    neutral: { bg: 'var(--c-surface-3)', fg: 'var(--c-ink-soft)' },
    warning: { bg: 'var(--c-warning-bg)', fg: 'var(--c-warning-fg)' },
    success: { bg: 'var(--c-success-bg)', fg: 'var(--c-success-fg)' },
    brand: { bg: 'var(--c-surface-tint)', fg: 'var(--c-brand-fg)' },
  }[tone];
  return (
    <View className="flex-row items-center gap-1 self-start rounded-[6px] px-1.5 py-[1px] shrink-0" style={{ backgroundColor: colors.bg }}>
      {icon ? <MaterialIcons name={icon as never} size={11} color={colors.fg} /> : null}
      <Text className="text-[11.5px] font-semibold" style={{ color: colors.fg }}>{label}</Text>
    </View>
  );
}

export function UnreadDot() {
  return <View accessibilityLabel={tr('Necitit')} className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: 'var(--c-brand-fg)' }} />;
}

export function ProgressBar({ value, total }: { value: number; total: number }) {
  const percent = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <View className="h-1.5 rounded-full overflow-hidden flex-1 min-w-[60px]" style={{ backgroundColor: 'var(--c-surface-3)' }} aria-hidden>
      <View className="h-full rounded-full" style={{ width: `${percent}%`, backgroundColor: 'var(--c-brand-fg)' } as any} />
    </View>
  );
}

/** Paragraphs and line breaks as typed, web links clickable (http/https only). */
export function AnnouncementText({ body, clamp }: { body: string; clamp?: number }) {
  if (clamp) {
    return (
      <Text className="text-[13.5px] leading-5" style={{ color: 'var(--c-muted)' }} numberOfLines={clamp}>
        {body.replace(/\s+/g, ' ')}
      </Text>
    );
  }
  return (
    <View className="gap-2.5">
      {body.split(/\n{2,}/).map((paragraph, index) => (
        <Text key={index} className="text-[15px] leading-6" style={{ color: 'var(--c-ink)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as any}>
          {splitLinks(paragraph).map((part, partIndex) => (
            <Fragment key={partIndex}>
              {part.url ? (
                <a href={part.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--c-brand-fg)', textDecoration: 'underline' }}>{part.text}</a>
              ) : part.text}
            </Fragment>
          ))}
        </Text>
      ))}
    </View>
  );
}

export function DocumentRow({ title, onOpen, busy }: { title: string; onOpen: () => void; busy?: boolean }) {
  return (
    <Pressable
      onPress={onOpen}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={tr('Deschide documentul {0}', { '0': title })}
      className="ui-press flex-row items-center gap-3 rounded-[12px] border px-3 py-2.5"
      style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface)' } as any}
    >
      <View className="w-9 h-9 rounded-[10px] items-center justify-center shrink-0" style={{ backgroundColor: 'var(--c-danger-bg)' }}>
        <MaterialIcons name="picture-as-pdf" size={18} color="var(--c-danger-fg)" />
      </View>
      <View className="flex-1 min-w-0">
        <Text className="text-[13.5px] font-semibold" style={{ color: 'var(--c-ink)' }} numberOfLines={1}>{title}</Text>
        <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Document al clubului')}</Text>
      </View>
      <Text className="text-[13px] font-semibold" style={{ color: 'var(--c-brand-fg)' }}>{busy ? '…' : tr('Deschide')}</Text>
    </Pressable>
  );
}
