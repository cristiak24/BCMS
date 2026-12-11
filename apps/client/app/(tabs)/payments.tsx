import { parseApiDate } from '@/utils/dates';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, View } from '@/src/web/reactNative';
import { MaterialIcons } from '@/src/web/expoVectorIcons';
import { useLocalSearchParams, useRouter } from '@/src/web/expoRouter';
import * as Linking from '@/src/web/linking';
import * as WebBrowser from '@/src/web/webBrowser';
import { Navigate } from 'react-router-dom';
import { Skeleton } from '../../components/ui/Skeleton';
import { EmptyState, ErrorState } from '../../components/ui/ScreenState';
import PageContainer from '../../components/ui/PageContainer';
import PageHero from '../../components/admin/PageHero';
import Button from '../../components/ui/Button';
import SectionHeader from '../../components/ui/SectionHeader';
import Pagination, { usePagination } from '../../components/ui/Pagination';
import { DenseList, DenseRow } from '../../components/ui/DenseList';
import { useResponsive } from '../../hooks/useResponsive';
import { useSession } from '../../context/AuthContext';
import { openPaymentProof } from '../../utils/paymentProof';
import { normalizeRole } from '../../utils/authSession';
import {
  financeApi,
  PlayerPaymentFee,
  PlayerPaymentMethod,
  PlayerPaymentSummary,
  PlayerPaymentTransaction,
} from '../../services/financeApi';

import { tr, appLocale, trServer } from '../../i18n';
import { loadFailureMessage } from '../../utils/errorMessages';
type ActionTarget = 'all' | 'setup' | string | null;

const TRANSACTIONS_PAGE_SIZE = 10;

function formatCurrency(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat(currency.toLowerCase() === 'ron' ? appLocale() : 'en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency.toUpperCase()}`;
  }
}

function formatDate(value?: string | null) {
  if (!value) {
    return tr('Programat');
  }

  const date = parseApiDate(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(appLocale(), {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

function getReturnUrl() {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/payments`;
  }

  return Linking.createURL('/payments');
}

async function openStripeUrl(url: string | null) {
  if (!url) {
    throw new Error(tr('Stripe nu a returnat un URL de plată.'));
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.location.href = url;
    return;
  }

  await WebBrowser.openBrowserAsync(url);
}

function formatDueDate(value: string | null) {
  if (!value) return null;
  const date = parseApiDate(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(appLocale(), { day: 'numeric', month: 'short' }).format(date);
}

/**
 * One fee, a row of the „De plată” list. The title wraps to two lines: on a
 * phone it was cut exactly where fees differ („Contribuție antrename…” × 2).
 * `online` false (no online payment at the club): no pay button at all — seven
 * disabled ones only said what can't be done.
 */
function FeeRow({
  fee,
  busy,
  onPay,
  online,
}: {
  fee: PlayerPaymentFee;
  busy: boolean;
  onPay: () => void;
  online: boolean;
}) {
  const due = formatDueDate(fee.dueDate);
  const overdue = fee.status === 'overdue';
  // An older server sends 'failed' for a row whose Stripe attempt failed.
  const failed = fee.status === 'failed' || overdue;
  // Still owed is `amount`; a partial payment already made is shown next to it.
  const partlyPaid = fee.paidAmount ? tr('achitat {0} din {1}', { '0': formatCurrency(fee.paidAmount, fee.currency), '1': formatCurrency(fee.amount + fee.paidAmount, fee.currency) }) : null;

  return (
    <DenseRow>
      <View className="flex-1 min-w-0">
        <View className="flex-row items-start gap-1.5">
          {failed ? <MaterialIcons name="error-outline" size={16} color="var(--c-danger-fg)" style={{ marginTop: 2 }} /> : null}
          <Text className="text-[14.5px] font-bold leading-5 flex-1 min-w-0" style={{ color: 'var(--c-ink)' }} numberOfLines={2}>{trServer(fee.label)}</Text>
        </View>
        <Text className="t-meta mt-0.5" style={{ color: failed ? 'var(--c-danger-fg)' : 'var(--c-muted)' }} numberOfLines={2}>
          {overdue
            ? [(due ? tr('Restanță din {due}', { due }) : tr('Restanță')), partlyPaid].filter(Boolean).join(' · ')
            : failed
              ? tr('Plata a eșuat — încearcă din nou')
              : [due ? tr('Scadență {due}', { due }) : null, partlyPaid ?? trServer(fee.description)].filter(Boolean).join(' · ')}
        </Text>
      </View>

      <View className="items-end gap-1.5 md:flex-row md:items-center md:gap-3 shrink-0">
        <Text className="t-num text-[15px] font-bold" style={{ color: 'var(--c-ink)' }}>
          {formatCurrency(fee.amount, fee.currency)}
        </Text>
        {online ? (
          <Pressable
            onPress={onPay}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={tr('Plătește {0}', { '0': trServer(fee.label) })}
            className="ui-press h-10 px-3.5 rounded-[10px] items-center justify-center border"
            style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border-strong)' } as any}
          >
            {busy ? (
              <ActivityIndicator size="small" color="var(--c-brand-fg)" />
            ) : (
              <Text className="text-[13px] font-semibold" style={{ color: 'var(--c-brand-fg)' }}>{tr('Plătește')}</Text>
            )}
          </Pressable>
        ) : null}
      </View>
    </DenseRow>
  );
}

function PaymentMethodCard({ method }: { method: PlayerPaymentMethod }) {
  // `capitalize` used to sit on the whole sentence, which title-cased every
  // word — "Visa Care Se Termină În 4242". Only the brand needs casing, and
  // it gets it on its own span.
  const brand = method.brand ? method.brand.charAt(0).toUpperCase() + method.brand.slice(1) : 'Card';

  return (
    <View
      className="rounded-[14px] border p-4"
      style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)' } as any}
    >
      <View className="flex-row items-center gap-3">
        <View
          className="h-9 w-12 rounded-[8px] items-center justify-center shrink-0"
          style={{ backgroundColor: 'var(--c-brand-surface)' }}
        >
          <Text className="text-[10px] font-bold" style={{ color: 'var(--c-on-brand)' }}>{String(method.brand ?? '').toUpperCase()}</Text>
        </View>
        <View className="flex-1 min-w-0">
          <Text className="text-[14px] font-bold" style={{ color: 'var(--c-ink)' }} numberOfLines={1}>
            {brand} •••• {method.last4}
          </Text>
          <Text className="text-[12px] font-medium mt-0.5" style={{ color: 'var(--c-muted)' }}>
            {method.isDefault ? tr('Principal') : tr('Salvat')}{method.expMonth && method.expYear ? ` · Exp. ${String(method.expMonth).padStart(2, '0')}/${method.expYear}` : ''}
          </Text>
        </View>
      </View>
    </View>
  );
}

function TransactionRow({
  transaction,
  onOpenReceipt,
}: {
  transaction: PlayerPaymentTransaction;
  onOpenReceipt?: () => void;
}) {
  const isSuccess = transaction.status === 'success';

  return (
    <View className="flex-row items-center gap-3 md:gap-4 border-t px-3 md:px-4 py-3" style={{ borderColor: 'var(--c-border)' } as any}>
      {/* Status-tinted: the "Status" column is hidden below md, so on a phone
          a failed payment was visually identical to a successful one. The icon
          carries that signal at every width. */}
      {/* md+: on a phone the status word under the label carries it, and the
          tile only squeezed the label into four lines. */}
      <View
        className="hidden md:flex h-9 w-9 rounded-[10px] items-center justify-center shrink-0"
        style={{ backgroundColor: isSuccess ? 'var(--c-surface-3)' : 'var(--c-danger-bg)' }}
      >
        <MaterialIcons
          name={isSuccess ? 'receipt-long' : 'error-outline'}
          size={17}
          color={isSuccess ? 'var(--c-ink-soft)' : 'var(--c-danger-fg)'}
        />
      </View>

      {/* numberOfLines=2: the date/status columns only show at md+, so on
          mobile this column is the icon-to-amount sliver and 1 line truncated
          ordinary-length labels mid-word ("May Traini..."). */}
      <View className="flex-[2] min-w-0">
        <Text className="text-[14px] font-bold" style={{ color: 'var(--c-ink)' }} numberOfLines={2}>{trServer(transaction.label)}</Text>
        <Text className="text-[12px] font-medium mt-0.5" style={{ color: 'var(--c-muted)' }} numberOfLines={1}>{trServer(transaction.description)}</Text>
        {/* Phones: date + status under the label (those columns are md+). */}
        <View className="flex-row items-center gap-1.5 mt-1 md:hidden">
          <Text className="text-[12px] font-medium" style={{ color: 'var(--c-faint)' }}>{formatDate(transaction.date)}</Text>
          <Text className="text-[12px]" style={{ color: 'var(--c-faint)' }}>·</Text>
          <Text className="text-[12px] font-semibold" style={{ color: isSuccess ? 'var(--c-success-fg)' : 'var(--c-danger-fg)' }}>
            {isSuccess ? tr('Reușită') : tr('Eșuată')}
          </Text>
        </View>
      </View>

      <Text className="hidden md:flex flex-1 text-[13px] font-medium" style={{ color: 'var(--c-ink-soft)' }}>
        {formatDate(transaction.date)}
      </Text>

      {/* The pill used to carry flex-1, so a 7-character status stretched to
          fill a ~400px column. It hugs its label now; the column still
          reserves the space. */}
      <View className="hidden md:flex flex-1">
        <View
          className="self-start rounded-full px-2.5 py-1"
          style={{ backgroundColor: isSuccess ? 'var(--c-success-bg)' : 'var(--c-danger-bg)' }}
        >
          <Text
            className="text-[11px] font-semibold"
            style={{ color: isSuccess ? 'var(--c-success-fg)' : 'var(--c-danger-fg)' }}
          >
            {isSuccess ? tr('Reușită') : tr('Eșuată')}
          </Text>
        </View>
      </View>

      <Text className="md:min-w-[98px] text-right text-[14px] font-bold shrink-0 t-num" style={{ color: 'var(--c-ink)' }}>
        {formatCurrency(transaction.amount, transaction.currency)}
      </Text>

      {onOpenReceipt ? (
        <Pressable
          onPress={onOpenReceipt}
          accessibilityRole="button"
          accessibilityLabel={tr('Dovada de plată')}
          className="ui-press h-10 w-10 rounded-[10px] items-center justify-center shrink-0 border"
          style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)' } as any}
        >
          <MaterialIcons name="receipt" size={17} color="var(--c-ink-soft)" />
        </Pressable>
      ) : null}
    </View>
  );
}

function PlayerPaymentsScreen() {
  const router = useRouter();
  const { isMobile } = useResponsive();
  const params = useLocalSearchParams<{
    payment_session_id?: string;
    setup_session_id?: string;
    payment_status?: string;
  }>();
  const handledSessions = useRef(new Set<string>());
  const [summary, setSummary] = useState<PlayerPaymentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionTarget, setActionTarget] = useState<ActionTarget>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Red only for a restanță; a fee that is merely due („Scadent în 11 zile”) is amber.
  const hasOverdue = summary?.fees.some((fee) => fee.status === 'overdue' && fee.amount > 0) ?? false;
  const dueTone = !summary?.outstandingAmount
    ? { bg: 'var(--c-success-bg)', fg: 'var(--c-success-fg)' }
    : hasOverdue
      ? { bg: 'var(--c-danger-bg)', fg: 'var(--c-danger-fg)' }
      : { bg: 'var(--c-warning-bg)', fg: 'var(--c-warning-fg)' };
  const payableFees = useMemo(
    () => summary?.fees.filter((fee) => fee.amount > 0) ?? [],
    [summary]
  );

  const transactions = summary?.transactions ?? [];
  const transactionsPager = usePagination(transactions, TRANSACTIONS_PAGE_SIZE, `${transactions.length}`);

  const loadSummary = useCallback(async (showRefreshing = false) => {
    if (showRefreshing) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    setError(null);

    try {
      setSummary(await financeApi.getPlayerPaymentSummary());
    } catch (err) {
      // Never render the server's message: this endpoint returns internal
      // failures verbatim (handleRouteError), which put strings like "Could not
      // load the default credentials..." straight into the UI. Log the real
      // error, show the player something actionable.
      console.error('[payments] Failed to load player payment summary:', err);
      // loadFailureMessage keeps our own sentences (no signal, a 4xx) and
      // turns anything else into the plain server one.
      setError(`${tr('Plățile nu au putut fi încărcate.')} ${loadFailureMessage(err)}`);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    const paymentSessionId = typeof params.payment_session_id === 'string' ? params.payment_session_id : null;
    const setupSessionId = typeof params.setup_session_id === 'string' ? params.setup_session_id : null;
    const cancelled = params.payment_status === 'cancelled';

    if (cancelled) {
      setNotice(tr('Plată anulată.'));
      router.replace('/payments' as any);
      return;
    }

    const confirmPayment = async (sessionId: string) => {
      if (handledSessions.current.has(sessionId)) {
        return;
      }

      handledSessions.current.add(sessionId);
      setActionTarget('all');
      try {
        await financeApi.confirmPlayerCheckoutSession(sessionId);
        setNotice(tr('Plată confirmată.'));
        await loadSummary(true);
        router.replace('/payments' as any);
      } catch (err) {
        console.error('[payments] Failed to confirm checkout session:', err);
        setError(tr('Nu s-a putut confirma plata.'));
      } finally {
        setActionTarget(null);
      }
    };

    const confirmSetup = async (sessionId: string) => {
      if (handledSessions.current.has(sessionId)) {
        return;
      }

      handledSessions.current.add(sessionId);
      setActionTarget('setup');
      try {
        await financeApi.confirmPlayerSetupSession(sessionId);
        setNotice(tr('Metodă de plată adăugată.'));
        await loadSummary(true);
        router.replace('/payments' as any);
      } catch (err) {
        console.error('[payments] Failed to confirm setup session:', err);
        setError(tr('Nu s-a putut confirma metoda de plată.'));
      } finally {
        setActionTarget(null);
      }
    };

    if (paymentSessionId) {
      void confirmPayment(paymentSessionId);
      return;
    }

    if (setupSessionId) {
      void confirmSetup(setupSessionId);
    }
  }, [loadSummary, params.payment_session_id, params.payment_status, params.setup_session_id, router]);

  const startCheckout = async (feeIds?: string[]) => {
    const target = feeIds?.[0] ?? 'all';
    setActionTarget(target);
    setError(null);
    setNotice(null);

    try {
      const session = await financeApi.createPlayerCheckoutSession(feeIds, getReturnUrl());
      await openStripeUrl(session.url);
    } catch (err) {
      console.error('[payments] Failed to start checkout:', err);
      setError(tr('Nu s-a putut porni Stripe Checkout.'));
    } finally {
      setActionTarget(null);
    }
  };

  const addPaymentMethod = async () => {
    setActionTarget('setup');
    setError(null);
    setNotice(null);

    try {
      const session = await financeApi.createPlayerSetupSession(getReturnUrl());
      await openStripeUrl(session.url);
    } catch (err) {
      console.error('[payments] Failed to open card setup:', err);
      setError(tr('Nu s-a putut deschide configurarea cardului Stripe.'));
    } finally {
      setActionTarget(null);
    }
  };

  // Opens a single receipt from a direct click, one URL per call — browsers
  // block window.open() calls made in a forEach loop after the first popup,
  // so receipts are opened one at a time from their own row instead of in bulk.
  const { session } = useSession();

  const openReceipt = (url: string) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.open(url, '_blank');
      return;
    }

    void WebBrowser.openBrowserAsync(url);
  };

  const online = Boolean(summary?.stripe.configured);

  // The skeleton lives inside the real page container and mirrors the balance
  // panel / fees / history stack, so nothing shifts when the summary arrives.
  if (loading) {
    return (
      <ScrollView className="flex-1 bg-[var(--c-bg)]" contentContainerClassName="pb-20">
        <PageContainer accessibilityRole="progressbar" accessibilityLabel={tr('Se încarcă finanțele')}>
          <View className="flex-row items-start justify-between gap-4 mb-8">
            <View>
              <Skeleton className="h-9 w-44" />
              <Skeleton className="h-4 w-56 mt-3" />
            </View>
            <Skeleton className="h-12 w-12 rounded-full" />
          </View>

          <View className="flex-col xl:flex-row gap-4 mb-6">
            <Skeleton className="flex-[2]  rounded-[16px]" />
            <Skeleton className="flex-1  rounded-[16px]" />
          </View>

          <View className="mb-14">
            <Skeleton className="h-8 w-52 mb-4" />
            <View className="flex-row flex-wrap gap-4">
              <Skeleton className="h-[190px] flex-1 min-w-[260px] rounded-[16px]" />
              <Skeleton className="h-[190px] flex-1 min-w-[260px] rounded-[16px]" />
            </View>
          </View>

          <View>
            <Skeleton className="h-8 w-60 mb-6" />
            <Skeleton className="h-[280px] w-full rounded-[16px]" />
          </View>
        </PageContainer>
      </ScrollView>
    );
  }

  // A failure with nothing cached is terminal for the screen, so it gets the shared
  // error state with a retry. A failure that still has a summary behind it stays the
  // inline banner below — losing the data the player can still act on would be worse.
  if (error && !summary) {
    return (
      <ScrollView className="flex-1 bg-[var(--c-bg)]" contentContainerClassName="pb-20">
        <PageContainer>
          <ErrorState
            title={tr('Nu am putut încărca finanțele')}
            message={error}
            actionLabel={tr('Reîncearcă')}
            onAction={() => loadSummary(true)}
          />
        </PageContainer>
      </ScrollView>
    );
  }

  return (
    <ScrollView className="flex-1 bg-[var(--c-bg)]" contentContainerClassName="pb-20">
      <PageContainer>
        <PageHero
          eyebrow={tr('Cotizații')}
          title={tr('Plăți')}
          subtitle={online ? tr('Cotizații, carduri salvate și istoricul plăților.') : tr('Ce ai de plătit și ce ai plătit.')}
          actions={
            <Pressable
              onPress={() => loadSummary(true)}
              accessibilityRole="button"
              accessibilityLabel={tr('Reîmprospătează')}
              className="ui-press hidden sm:flex w-10 h-10 rounded-[11px] border items-center justify-center"
              style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)' } as any}
            >
              {refreshing ? <ActivityIndicator size="small" color="var(--c-brand-fg)" /> : <MaterialIcons name="refresh" size={17} color="var(--c-ink-soft)" />}
            </Pressable>
          }
        >
          <View className="rounded-[14px] border px-4 py-3.5 flex-col md:flex-row md:items-center gap-3.5 md:gap-6" style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)', boxShadow: 'var(--e-sm)' } as any}>
            <View className="flex-1 min-w-0">
              <View className="flex-row items-center gap-2.5">
                <View
                  className="rounded-full px-2.5 py-1"
                  style={{ backgroundColor: dueTone.bg }}
                >
                  <Text
                    className="text-[11px] font-semibold"
                    style={{ color: dueTone.fg }}
                  >
                    {summary?.dueLabel ? trServer(summary.dueLabel) : tr('Achitat')}
                  </Text>
                </View>
                <Text className="text-[12.5px] font-medium" style={{ color: 'var(--c-muted)' }}>
                  {summary?.billingCycle ?? tr('Ciclu curent')}
                </Text>
              </View>

              {/* One accent on this page: ink for the figure, indigo only on
                  the action. */}
              <Text className="t-label mt-3" style={{ color: 'var(--c-muted)' }}>{tr('Sold de plată')}</Text>
              <Text className="f-display t-num text-[28px] font-extrabold mt-0.5 leading-tight" style={{ color: 'var(--c-ink-strong)', letterSpacing: '-0.03em' } as any}>
                {formatCurrency(summary?.outstandingAmount ?? 0, summary?.currency ?? 'ron')}
              </Text>
            </View>

            {online ? (
              <View className="w-full md:w-[240px]">
                <Button
                  variant="primary"
                  icon="payments"
                  label={tr('Plătește tot')}
                  loading={actionTarget === 'all'}
                  disabled={!payableFees.length || actionTarget === 'all'}
                  onPress={() => startCheckout()}
                />
                <Text className="t-meta mt-2 text-center" style={{ color: 'var(--c-muted)' }}>
                  {summary?.autoPayNote ?? tr('Plăți procesate securizat prin Stripe.')}
                </Text>
              </View>
            ) : (
              // What the family can do instead — the old banner spoke of
              // „cheile Stripe”, which only the club can act on.
              <View className="w-full md:w-[300px] flex-row items-start gap-2.5 rounded-[12px] px-3.5 py-3" style={{ backgroundColor: 'var(--c-surface-2)' }}>
                <MaterialIcons name="info-outline" size={17} color="var(--c-muted)" style={{ marginTop: 1 }} />
                <Text className="text-[13px] font-medium leading-5 flex-1" style={{ color: 'var(--c-ink-soft)' }}>{tr('Plata online nu e activă la club. Plătești cash sau prin transfer, la club; plata apare aici după ce clubul o înregistrează.')}</Text>
              </View>
            )}
          </View>
        </PageHero>

        {error ? (
          <View className="mb-4 rounded-[14px] border px-4 py-3 flex-row items-center gap-3" style={{ backgroundColor: 'var(--c-danger-bg)', borderColor: 'var(--c-danger-border)' } as any} accessibilityRole="alert">
            <MaterialIcons name="error-outline" size={19} color="var(--c-danger-fg)" />
            <Text className="text-[13px] font-semibold flex-1" style={{ color: 'var(--c-danger-fg)' }}>{error}</Text>
          </View>
        ) : null}

        {notice ? (
          <View className="ui-rise mb-4 rounded-[14px] border px-4 py-3 flex-row items-center gap-3" style={{ backgroundColor: 'var(--c-success-bg)', borderColor: 'var(--c-success-border)' } as any} accessibilityRole="alert">
            <MaterialIcons name="check-circle" size={19} color="var(--c-success-fg)" />
            <Text className="text-[13px] font-semibold flex-1" style={{ color: 'var(--c-success-fg)' }}>{notice}</Text>
          </View>
        ) : null}

        {/* Saved cards only matter when the club takes online payments. */}
        {online || summary?.paymentMethods.length ? (
        <View className="mb-6">
          <View className="w-full">
            <View className="flex-row items-center justify-between mb-3">
              <Text className="f-display text-[16px] font-bold" style={{ color: 'var(--c-ink-strong)', letterSpacing: '-0.02em' } as any}>{tr('Metode de plată')}</Text>
              {online ? (
                <Button
                  icon="credit-card"
                  label={actionTarget === 'setup' ? tr('Se deschide') : tr('Adaugă card')}
                  loading={actionTarget === 'setup'}
                  disabled={actionTarget === 'setup'}
                  onPress={addPaymentMethod}
                />
              ) : null}
            </View>

            <View className="gap-2.5">
              {summary?.paymentMethods.length ? (
                summary.paymentMethods.map((method) => <PaymentMethodCard key={method.id} method={method} />)
              ) : (
                <EmptyState
                  icon="credit-card-off"
                  compact
                  title={tr('Niciun card salvat')}
                  message={tr('Adaugă o metodă de plată pentru a plăti mai rapid.')}
                />
              )}
            </View>

            <Text className="text-[12px] font-medium mt-3" style={{ color: 'var(--c-faint)' }}>{tr('Datele tale de plată sunt criptate și stocate de Stripe.')}</Text>
          </View>
        </View>
        ) : null}

        <View className="mb-6">
          <SectionHeader
            title={tr('De plată')}
            subtitle={tr('Restanțele, apoi taxele care urmează.')}
            isMobile={isMobile}
          />
          {payableFees.length ? (
            <DenseList label={tr('De plată')}>
              {payableFees.map((fee) => (
                <FeeRow
                  key={fee.id}
                  fee={fee}
                  busy={actionTarget === fee.id}
                  online={online}
                  onPay={() => startCheckout([fee.id])}
                />
              ))}
            </DenseList>
          ) : (
            <EmptyState
              icon="check-circle"
              compact
              title={tr('Nicio taxă viitoare')}
              message={tr('Nu ai taxe de achitat în acest moment.')}
            />
          )}
        </View>

        <View>
          <SectionHeader
            title={tr('Istoric tranzacții')}
            subtitle={tr('Plățile efectuate și chitanțele lor.')}
            isMobile={isMobile}
          />

          <View
            className="rounded-[16px] border overflow-hidden"
            style={{ backgroundColor: 'var(--c-surface)', borderColor: 'var(--c-border)' } as any}
          >
            <View
              className="hidden md:flex flex-row items-center gap-4 px-4 py-3"
              style={{ backgroundColor: 'var(--c-surface-2)' }}
            >
              <Text className="flex-[2] t-label" style={{ color: 'var(--c-muted)' }}>{tr('Tranzacție')}</Text>
              <Text className="flex-1 t-label" style={{ color: 'var(--c-muted)' }}>{tr('Dată')}</Text>
              <Text className="flex-1 t-label" style={{ color: 'var(--c-muted)' }}>{tr('Stare')}</Text>
              <Text className="min-w-[98px] text-right t-label" style={{ color: 'var(--c-muted)' }}>{tr('Sumă')}</Text>
              {/* Over the receipt buttons, so „Sumă” sits above the amounts. */}
              {transactions.some((transaction) => transaction.receiptUrl || transaction.status === 'success') ? <View className="w-10 shrink-0" /> : null}
            </View>

            {transactions.length ? (
              transactionsPager.pageItems.map((transaction) => (
                <TransactionRow
                  key={transaction.id}
                  transaction={transaction}
                  onOpenReceipt={transaction.receiptUrl
                    ? () => openReceipt(transaction.receiptUrl as string)
                    : transaction.status === 'success' && Platform.OS === 'web'
                      ? () => openPaymentProof({ clubName: session?.clubName ?? null, playerName: summary?.playerName ?? '', transaction })
                      : undefined}
                />
              ))
            ) : (
              <EmptyState
                icon="receipt-long"
                compact
                title={tr('Nicio tranzacție încă')}
                message={tr('Plățile efectuate apar aici, împreună cu chitanțele.')}
              />
            )}
          </View>

          {transactions.length > TRANSACTIONS_PAGE_SIZE ? (
            <Pagination
              page={transactionsPager.page}
              totalPages={transactionsPager.totalPages}
              onPageChange={transactionsPager.setPage}
              rangeStart={transactionsPager.rangeStart}
              rangeEnd={transactionsPager.rangeEnd}
              total={transactionsPager.total}
              itemNoun={tr('tranzacții')}
            />
          ) : null}
        </View>
      </PageContainer>
    </ScrollView>
  );
}

export default function PaymentsScreen() {
  const { session } = useSession();

  // A coach's squads are at /coach/teams — this route rendered them inline for
  // years, so keep the old path pointing at the new one.
  if (normalizeRole(session?.role) === 'coach') {
    return <Navigate to="/coach/teams" replace />;
  }

  return <PlayerPaymentsScreen />;
}
