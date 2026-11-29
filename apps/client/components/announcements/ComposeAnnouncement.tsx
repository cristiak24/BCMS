import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Switch, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import ModalBackdrop from '../ui/ModalBackdrop';
import { FormField } from '../ui/FormField';
import ConfirmDialog from '../ui/ConfirmDialog';
import { useResponsive } from '../../hooks/useResponsive';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { teamsApi, type Team } from '../../services/teamsApi';
import { clubDocumentsApi, type ClubDocument } from '../../services/clubDocumentsApi';
import {
  announcementsApi,
  type Announcement,
  type AnnouncementAudience,
  type AnnouncementInput,
  type AnnouncementScope,
  type AudienceCounts,
} from '../../services/announcementsApi';
import { BODY_MAX, PIN_OPTIONS, TITLE_MAX, pinLabel } from '../../utils/announcements';
import { localDateTimeToIso, parseApiDate, toCalendarDay } from '../../utils/dates';
import { plural } from '../../utils/plural';
import { tr } from '../../i18n';

/**
 * „Anunț nou” / „Editează anunțul” (Val 5). A sheet on phones, a dialog with
 * the push preview and the recipient count beside the form on desktop. An
 * admin picks the whole club or teams and who receives it; a coach only their
 * own teams, for players and parents. After sending, only the wording, the
 * pin and the document may change (the server says the same).
 */

const nativeInputClass = 'native-field h-11 w-full rounded-[11px] border px-3 text-[14px] font-medium';
const DRAFT_KEY = 'bcms.announcement.draft';

type Draft = { title: string; body: string };

function readDraft(): Draft | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}

function writeDraft(draft: Draft | null) {
  try {
    if (draft && (draft.title.trim() || draft.body.trim())) window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else window.localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* private mode: no draft */
  }
}

function Label({ children }: { children: ReactNode }) {
  return <Text className="text-[12.5px] font-semibold mb-1.5" style={{ color: 'var(--c-ink-soft)' }}>{children}</Text>;
}

/** A segmented choice (2–3 options), like Documente's „Cine îl vede”. */
function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T;
  options: Array<{ key: T; label: string }>;
  onChange: (next: T) => void;
  label: string;
}) {
  return (
    <View className="flex-row flex-wrap p-[3px] rounded-[11px] self-start" style={{ backgroundColor: 'var(--c-surface-3)' }} accessibilityRole={'radiogroup' as any} accessibilityLabel={label}>
      {options.map((option) => {
        const active = option.key === value;
        return (
          <Pressable
            key={option.key}
            onPress={() => onChange(option.key)}
            accessibilityRole={'radio' as any}
            accessibilityState={{ checked: active }}
            className="h-[36px] px-3.5 rounded-[8px] items-center justify-center"
            style={{ backgroundColor: active ? 'var(--c-surface)' : 'transparent', boxShadow: active ? 'var(--e-sm)' : 'none' } as any}
          >
            <Text className="text-[13px] font-semibold" style={{ color: active ? 'var(--c-ink)' : 'var(--c-muted)' }}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function TeamChips({ teams, selected, onToggle }: { teams: Team[]; selected: number[]; onToggle: (id: number) => void }) {
  return (
    <View className="flex-row flex-wrap gap-1.5" accessibilityRole={'group' as any} accessibilityLabel={tr('Echipe')}>
      {teams.map((team) => {
        const active = selected.includes(team.id);
        return (
          <Pressable
            key={team.id}
            onPress={() => onToggle(team.id)}
            accessibilityRole={'checkbox' as any}
            accessibilityState={{ checked: active }}
            className="hit-44 flex-row items-center gap-1.5 h-9 px-3 rounded-[9px] border"
            style={(active
              ? { backgroundColor: 'var(--c-surface-tint)', borderColor: 'var(--c-brand-border)' }
              : { backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)' }) as any}
          >
            {active ? <MaterialIcons name="check" size={14} color="var(--c-brand-fg)" /> : null}
            <Text className="text-[13px] font-semibold" style={{ color: active ? 'var(--c-brand-fg)' : 'var(--c-ink-soft)' }}>{team.name}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function ComposeAnnouncement({
  visible,
  role,
  userId,
  editing,
  onClose,
  onSaved,
}: {
  visible: boolean;
  role: string;
  userId: number | null;
  /** The announcement being edited; null for a new one. */
  editing: Announcement | null;
  onClose: () => void;
  onSaved: (item: Announcement, kind: 'sent' | 'scheduled' | 'updated') => void;
}) {
  const { isMobile } = useResponsive();
  const isAdmin = role === 'admin' || role === 'superadmin';
  const locked = Boolean(editing && !editing.scheduled);

  const [teams, setTeams] = useState<Team[]>([]);
  const [documents, setDocuments] = useState<ClubDocument[]>([]);
  const [scope, setScope] = useState<AnnouncementScope>(isAdmin ? 'club' : 'teams');
  const [audience, setAudience] = useState<AnnouncementAudience>('everyone');
  const [teamIds, setTeamIds] = useState<number[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [requiresAck, setRequiresAck] = useState(false);
  const [pinDays, setPinDays] = useState<number | null>(null);
  const [scheduled, setScheduled] = useState(false);
  const [day, setDay] = useState('');
  const [time, setTime] = useState('10:00');
  const [documentId, setDocumentId] = useState<number | null>(null);
  const [counts, setCounts] = useState<AudienceCounts | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClub, setConfirmClub] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const initial = useRef('');

  // Teams the author may write to: the club's (admin) or their own (coach).
  const writableTeams = useMemo(
    () => teams.filter((team) => team.isActive !== false && (isAdmin || (userId != null && team.coachId === userId))),
    [teams, isAdmin, userId],
  );

  useEffect(() => {
    if (!visible) return;
    setError(null);
    setCounts(null);
    if (editing) {
      setScope(editing.scope);
      setAudience(editing.audience);
      setTeamIds(editing.teams.map((team) => team.id));
      setTitle(editing.title);
      setBody(editing.body);
      setRequiresAck(editing.requiresAck);
      setPinDays(null);
      setDocumentId(editing.document?.id ?? null);
      setScheduled(editing.scheduled);
      if (editing.scheduled && editing.sendAt) {
        const at = parseApiDate(editing.sendAt);
        setDay(toCalendarDay(at));
        setTime(at.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', hour12: false }));
      }
    } else {
      const draft = readDraft();
      setScope(isAdmin ? 'club' : 'teams');
      setAudience('everyone');
      setTeamIds([]);
      setTitle(draft?.title ?? '');
      setBody(draft?.body ?? '');
      setRequiresAck(false);
      setPinDays(null);
      setDocumentId(null);
      setScheduled(false);
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      setDay(toCalendarDay(tomorrow));
      setTime('10:00');
    }
    initial.current = JSON.stringify([editing?.title ?? '', editing?.body ?? '']);
    void Promise.all([
      teamsApi.getTeams().catch(() => [] as Team[]),
      clubDocumentsApi.list().then((list) => list.documents).catch(() => [] as ClubDocument[]),
    ]).then(([teamRows, documentRows]) => {
      setTeams(teamRows);
      setDocuments(documentRows);
    });
  }, [visible, editing, isAdmin]);

  // A coach with one team: it is already chosen.
  useEffect(() => {
    if (visible && !editing && !isAdmin && writableTeams.length === 1 && teamIds.length === 0) setTeamIds([writableTeams[0].id]);
  }, [visible, editing, isAdmin, writableTeams, teamIds.length]);

  // Keep a new announcement's text on the device until it is sent.
  useEffect(() => {
    if (visible && !editing) writeDraft({ title, body });
  }, [visible, editing, title, body]);

  const target = useDebouncedValue(JSON.stringify({ scope, audience, teamIds }), 300);
  useEffect(() => {
    if (!visible || locked) return;
    const parsed = JSON.parse(target) as { scope: AnnouncementScope; audience: AnnouncementAudience; teamIds: number[] };
    if (parsed.scope === 'teams' && !parsed.teamIds.length) {
      setCounts(null);
      return;
    }
    let cancelled = false;
    announcementsApi.audience(parsed).then((next) => { if (!cancelled) setCounts(next); }).catch(() => { if (!cancelled) setCounts(null); });
    return () => { cancelled = true; };
  }, [target, visible, locked]);

  // Documents a family may open; „doar staff” ones only for staff announcements.
  const documentOptions = documents.filter((doc) => audience === 'staff' || doc.visibility !== 'staff');

  const dirty = JSON.stringify([title, body]) !== initial.current;

  const requestClose = () => {
    if (saving) return;
    if (dirty && editing) setConfirmDiscard(true);
    else onClose();
  };

  const validate = () => {
    if (scope === 'teams' && !teamIds.length) return tr('Alege cel puțin o echipă.');
    if (title.trim().length < 3) return tr('Titlul trebuie să aibă cel puțin 3 caractere.');
    if (!body.trim()) return tr('Scrie mesajul.');
    if (scheduled && !locked && !localDateTimeToIso(day, time)) return tr('Alege ziua și ora trimiterii.');
    return null;
  };

  const submit = async (confirmed = false) => {
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    if (!editing && scope === 'club' && !scheduled && !confirmed) {
      setConfirmClub(true);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (editing && locked) {
        const changes: Partial<AnnouncementInput> = { title: title.trim(), body, documentId };
        if (pinDays != null) changes.pinDays = pinDays;
        onSaved(await announcementsApi.update(editing.id, changes), 'updated');
      } else {
        const input: AnnouncementInput = {
          scope,
          audience,
          teamIds: scope === 'teams' ? teamIds : [],
          title: title.trim(),
          body,
          requiresAck,
          pinDays,
          sendAt: scheduled ? localDateTimeToIso(day, time) : null,
          documentId,
        };
        if (editing) {
          const { pinDays: pin, ...rest } = input;
          onSaved(await announcementsApi.update(editing.id, pin != null ? input : rest), scheduled ? 'scheduled' : 'sent');
        } else {
          const saved = await announcementsApi.create(input);
          writeDraft(null);
          onSaved(saved, scheduled ? 'scheduled' : 'sent');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('Nu am putut trimite anunțul.'));
    } finally {
      setSaving(false);
    }
  };

  if (!visible) return null;

  const scopeOptions: Array<{ key: AnnouncementScope; label: string }> = [
    { key: 'club', label: tr('Tot clubul') },
    { key: 'teams', label: tr('Echipe alese') },
  ];
  const audienceOptions: Array<{ key: AnnouncementAudience; label: string }> = isAdmin
    ? [
        { key: 'everyone', label: tr('Toată lumea') },
        { key: 'parents', label: tr('Doar părinți') },
        { key: 'staff', label: tr('Doar staff') },
      ]
    : [
        { key: 'everyone', label: tr('Jucători și părinți') },
        { key: 'parents', label: tr('Doar părinți') },
      ];

  const reach = counts
    ? (audience === 'staff'
        ? tr('Ajunge la {0}', { '0': plural(counts.people, tr('persoană'), tr('persoane')) })
        : tr('Ajunge la {0}, pentru {1}', { '0': plural(counts.people, tr('persoană'), tr('persoane')), '1': plural(counts.players, tr('jucător'), tr('jucători')) }))
    : '';
  const submitLabel = editing ? tr('Salvează') : scheduled ? tr('Programează') : tr('Trimite');
  const heading = editing ? tr('Editează anunțul') : tr('Anunț nou');

  const form = (
    <View className="gap-5">
      {locked ? (
        <View className="rounded-[12px] border px-3.5 py-2.5" style={{ backgroundColor: 'var(--c-surface-2)', borderColor: 'var(--c-border)' } as any}>
          <Text className="text-[13px] leading-5" style={{ color: 'var(--c-muted)' }}>
            {tr('Anunțul a fost trimis: poți schimba titlul, mesajul, fixarea și documentul. Nu se trimite un push nou; anunțul primește eticheta „editat”.')}
          </Text>
        </View>
      ) : (
        <>
          {isAdmin ? (
            <View>
              <Label>{tr('Către')}</Label>
              <Segmented value={scope} options={scopeOptions} onChange={setScope} label={tr('Către')} />
            </View>
          ) : null}
          {scope === 'teams' ? (
            <View>
              {isAdmin ? null : <Label>{tr('Către')}</Label>}
              {writableTeams.length ? (
                <TeamChips
                  teams={writableTeams}
                  selected={teamIds}
                  onToggle={(id) => setTeamIds((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]))}
                />
              ) : (
                <Text className="text-[13px]" style={{ color: 'var(--c-muted)' }}>{tr('Poți scrie anunțuri după ce ești antrenorul unei echipe.')}</Text>
              )}
            </View>
          ) : null}
          <View>
            <Label>{tr('Cine primește')}</Label>
            <Segmented value={audience} options={audienceOptions} onChange={setAudience} label={tr('Cine primește')} />
          </View>
        </>
      )}

      <FormField
        label={tr('Titlu')}
        value={title}
        onChangeText={(value: string) => { setTitle(value); setError(null); }}
        maxLength={TITLE_MAX}
        placeholder={tr('ex. Antrenamentul de joi se mută la Sala Olimpia')}
      />
      <View>
        <FormField
          label={tr('Mesaj')}
          value={body}
          onChangeText={(value: string) => { setBody(value); setError(null); }}
          multiline
          maxLength={BODY_MAX}
          placeholder={tr('Ce trebuie să știe familiile, pe scurt.')}
          hint={tr('Nu scrie date medicale sau personale despre jucători.')}
        />
        <Text className="t-meta mt-1 self-end" style={{ color: 'var(--c-faint)' }}>{`${body.length.toLocaleString('ro-RO')} / ${BODY_MAX.toLocaleString('ro-RO')}`}</Text>
      </View>

      <View className="rounded-[12px] border overflow-hidden [&>*+*]:border-t [&>*+*]:border-t-[color:var(--c-border-soft)]" style={{ borderColor: 'var(--c-border)' } as any}>
        {!locked ? (
          <View className="flex-row items-center justify-between gap-3 px-3.5 min-h-[52px]">
            <View className="flex-1 min-w-0">
              <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-ink)' }}>{tr('Cere „Am citit”')}</Text>
              <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Vezi cine a confirmat și trimiți amintiri.')}</Text>
            </View>
            <Switch value={requiresAck} onValueChange={setRequiresAck} accessibilityLabel={tr('Cere „Am citit”')} />
          </View>
        ) : null}
        <View className="flex-row items-center justify-between gap-3 px-3.5 py-2.5 flex-wrap">
          <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-ink)' }}>{tr('Fixează sus')}</Text>
          <View className="flex-row gap-1.5 flex-wrap">
            {PIN_OPTIONS.map((days) => {
              const active = pinDays === days;
              return (
                <Pressable
                  key={String(days)}
                  onPress={() => setPinDays(days)}
                  accessibilityRole={'radio' as any}
                  accessibilityState={{ checked: active }}
                  accessibilityLabel={tr('Fixează: {0}', { '0': pinLabel(days) })}
                  className="h-8 px-2.5 rounded-[8px] border items-center justify-center"
                  style={(active
                    ? { backgroundColor: 'var(--c-surface-3)', borderColor: 'var(--c-border-strong)' }
                    : { backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)' }) as any}
                >
                  <Text className="text-[12.5px] font-semibold" style={{ color: active ? 'var(--c-ink)' : 'var(--c-muted)' }}>{pinLabel(days)}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        {!locked ? (
          <View className="px-3.5 py-2.5 gap-2.5">
            <View className="flex-row items-center justify-between gap-3">
              <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-ink)' }}>{tr('Programează')}</Text>
              <Switch value={scheduled} onValueChange={setScheduled} accessibilityLabel={tr('Programează trimiterea')} />
            </View>
            {scheduled ? (
              <View className="grid grid-cols-2 gap-2.5">
                <input
                  type="date"
                  className={nativeInputClass}
                  style={{ backgroundColor: 'var(--c-surface-2)', borderColor: 'var(--c-border)', color: 'var(--c-ink)' }}
                  value={day}
                  min={toCalendarDay(new Date())}
                  onChange={(event) => setDay(event.target.value)}
                  aria-label={tr('Ziua trimiterii')}
                />
                <input
                  type="time"
                  step={300}
                  className={nativeInputClass}
                  style={{ backgroundColor: 'var(--c-surface-2)', borderColor: 'var(--c-border)', color: 'var(--c-ink)' }}
                  value={time}
                  onChange={(event) => { if (event.target.value) setTime(event.target.value); }}
                  aria-label={tr('Ora trimiterii')}
                />
              </View>
            ) : null}
          </View>
        ) : null}
        <View className="px-3.5 py-2.5 gap-1.5">
          <Text className="text-[14px] font-semibold" style={{ color: 'var(--c-ink)' }}>{tr('Document')}</Text>
          <select
            className={nativeInputClass}
            style={{ backgroundColor: 'var(--c-surface-2)', borderColor: 'var(--c-border)', color: 'var(--c-ink)' }}
            value={documentId == null ? '' : String(documentId)}
            onChange={(event) => setDocumentId(event.target.value ? Number(event.target.value) : null)}
            aria-label={tr('Document atașat')}
          >
            <option value="">{tr('Fără document')}</option>
            {documentOptions.map((doc) => <option key={doc.id} value={String(doc.id)}>{doc.title}</option>)}
          </select>
        </View>
      </View>
    </View>
  );

  const preview = (
    <View className="gap-3">
      <Text className="t-eyebrow" style={{ color: 'var(--c-faint)' }}>{tr('Previzualizare push')}</Text>
      <View className="rounded-[14px] border px-3 py-2.5 gap-0.5" style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' } as any}>
        <View className="flex-row justify-between"><Text className="text-[12px] font-bold" style={{ color: 'var(--c-ink)' }}>BCMS</Text><Text className="t-meta" style={{ color: 'var(--c-faint)' }}>{tr('acum')}</Text></View>
        <Text className="text-[13px] font-semibold" style={{ color: 'var(--c-ink)' }} numberOfLines={2}>{title.trim() || tr('Titlul anunțului')}</Text>
        <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Deschide aplicația pentru detalii.')}</Text>
      </View>
      {!locked ? (
        <>
          <Text className="t-eyebrow mt-2" style={{ color: 'var(--c-faint)' }}>{tr('Ajunge la')}</Text>
          {counts ? (
            <>
              <Text className="text-[22px] font-bold" style={{ color: 'var(--c-ink)' }}>{plural(counts.people, tr('persoană'), tr('persoane'))}</Text>
              <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>
                {[
                  audience !== 'staff' ? plural(counts.players, tr('jucător'), tr('jucători')) : null,
                  counts.staff ? tr('{0} din staff', { '0': counts.staff }) : null,
                  counts.playersWithoutAccount ? tr('{0} fără cont', { '0': plural(counts.playersWithoutAccount, tr('jucător'), tr('jucători')) }) : null,
                ].filter(Boolean).join(' · ')}
              </Text>
            </>
          ) : (
            <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{scope === 'teams' && !teamIds.length ? tr('Alege o echipă.') : '…'}</Text>
          )}
        </>
      ) : null}
    </View>
  );

  return (
    <Modal visible transparent animationType="slide" onRequestClose={requestClose}>
      <ModalBackdrop
        className="ui-backdrop flex-1 items-center justify-end lg:justify-center lg:p-6"
        style={{ backgroundColor: 'var(--c-scrim)' }}
        onDismiss={requestClose}
      >
        <View
          role="dialog"
          aria-modal="true"
          aria-label={heading}
          className="ui-sheet w-full lg:max-w-[820px] rounded-t-[20px] lg:rounded-[18px] border flex-col overflow-hidden"
          style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', maxHeight: isMobile ? '94dvh' : '90dvh', boxShadow: 'var(--e-lg)' } as any}
        >
          <View className="px-5 pt-3 lg:pt-5 pb-3.5 border-b flex-row items-center justify-between gap-3" style={{ borderColor: 'var(--c-border-soft)' } as any}>
            <Text accessibilityRole="header" className="text-[18px] font-bold" style={{ color: 'var(--c-ink)' }}>{heading}</Text>
            <Pressable
              onPress={requestClose}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel={tr('Închide')}
              className="ui-press w-9 h-9 rounded-full items-center justify-center"
              style={{ backgroundColor: 'var(--c-surface-2)' }}
            >
              <MaterialIcons name="close" size={18} color="var(--c-ink-soft)" />
            </Pressable>
          </View>

          <View className="flex-1 min-h-0 flex-col lg:flex-row">
            <ScrollView className="flex-1 min-w-0" contentContainerStyle={{ padding: 20, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
              {form}
            </ScrollView>
            {isMobile ? null : (
              <View className="w-[280px] shrink-0 p-5 border-l" style={{ borderColor: 'var(--c-border-soft)', backgroundColor: 'var(--c-bg)' } as any}>
                {preview}
              </View>
            )}
          </View>

          {error ? (
            <View
              className="mx-5 mt-2 flex-row items-center gap-2.5 rounded-[12px] border px-3.5 py-2.5"
              style={{ backgroundColor: 'var(--c-danger-bg)', borderColor: 'var(--c-danger-border)' } as any}
              accessibilityRole="alert"
            >
              <MaterialIcons name="error-outline" size={17} color="var(--c-danger-fg)" />
              <Text className="text-[13px] font-semibold flex-1" style={{ color: 'var(--c-danger-fg)' }}>{error}</Text>
            </View>
          ) : null}

          <View
            className="flex-row flex-wrap items-center gap-2.5 px-5 pt-3 border-t"
            style={{ borderColor: 'var(--c-border-soft)', backgroundColor: 'var(--c-surface)', paddingBottom: isMobile ? 'max(14px, env(safe-area-inset-bottom))' : 16 } as any}
          >
            <Text className="t-meta w-full lg:w-auto lg:flex-1" style={{ color: 'var(--c-muted)' }}>
              {isMobile && !locked ? reach : tr('Textul nu apare pe ecranul blocat.')}
            </Text>
            <Pressable
              onPress={requestClose}
              disabled={saving}
              accessibilityRole="button"
              className="ui-press h-11 px-5 rounded-[11px] items-center justify-center border"
              style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface)', opacity: saving ? 0.6 : 1 } as any}
            >
              <Text className="text-[13.5px] font-semibold" style={{ color: 'var(--c-ink-soft)' }}>{tr('Renunță')}</Text>
            </Pressable>
            <Pressable
              onPress={() => { void submit(); }}
              disabled={saving}
              accessibilityRole="button"
              className="ui-press flex-1 lg:flex-none h-11 px-6 rounded-[11px] flex-row items-center justify-center gap-2"
              style={{ backgroundColor: 'var(--c-brand-surface)', opacity: saving ? 0.8 : 1 } as any}
            >
              {saving ? <ActivityIndicator size="small" color="var(--c-on-brand)" /> : <MaterialIcons name={scheduled && !locked ? 'schedule' : 'send'} size={17} color="var(--c-on-brand)" />}
              <Text className="text-[14px] font-bold" style={{ color: 'var(--c-on-brand)' }}>{saving ? tr('Se trimite…') : submitLabel}</Text>
            </Pressable>
          </View>
        </View>
      </ModalBackdrop>

      <ConfirmDialog
        visible={confirmClub}
        icon="campaign"
        title={counts ? tr('Trimiți către {0}?', { '0': plural(counts.people, tr('persoană'), tr('persoane')) }) : tr('Trimiți către tot clubul?')}
        message={tr('Anunțul ajunge la toți membrii clubului din publicul ales, cu notificare pe telefon.')}
        confirmLabel={tr('Trimite')}
        cancelLabel={tr('Mai verific')}
        onConfirm={() => { setConfirmClub(false); void submit(true); }}
        onCancel={() => setConfirmClub(false)}
      />
      <ConfirmDialog
        visible={confirmDiscard}
        icon="edit"
        title={tr('Renunți la modificări?')}
        message={tr('Schimbările din titlu și mesaj se pierd.')}
        confirmLabel={tr('Renunță la ele')}
        cancelLabel={tr('Continuă editarea')}
        destructive
        onConfirm={() => { setConfirmDiscard(false); onClose(); }}
        onCancel={() => setConfirmDiscard(false)}
      />
    </Modal>
  );
}
