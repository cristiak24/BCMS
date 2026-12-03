import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import ConfirmDialog from '../ui/ConfirmDialog';
import SelectField from '../ui/SelectField';
import type { FamilyChild, Ride, RideInput } from '../../services/logisticsApi';
import { MAX_SEATS, MAX_TASK_SLOTS, defaultDeparture, fromLocalInput, toLocalInput } from '../../utils/logistics';
import { tr } from '../../i18n';

const inputClass = 'h-11 rounded-[10px] border px-3 text-[14px] outline-none';
const inputStyle = { borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface-2)', color: 'var(--c-ink)' } as any;

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <View className="gap-1.5">
      <Text className="text-[12.5px] font-semibold" style={{ color: 'var(--c-ink-soft)' }}>{label}</Text>
      {children}
      {hint ? <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{hint}</Text> : null}
    </View>
  );
}

/**
 * „Ofer locuri” / „Editează mașina”. A parent's new car can take their own
 * children right away („Iau și pe …”, on by default). The club's terms line
 * sits under the form: the trip is an arrangement between families.
 */
export function RideDialog({
  visible,
  ride,
  eventStart,
  ownChildren,
  terms,
  saving,
  error,
  onSave,
  onCancel,
}: {
  visible: boolean;
  /** Null for a new car. */
  ride: Ride | null;
  eventStart: string | null;
  /** The driver's children on the team (new car, parent only). */
  ownChildren: FamilyChild[];
  terms: string;
  saving: boolean;
  error: string | null;
  onSave: (input: RideInput) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState('');
  const [seats, setSeats] = useState('3');
  const [place, setPlace] = useState('');
  const [departure, setDeparture] = useState('');
  const [note, setNote] = useState('');
  const [bring, setBring] = useState<number[]>([]);

  useEffect(() => {
    if (!visible) return;
    setLabel(ride?.label ?? '');
    setSeats(String(ride?.seats ?? 3));
    setPlace(ride?.departurePlace ?? '');
    setDeparture(ride ? toLocalInput(ride.departureAt) : defaultDeparture(eventStart));
    setNote(ride?.note ?? '');
    setBring(ride ? [] : ownChildren.filter((child) => child.mode !== 'ride').map((child) => child.playerId));
  }, [visible, ride, eventStart, ownChildren]);

  const seatCount = Number(seats);
  const tooMany = !ride && bring.length > seatCount;
  const valid = place.trim().length >= 2 && !tooMany;
  const toggle = (playerId: number) => setBring((current) => (current.includes(playerId) ? current.filter((id) => id !== playerId) : [...current, playerId]));

  return (
    <ConfirmDialog
      visible={visible}
      role="dialog"
      icon="directions-car"
      title={ride ? tr('Editează mașina') : tr('Ofer locuri')}
      message={ride ? undefined : tr('Familiile din echipă văd mașina și pot rezerva un loc pentru copilul lor.')}
      confirmLabel={ride ? tr('Salvează') : tr('Oferă locurile')}
      cancelLabel={tr('Renunță')}
      confirmDisabled={!valid}
      loading={saving}
      sheetOnPhone
      dismissOnBackdrop={false}
      onConfirm={() => onSave({
        label: label.trim() || null,
        seats: seatCount,
        departurePlace: place.trim(),
        departureAt: fromLocalInput(departure),
        note: note.trim() || null,
        ...(ride ? {} : { bring }),
      })}
      onCancel={onCancel}
    >
      <View className="gap-3.5 mt-1">
        <Field label={tr('Pleacă din')}>
          <TextInput
            value={place}
            onChangeText={(value: string) => setPlace(value.slice(0, 120))}
            accessibilityLabel={tr('Pleacă din')}
            placeholder={tr('ex. Sala Polivalentă, parcarea din spate')}
            placeholderTextColor="var(--c-faint)"
            className={inputClass}
            style={inputStyle}
          />
        </Field>
        <View className="flex-row flex-wrap gap-3">
          <View className="flex-1 min-w-[200px]">
            <Field label={tr('Ora plecării')}>
              <input
                type="datetime-local"
                value={departure}
                onChange={(event) => setDeparture(event.target.value)}
                aria-label={tr('Ora plecării')}
                className="native-field h-11 rounded-[11px] border px-3 text-[14px] font-medium w-full"
                style={inputStyle}
              />
            </Field>
          </View>
          <View className="w-[150px]">
            <Field label={tr('Locuri pentru copii')}>
              <SelectField
                label={tr('Locuri pentru copii')}
                value={seats}
                onChange={setSeats}
                options={Array.from({ length: MAX_SEATS }, (_, index) => ({ key: String(index + 1), label: String(index + 1) }))}
              />
            </Field>
          </View>
        </View>
        {!ride && ownChildren.length ? (
          <View className="gap-1.5">
            {ownChildren.map((child) => {
              const on = bring.includes(child.playerId);
              return (
                <Pressable
                  key={child.playerId}
                  onPress={() => toggle(child.playerId)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  className="ui-press flex-row items-center gap-2.5 min-h-[44px]"
                >
                  <MaterialIcons name={on ? 'check-box' : 'check-box-outline-blank'} size={22} color={on ? 'var(--c-brand-fg)' : 'var(--c-muted)'} />
                  <Text className="text-[14px] font-medium" style={{ color: 'var(--c-ink)' }}>{tr('Iau și pe {0} (ocupă un loc)', { '0': child.firstName })}</Text>
                </Pressable>
              );
            })}
            {tooMany ? <Text className="text-[13px] font-medium" style={{ color: 'var(--c-danger-fg)' }}>{tr('Sunt mai mulți copii decât locuri.')}</Text> : null}
          </View>
        ) : null}
        <Field label={tr('Numele mașinii (opțional)')} hint={tr('Altfel apare numele tău.')}>
          <TextInput
            value={label}
            onChangeText={(value: string) => setLabel(value.slice(0, 80))}
            accessibilityLabel={tr('Numele mașinii (opțional)')}
            placeholder={tr('ex. Mașina familiei Popescu')}
            placeholderTextColor="var(--c-faint)"
            className={inputClass}
            style={inputStyle}
          />
        </Field>
        <Field label={tr('Notă (opțional)')}>
          <TextInput
            value={note}
            onChangeText={(value: string) => setNote(value.slice(0, 200))}
            accessibilityLabel={tr('Notă (opțional)')}
            placeholder={tr('ex. Ne întoarcem imediat după meci')}
            placeholderTextColor="var(--c-faint)"
            className={inputClass}
            style={inputStyle}
          />
        </Field>
        <View className="flex-row items-start gap-2 rounded-[10px] px-3 py-2.5" style={{ backgroundColor: 'var(--c-surface-2)' }}>
          <MaterialIcons name="info-outline" size={16} color="var(--c-muted)" style={{ marginTop: 1 }} />
          <Text className="flex-1 text-[12.5px] leading-[18px]" style={{ color: 'var(--c-muted)' }}>
            {tr(terms)} {tr('Familiile din mașină îți văd numărul de telefon din profil.')}
          </Text>
        </View>
        {error ? <Text accessibilityRole="alert" className="text-[13px] font-medium" style={{ color: 'var(--c-danger-fg)' }}>{error}</Text> : null}
      </View>
    </ConfirmDialog>
  );
}

/** „Cere ajutor”: a task with 1–10 places (staff). */
export function TaskDialog({ visible, saving, error, onSave, onCancel }: {
  visible: boolean;
  saving: boolean;
  error: string | null;
  onSave: (input: { title: string; slots: number }) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState('');
  const [slots, setSlots] = useState('1');
  useEffect(() => {
    if (!visible) return;
    setTitle('');
    setSlots('1');
  }, [visible]);
  return (
    <ConfirmDialog
      visible={visible}
      role="dialog"
      icon="volunteer-activism"
      title={tr('Cere ajutor')}
      message={tr('Părinții din echipă văd sarcina și se pot înscrie.')}
      confirmLabel={tr('Adaugă')}
      cancelLabel={tr('Renunță')}
      confirmDisabled={title.trim().length < 3}
      loading={saving}
      onConfirm={() => onSave({ title: title.trim(), slots: Number(slots) })}
      onCancel={onCancel}
    >
      <View className="gap-3.5 mt-1">
        <Field label={tr('Sarcina')}>
          <TextInput
            value={title}
            onChangeText={(value: string) => setTitle(value.slice(0, 80))}
            accessibilityLabel={tr('Sarcina')}
            placeholder={tr('ex. Masa oficială (cronometru)')}
            placeholderTextColor="var(--c-faint)"
            className={inputClass}
            style={inputStyle}
          />
        </Field>
        <View className="w-[150px]">
          <Field label={tr('Câte persoane')}>
            <SelectField
              label={tr('Câte persoane')}
              value={slots}
              onChange={setSlots}
              options={Array.from({ length: MAX_TASK_SLOTS }, (_, index) => ({ key: String(index + 1), label: String(index + 1) }))}
            />
          </Field>
        </View>
        {error ? <Text accessibilityRole="alert" className="text-[13px] font-medium" style={{ color: 'var(--c-danger-fg)' }}>{error}</Text> : null}
      </View>
    </ConfirmDialog>
  );
}
