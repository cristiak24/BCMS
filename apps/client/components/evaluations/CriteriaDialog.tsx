import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import ConfirmDialog from '../ui/ConfirmDialog';
import Button from '../ui/Button';
import { evaluationsApi } from '../../services/evaluationsApi';
import { loadFailureMessage } from '../../utils/errorMessages';

/**
 * The club's criteria (admins): rename, add (at most 8), reorder, remove. A
 * removed criterion is archived on the server, so old sheets keep its name.
 */

const MAX = 8;
type Row = { key: string; id?: number; label: string };

export default function CriteriaDialog({ visible, onClose, onSaved }: { visible: boolean; onClose: () => void; onSaved: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setRows(null);
    setError(null);
    evaluationsApi.criteria()
      .then((list) => setRows(list.map((item) => ({ key: `c${item.id}`, id: item.id, label: item.label }))))
      .catch((err) => setError(loadFailureMessage(err)));
  }, [visible]);

  const move = (index: number, by: -1 | 1) => setRows((current) => {
    if (!current) return current;
    const next = [...current];
    const target = index + by;
    if (target < 0 || target >= next.length) return current;
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  });

  const valid = Boolean(rows && rows.length && rows.every((row) => row.label.trim().length >= 2));

  const save = async () => {
    if (!rows || !valid) return;
    setSaving(true);
    setError(null);
    try {
      await evaluationsApi.saveCriteria(rows.map((row) => ({ id: row.id, label: row.label.trim() })));
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nu am putut salva criteriile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ConfirmDialog
      visible={visible}
      role="dialog"
      icon="tune"
      title="Criteriile clubului"
      message="Aceleași pentru toate echipele. Un criteriu scos rămâne pe fișele vechi."
      confirmLabel="Salvează"
      cancelLabel="Renunță"
      confirmDisabled={!valid}
      loading={saving}
      sheetOnPhone
      onConfirm={() => void save()}
      onCancel={onClose}
    >
      <View className="gap-2 mt-1">
        {rows ? rows.map((row, index) => (
          <View key={row.key} className="flex-row items-center gap-1.5">
            <TextInput
              value={row.label}
              onChangeText={(value: string) => setRows((current) => current?.map((item) => (item.key === row.key ? { ...item, label: value.slice(0, 60) } : item)) ?? current)}
              accessibilityLabel={`Criteriul ${index + 1}`}
              className="flex-1 min-w-0 h-11 rounded-[10px] border px-3 text-[14px] outline-none"
              style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface-2)', color: 'var(--c-ink)' } as any}
            />
            <Pressable onPress={() => move(index, -1)} disabled={index === 0} accessibilityRole="button" accessibilityLabel={`Mută mai sus: ${row.label}`} className="ui-press w-10 h-10 items-center justify-center rounded-[10px]" style={{ opacity: index === 0 ? 0.35 : 1 }}>
              <MaterialIcons name="arrow-upward" size={18} color="var(--c-ink-soft)" />
            </Pressable>
            <Pressable onPress={() => move(index, 1)} disabled={index === rows.length - 1} accessibilityRole="button" accessibilityLabel={`Mută mai jos: ${row.label}`} className="ui-press w-10 h-10 items-center justify-center rounded-[10px]" style={{ opacity: index === rows.length - 1 ? 0.35 : 1 }}>
              <MaterialIcons name="arrow-downward" size={18} color="var(--c-ink-soft)" />
            </Pressable>
            <Pressable onPress={() => setRows((current) => current?.filter((item) => item.key !== row.key) ?? current)} disabled={rows.length <= 1} accessibilityRole="button" accessibilityLabel={`Scoate: ${row.label}`} className="ui-press w-10 h-10 items-center justify-center rounded-[10px]" style={{ opacity: rows.length <= 1 ? 0.35 : 1 }}>
              <MaterialIcons name="close" size={18} color="var(--c-muted)" />
            </Pressable>
          </View>
        )) : !error ? <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>Se încarcă…</Text> : null}
        {rows && rows.length < MAX ? (
          <Button
            variant="ghost"
            icon="add"
            label="Adaugă criteriu"
            className="self-start"
            onPress={() => setRows((current) => [...(current ?? []), { key: `n${Date.now()}`, label: '' }])}
          />
        ) : null}
        {error ? <Text accessibilityRole="alert" className="text-[13px] font-medium" style={{ color: 'var(--c-danger-fg)' }}>{error}</Text> : null}
      </View>
    </ConfirmDialog>
  );
}
