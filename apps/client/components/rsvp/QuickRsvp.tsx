import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import type { ResponseStatus } from '../../services/eventResponsesApi';
import { saveMyResponse } from '../../hooks/useMyResponses';
import { RESPONSE_META, RESPONSE_ORDER, responseLabel, responseQuestion, type ResponseVoice } from '../../utils/rsvp';
import { announce } from '../ui/LiveRegion';
import { tr } from '../../i18n';

/**
 * „Vin / Nu vin / Poate” under an agenda row on Acasă (audit P3-11): the
 * answer is given from the list, without opening each event's sheet. Shown
 * only while the event is open and has no answer; once saved, the row's chip
 * takes over and the sheet is where the answer changes or gets a reason.
 * A sibling of the row's button, never inside it.
 */
export default function QuickRsvp({ eventId, eventTitle, voice, childFirstName, className }: {
  eventId: number;
  eventTitle: string;
  voice: ResponseVoice;
  childFirstName?: string | null;
  className?: string;
}) {
  const [saving, setSaving] = useState<ResponseStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async (status: ResponseStatus) => {
    if (saving) return;
    setSaving(status);
    setError(null);
    try {
      await saveMyResponse(eventId, status, null);
      announce(tr('Răspuns salvat: {0}', { '0': responseLabel(status, voice) }));
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : tr('Nu s-a trimis. Reîncearcă.'));
    } finally {
      setSaving(null);
    }
  };

  const question = responseQuestion(childFirstName);
  return (
    <View className={`gap-1.5 ${className ?? ''}`}>
      <View
        className="flex-row gap-2"
        accessibilityRole={'group' as any}
        accessibilityLabel={`${question} ${eventTitle}`}
      >
        {RESPONSE_ORDER.map((status) => {
          const meta = RESPONSE_META[status];
          const label = responseLabel(status, voice);
          return (
            <Pressable
              key={status}
              onPress={() => void save(status)}
              disabled={saving != null}
              accessibilityRole="button"
              accessibilityLabel={`${label}: ${eventTitle}`}
              accessibilityState={{ disabled: saving != null, busy: saving === status }}
              className="ui-press flex-1 sm:flex-none sm:w-[116px] min-w-0 min-h-[44px] rounded-[10px] border flex-row items-center justify-center gap-1.5 px-2 hover:bg-[var(--c-surface-2)]"
              style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface)', opacity: saving != null && saving !== status ? 0.6 : 1 } as any}
            >
              {saving === status
                ? <ActivityIndicator size="small" color={meta.fg} />
                : <MaterialIcons name={meta.icon} size={16} color={meta.fg} />}
              <Text className="text-[13.5px] font-bold" style={{ color: 'var(--c-ink-soft)' }} numberOfLines={1}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {error ? (
        <View className="flex-row items-center gap-1.5" accessibilityRole="alert">
          <MaterialIcons name="error-outline" size={14} color="var(--c-danger-fg)" />
          <Text className="text-[12.5px] font-semibold flex-1" style={{ color: 'var(--c-danger-fg)' }}>{error}</Text>
        </View>
      ) : null}
    </View>
  );
}
