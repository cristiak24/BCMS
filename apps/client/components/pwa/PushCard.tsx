import { useEffect, useRef, useState } from 'react';
import { Pressable, Switch, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import Button from '../ui/Button';
import { ToastHost, useToasts } from '../ui/Toast';
import { FormNotice, ProfileCard } from '../profile/ProfileParts';
import { InstallInstructionsSheet } from './InstallApp';
import { disablePush, enablePush, usePushState, type PushState } from '../../src/pwa/push';
import { isStandalone } from '../../src/pwa/installApp';
import { pushApi, type PushKind } from '../../services/pushApi';
import { parseApiDate, isValidDate } from '../../utils/dates';
import { appLocale, tr } from '../../i18n';

/**
 * Profil → „Notificări pe dispozitiv” (Val 3B). Everything here applies at
 * once — it is about this device, not part of the form's „Salvează”. Hidden
 * when the server has no VAPID keys or the role receives no push.
 */

const KIND_COPY: Record<PushKind, { label: string; hint?: string }> = {
    event_new: { label: tr('Evenimente noi'), hint: tr('Antrenamente, meciuri și cantonamente adăugate în program') },
    event_changed: { label: tr('Program modificat sau anulat') },
    rsvp_reminder: { label: tr('Cereri de confirmare'), hint: tr('Când antrenorul așteaptă răspunsul la un eveniment') },
    payment_overdue: { label: tr('Plăți restante') },
    rsvp_declined: { label: tr('Absențe anunțate'), hint: tr('Când cineva din echipă anunță că nu vine') },
    announcement: { label: tr('Anunțuri'), hint: tr('Anunțurile clubului și ale antrenorului') },
};

function cardDescription(kinds: PushKind[]) {
    if (kinds.length === 1 && kinds[0] === 'announcement') {
        return tr('Anunțurile clubului apar pe ecran, chiar cu aplicația închisă.');
    }
    if (!kinds.some((kind) => kind !== 'rsvp_declined' && kind !== 'announcement')) {
        return tr('Afli pe ecran când cineva anunță că nu vine și când clubul trimite un anunț, chiar cu aplicația închisă.');
    }
    return tr('Schimbările de program, anunțurile, cererile de confirmare și plățile restante apar pe ecran, chiar cu aplicația închisă.');
}

function blockedSteps() {
    const ua = navigator.userAgent;
    if (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && (navigator as any).maxTouchPoints > 1)) {
        return tr('Pe iPhone: Setări → Notificări → BCMS → pornește „Permite notificările”.');
    }
    if (/Android/i.test(ua)) {
        return isStandalone()
            ? tr('Pe Android: ține apăsat pe iconița BCMS → Informații aplicație → Notificări → Permite.')
            : tr('Pe Android: atinge lacătul de lângă adresă → Permisiuni → Notificări → Permite.');
    }
    // Safari on a Mac has no site icon by the address: the switch is in its settings.
    if (/Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|Firefox|OPR/.test(ua)) {
        return tr('Pe Mac, în Safari: Safari → Setări → Site-uri web → Notificări → alege „Permite” la bcms.ro.');
    }
    return tr('Pe calculator: apasă iconița de lângă adresă → Notificări → Permite.');
}

function sinceLabel(value: string | null) {
    const date = parseApiDate(value);
    if (!isValidDate(date)) return null;
    return tr('din {0}', { '0': new Intl.DateTimeFormat(appLocale(), { day: 'numeric', month: 'short' }).format(date) });
}

/** „folosit ultima dată 29 nov., 18:05”: tells two identical phones apart. */
function lastUsedLabel(value: string | null | undefined) {
    if (!value) return tr('nicio notificare primită încă');
    const date = parseApiDate(value);
    if (!isValidDate(date)) return null;
    return tr('folosit ultima dată {0}', { '0': new Intl.DateTimeFormat(appLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date) });
}

/** How long „Anulează” stays on the toast before a removed device is really removed. */
const REMOVE_UNDO_MS = 5000;

function StatusPill({ tone, label }: { tone: 'success' | 'warning'; label: string }) {
    return (
        <View
            className="self-start flex-row items-center gap-1.5 rounded-full px-2.5 py-1"
            style={{ backgroundColor: tone === 'success' ? 'var(--c-success-bg)' : 'var(--c-warning-bg)' }}
        >
            <View className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: tone === 'success' ? 'var(--c-success-fg)' : 'var(--c-warning-fg)' }} />
            <Text className="text-[12px] font-semibold" style={{ color: tone === 'success' ? 'var(--c-success-fg)' : 'var(--c-warning-fg)' }}>{label}</Text>
        </View>
    );
}

function Note({ children }: { children: string }) {
    return (
        <View className="flex-row items-start gap-2.5 rounded-[12px] border px-3.5 py-3" style={{ backgroundColor: 'var(--c-surface-2)', borderColor: 'var(--c-border-soft)' } as any}>
            <MaterialIcons name="info-outline" size={16} color="var(--c-muted)" />
            <Text className="text-[13px] flex-1" style={{ color: 'var(--c-ink-soft)' }}>{children}</Text>
        </View>
    );
}

function SubHeading({ children }: { children: string }) {
    return <Text className="text-[11px] font-semibold uppercase tracking-[0.05em]" style={{ color: 'var(--c-muted)' }}>{children}</Text>;
}

function ActiveBody({ state, setState }: { state: PushState; setState: (updater: (s: PushState) => PushState) => void }) {
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [testing, setTesting] = useState(false);
    const [stopping, setStopping] = useState(false);

    const toggle = async (kind: PushKind, value: boolean) => {
        setError(null);
        setNotice(null);
        setState((s) => ({ ...s, preferences: { ...s.preferences, [kind]: value } }));
        try {
            const saved = await pushApi.setPreferences({ [kind]: value });
            setState((s) => ({ ...s, preferences: saved.preferences }));
        } catch {
            setState((s) => ({ ...s, preferences: { ...s.preferences, [kind]: !value } }));
            setError(tr('Preferința nu s-a salvat. Încearcă din nou.'));
        }
    };

    const sendTest = async () => {
        if (!state.currentEndpoint) return;
        setTesting(true);
        setError(null);
        setNotice(null);
        try {
            await pushApi.test(state.currentEndpoint);
            setNotice(tr('Am trimis notificarea. Ar trebui să apară în câteva secunde.'));
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : tr('Notificarea de probă nu a putut fi trimisă.'));
        } finally {
            setTesting(false);
        }
    };

    // „Elimină” hides the row at once and removes it on the server after 5 s,
    // unless „Anulează” on the toast puts it back (audit P3-5).
    const { toasts, showToast, dismissToast } = useToasts();
    const pending = useRef(new Map<number, { timer: ReturnType<typeof setTimeout>; toastId: number }>());

    const commitRemove = async (device: PushState['devices'][number]) => {
        pending.current.delete(device.id);
        try {
            await pushApi.removeDevice(device.id);
        } catch {
            setState((s) => (s.devices.some((d) => d.id === device.id) ? s : { ...s, devices: [...s.devices, device] }));
            setError(tr('Dispozitivul nu a putut fi eliminat.'));
        }
    };

    const undoRemove = (device: PushState['devices'][number]) => {
        const entry = pending.current.get(device.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        dismissToast(entry.toastId);
        pending.current.delete(device.id);
        setState((s) => (s.devices.some((d) => d.id === device.id) ? s : { ...s, devices: [...s.devices, device] }));
    };

    const remove = (id: number) => {
        const device = state.devices.find((d) => d.id === id);
        if (!device) return;
        setError(null);
        setState((s) => ({ ...s, devices: s.devices.filter((d) => d.id !== id) }));
        const timer = setTimeout(() => void commitRemove(device), REMOVE_UNDO_MS);
        const toastId = showToast({
            variant: 'info',
            message: tr('Am eliminat „{0}”.', { '0': device.label || tr('Dispozitiv') }),
            duration: REMOVE_UNDO_MS,
            action: { label: tr('Anulează'), onPress: () => undoRemove(device) },
        });
        pending.current.set(id, { timer, toastId });
    };

    // Leaving the page doesn't cancel a removal: it is sent right away.
    useEffect(() => () => {
        for (const [id, entry] of pending.current) {
            clearTimeout(entry.timer);
            void pushApi.removeDevice(id).catch(() => undefined);
        }
        pending.current.clear();
    }, []);

    const stop = async () => {
        setStopping(true);
        await disablePush();
        setStopping(false);
    };

    return (
        <View className="gap-3">
            <StatusPill tone="success" label={tr('Active pe acest dispozitiv')} />

            <SubHeading>{tr('Ce primești')}</SubHeading>
            <View className="rounded-[12px] border overflow-hidden" style={{ backgroundColor: 'var(--c-surface-2)', borderColor: 'var(--c-border-soft)' } as any}>
                {state.kinds.map((kind, index) => {
                    const copy = KIND_COPY[kind];
                    const on = state.preferences[kind] !== false;
                    return (
                        <View
                            key={kind}
                            className={`flex-row items-center gap-3 px-3.5 py-2.5 ${index ? 'border-t' : ''}`}
                            style={{ borderColor: 'var(--c-border-soft)' } as any}
                        >
                            <View className="flex-1 min-w-0">
                                <Text className="text-[13.5px] font-semibold" style={{ color: 'var(--c-ink)' }}>{copy.label}</Text>
                                {copy.hint ? <Text className="t-meta mt-0.5" style={{ color: 'var(--c-muted)' }}>{copy.hint}</Text> : null}
                            </View>
                            <Switch value={on} onValueChange={(value: boolean) => void toggle(kind, value)} accessibilityLabel={copy.label} />
                        </View>
                    );
                })}
            </View>

            {state.devices.length ? (
                <>
                    <SubHeading>{tr('Dispozitivele tale')}</SubHeading>
                    <View className="rounded-[12px] border overflow-hidden" style={{ backgroundColor: 'var(--c-surface-2)', borderColor: 'var(--c-border-soft)' } as any}>
                        {state.devices.map((device, index) => {
                            const current = device.endpoint === state.currentEndpoint;
                            const since = sinceLabel(device.createdAt);
                            const meta = [current ? tr('Acesta') : null, since, lastUsedLabel(device.lastUsedAt)].filter(Boolean).join(' · ');
                            return (
                                <View
                                    key={device.id}
                                    className={`flex-row items-center gap-3 px-3.5 py-2.5 ${index ? 'border-t' : ''}`}
                                    style={{ borderColor: 'var(--c-border-soft)' } as any}
                                >
                                    <MaterialIcons name={current ? 'smartphone' : 'devices'} size={17} color="var(--c-muted)" />
                                    <View className="flex-1 min-w-0">
                                        <Text className="text-[13.5px] font-semibold" numberOfLines={1} style={{ color: 'var(--c-ink)' }}>{device.label || tr('Dispozitiv')}</Text>
                                        {meta ? <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{meta}</Text> : null}
                                    </View>
                                    {!current ? (
                                        <Pressable
                                            onPress={() => remove(device.id)}
                                            accessibilityRole="button"
                                            accessibilityLabel={tr('Elimină {0}', { '0': device.label || tr('Dispozitiv') })}
                                            className="ui-press hit-44 px-2 py-1 rounded-[8px]"
                                        >
                                            <Text className="text-[13px] font-semibold" style={{ color: 'var(--c-muted)' }}>{tr('Elimină')}</Text>
                                        </Pressable>
                                    ) : null}
                                </View>
                            );
                        })}
                    </View>
                </>
            ) : null}

            {/* The page's „Salvează” bar sits right under this card: say this one
                needs none (audit P3-7). */}
            <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Ce schimbi aici se salvează imediat.')}</Text>
            <ToastHost toasts={toasts} onDismiss={dismissToast} />
            {notice ? <FormNotice tone="success" message={notice} /> : null}
            {error ? <FormNotice tone="danger" message={error} /> : null}

            <View className="flex-row flex-wrap items-center gap-2">
                <Button label={tr('Trimite o notificare de probă')} icon="send" onPress={() => void sendTest()} loading={testing} />
                <Button label={tr('Oprește pe acest dispozitiv')} variant="ghost" onPress={() => void stop()} loading={stopping} />
            </View>
        </View>
    );
}

export default function PushCard() {
    const { state, setState, reload } = usePushState();
    const [installOpen, setInstallOpen] = useState(false);
    const [enabling, setEnabling] = useState(false);
    const [error, setError] = useState<string | null>(null);

    if (state.loading || !state.serverEnabled || !state.kinds.length) return null;

    const enable = async () => {
        if (!state.publicKey) return;
        setEnabling(true);
        setError(null);
        // Straight from the tap: iOS shows the dialog only inside the gesture.
        const result = await enablePush(state.publicKey);
        setEnabling(false);
        if (result === 'failed') setError(tr('Notificările nu au putut fi activate. Încearcă din nou.'));
        await reload();
    };

    let body;
    if (state.support === 'ios-not-installed') {
        body = (
            <View className="gap-3">
                <Note>{tr('Pe iPhone, notificările vin doar din aplicația adăugată pe ecranul principal (iOS 16.4 sau mai nou). După instalare, deschide BCMS de pe ecranul principal și activează-le de aici.')}</Note>
                <Button label={tr('Cum instalez aplicația')} icon="smartphone" onPress={() => setInstallOpen(true)} />
                <InstallInstructionsSheet visible={installOpen} onClose={() => setInstallOpen(false)} />
            </View>
        );
    } else if (state.support === 'ios-too-old') {
        body = <Note>{tr('Actualizează iPhone-ul la iOS 16.4 sau mai nou ca să primești notificări.')}</Note>;
    } else if (state.support === 'unsupported') {
        body = <Note>{tr('Browserul acesta nu poate primi notificări. Deschide bcms.ro în Chrome, Edge, Firefox sau Safari.')}</Note>;
    } else if (state.currentEndpoint) {
        body = <ActiveBody state={state} setState={setState} />;
    } else if (state.permission === 'denied') {
        body = (
            <View className="gap-3">
                <StatusPill tone="warning" label={tr('Blocate din browser')} />
                <Text className="text-[13px]" style={{ color: 'var(--c-ink-soft)' }}>{tr('Ca să le primești, permite notificările pentru bcms.ro în setările dispozitivului.')}</Text>
                <Note>{blockedSteps()}</Note>
                <Button label={tr('Am schimbat setarea, verifică din nou')} icon="refresh" onPress={() => void reload()} />
            </View>
        );
    } else {
        body = (
            <View className="gap-2.5">
                <Button label={tr('Activează pe acest dispozitiv')} variant="primary" icon="notifications-active" onPress={() => void enable()} loading={enabling} />
                {error ? <FormNotice tone="danger" message={error} /> : (
                    <Text className="t-meta" style={{ color: 'var(--c-muted)' }}>{tr('Browserul îți va cere permisiunea. Le poți opri oricând de aici.')}</Text>
                )}
            </View>
        );
    }

    return (
        <ProfileCard icon="notifications-active" tone="sky" title={tr('Notificări pe dispozitiv')} description={cardDescription(state.kinds)}>
            {body}
        </ProfileCard>
    );
}
