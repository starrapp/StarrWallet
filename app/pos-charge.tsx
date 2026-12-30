/**
 * Point of Sale Charge Screen
 *
 * The screen the customer sees: an optional tip, then a Lightning invoice for
 * the sale, then "Paid" when the payment arrives.
 */

import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { View, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ContentColumn } from '@/components';
import { Button, Text, Input } from '@/components/ui';
import { QRDisplay } from '@/components/wallet';
import { BreezService, formatSdkError } from '@/services/breez';
import { useWalletStore } from '@/stores/walletStore';
import { usePosStore } from '@/stores/posStore';
import { useColors } from '@/contexts';
import { spacing, layout } from '@/theme';
import { useResponsive } from '@/hooks';
import { formatAmountStr, formatFiat } from '@/utils/format';
import {
  SATS,
  TIP_PERCENTAGES,
  PosError,
  buildSaleRecord,
  computeCharge,
  describeLines,
  isPaymentFor,
  makeRate,
  parseAmountInput,
  sanitizeAmountInput,
  type Charge,
  type PosRate,
  type TipChoice,
} from '@/utils/pos';
import type { Invoice, LightningPayment } from '@/types/wallet';

type Phase = 'preparing' | 'tip' | 'creating' | 'invoice' | 'paid' | 'error';

/** Short, so the price the sale was converted at is still close when it is paid. */
const INVOICE_EXPIRY_SECS = 600;
const PRICE_REFRESH_TIMEOUT_MS = 3000;
const NO_TIP: TipChoice = { kind: 'none' };

const PRICE_FRESH_MS = 60_000;

/**
 * The rate to charge at. A price loaded in the last minute is used as it is, so
 * the sats match what the sale screen showed. An older one is refreshed first;
 * a refresh that fails or is slow leaves the price the wallet has.
 */
async function currentRate(): Promise<PosRate | null> {
  const fetchedAt = useWalletStore.getState().btcPriceFetchedAt;
  if (fetchedAt == null || Date.now() - fetchedAt > PRICE_FRESH_MS) {
    await Promise.race([
      useWalletStore.getState().fetchBtcPrice(),
      new Promise((resolve) => setTimeout(resolve, PRICE_REFRESH_TIMEOUT_MS)),
    ]);
  }
  const { btcFiatPrice, settings } = useWalletStore.getState();
  return makeRate(settings.fiatCurrency, btcFiatPrice);
}

const errorMessage = (err: unknown) => (err instanceof PosError ? err.message : formatSdkError(err));

function countdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`;
}

export default function PosChargeScreen() {
  const router = useRouter();
  const colors = useColors();
  const { width, isTabletWidth } = useResponsive();
  const bitcoinUnit = useWalletStore((s) => s.settings.bitcoinUnit);
  const incomingPayment = useWalletStore((s) => s.incomingPayment);

  // The sale as it was when "Charge" was pressed.
  const [lines] = useState(() => usePosStore.getState().cart);
  const [tipEnabled] = useState(() => usePosStore.getState().tipEnabled);

  const [phase, setPhase] = useState<Phase>('preparing');
  const [rate, setRate] = useState<PosRate | null>(null);
  // Null until the customer has answered the tip step.
  const [tip, setTip] = useState<TipChoice | null>(null);
  const [charge, setCharge] = useState<Charge | null>(null);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [paidPaymentId, setPaidPaymentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCustomTip, setShowCustomTip] = useState(false);
  const [tipText, setTipText] = useState('');
  const [tipError, setTipError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Each start supersedes the one before it, and leaving the screen supersedes them all.
  const runRef = useRef(0);

  const createInvoice = useCallback(
    async (run: number, chosenTip: TipChoice, chargeRate: PosRate | null) => {
      setPhase('creating');
      try {
        const nextCharge = computeCharge(lines, chosenTip, chargeRate);
        const nextInvoice = await BreezService.createInvoice(
          nextCharge.totalSats,
          describeLines(lines),
          INVOICE_EXPIRY_SECS
        );
        if (run !== runRef.current) return;
        setCharge(nextCharge);
        setInvoice(nextInvoice);
        setNow(Date.now());
        setPhase('invoice');
      } catch (err) {
        if (run !== runRef.current) return;
        setError(errorMessage(err));
        setPhase('error');
      }
    },
    [lines]
  );

  /** With a fresh price: the tip step, or straight to the invoice. */
  const proceed = useCallback(
    (run: number, chosenTip: TipChoice | null, nextRate: PosRate | null) => {
      if (run !== runRef.current) return;
      setRate(nextRate);
      try {
        // Refuses a sale that cannot be charged before the customer is asked for a tip.
        computeCharge(lines, NO_TIP, nextRate);
      } catch (err) {
        setError(errorMessage(err));
        setPhase('error');
        return;
      }
      if (chosenTip == null && tipEnabled) setPhase('tip');
      else createInvoice(run, chosenTip ?? NO_TIP, nextRate);
    },
    [lines, tipEnabled, createInvoice]
  );

  // The screen opens in the 'preparing' phase, so the first start has no state to reset.
  useEffect(() => {
    const run = ++runRef.current;
    currentRate().then((nextRate) => proceed(run, null, nextRate));
    return () => {
      runRef.current += 1;
    };
  }, [proceed]);

  /** From the top again, keeping the tip the customer chose. */
  const restart = () => {
    const run = ++runRef.current;
    setPhase('preparing');
    setError(null);
    currentRate().then((nextRate) => proceed(run, tip, nextRate));
  };

  const markPaid = useCallback(
    (payment: LightningPayment, paidInvoice: Invoice, paidCharge: Charge, paidRate: PosRate | null) => {
      const pos = usePosStore.getState();
      pos.addSale(
        buildSaleRecord({
          id: `${Date.now().toString(36)}-${paidInvoice.paymentHash.slice(0, 8)}`,
          paymentHash: paidInvoice.paymentHash,
          createdAt: Date.now(),
          lines,
          charge: paidCharge,
          rate: paidRate,
        })
      );
      pos.clearCart();
      // An invoice that was being created to replace this one is not wanted any more.
      runRef.current += 1;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setPaidPaymentId(payment.id);
      setPhase('paid');
    },
    [lines]
  );

  // The wallet reports every received payment as an event; the one for this invoice is the sale.
  // A sync also looks the payment up, in case its event came while nothing was listening.
  useEffect(() => {
    if (!invoice || !charge || paidPaymentId) return;
    let active = true;
    const settle = (payment: LightningPayment) => {
      if (!active || !isPaymentFor(payment, invoice)) return;
      active = false;
      markPaid(payment, invoice, charge, rate);
    };
    const onSync = () => {
      BreezService.listPayments({ typeFilter: ['receive'], limit: 10, sortAscending: false })
        .then((payments) => payments.forEach(settle))
        .catch((err) => console.error('[POS] Could not check for the payment:', err));
    };
    BreezService.on('payment', settle);
    BreezService.on('sync', onSync);
    return () => {
      active = false;
      BreezService.off('payment', settle);
      BreezService.off('sync', onSync);
    };
  }, [invoice, charge, rate, paidPaymentId, markPaid]);

  // This screen says "Paid" itself, so the app-wide "Payment received" message is not needed over it.
  useEffect(() => {
    if (paidPaymentId && incomingPayment?.id === paidPaymentId) {
      useWalletStore.getState().dismissIncomingPayment();
    }
  }, [paidPaymentId, incomingPayment]);

  useEffect(() => {
    if (phase !== 'invoice') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [phase]);

  const msLeft = invoice ? invoice.expiresAt.getTime() - now : 0;
  const isExpired = phase === 'invoice' && msLeft <= 0;

  const handleBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/pos');
  };

  const chooseTip = (chosen: TipChoice) => {
    Haptics.selectionAsync();
    setTip(chosen);
    createInvoice(++runRef.current, chosen, rate);
  };

  const tipCurrency = rate ? rate.currency : SATS;

  const handleCustomTip = () => {
    const amount = parseAmountInput(tipText, tipCurrency);
    if (amount == null) {
      setTipError('Enter a tip amount');
      return;
    }
    chooseTip(amount > 0n ? { kind: 'custom', amount, currency: tipCurrency } : NO_TIP);
  };

  const money = (sats: bigint) => (rate ? formatFiat(sats, rate.price, rate.currency) : formatAmountStr(sats, bitcoinUnit));

  const subtotalSats = useMemo(() => {
    try {
      return computeCharge(lines, NO_TIP, rate).subtotalSats;
    } catch {
      return null;
    }
  }, [lines, rate]);

  const tipAmount = (percent: number): string => {
    if (subtotalSats == null) return '';
    try {
      return money(computeCharge(lines, { kind: 'percent', percent }, rate).tipSats);
    } catch {
      return '';
    }
  };

  const qrSize = Math.max(200, Math.min(width - 2 * layout.screenPadding - 4 * spacing.md, isTabletWidth ? 380 : 320));

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: { flex: 1, backgroundColor: colors.background.primary },
        safeArea: { flex: 1 },
        header: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
          borderBottomWidth: 1,
          borderBottomColor: colors.border.subtle,
        },
        headerSide: { minWidth: 76, minHeight: layout.buttonHeight.sm, alignItems: 'flex-start', justifyContent: 'center' },
        headerTitle: { flex: 1, textAlign: 'center' },
        content: { flexGrow: 1, paddingVertical: spacing.lg, gap: spacing.lg, alignItems: 'center' },
        centered: { flexGrow: 1, justifyContent: 'center' },
        amounts: { alignItems: 'center', gap: spacing.xxs },
        tipOptions: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
        tipOption: {
          flexBasis: '30%',
          flexGrow: 1,
          minHeight: 88,
          alignItems: 'center',
          justifyContent: 'center',
          gap: spacing.xxs,
          padding: spacing.sm,
          borderRadius: layout.radius.lg,
          borderWidth: 1,
          borderColor: colors.border.subtle,
          backgroundColor: colors.background.secondary,
        },
        tipOptionWide: { flexBasis: '47%' },
        full: { width: '100%', gap: spacing.md },
        statusIcon: {
          width: 112,
          height: 112,
          borderRadius: 56,
          alignItems: 'center',
          justifyContent: 'center',
        },
        expiry: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
        note: { textAlign: 'center' },
      }),
    [colors]
  );

  const amounts = (totalSats: bigint, tipSats: bigint, color: string) => (
    <View style={styles.amounts}>
      <Text variant="amountLarge" color={color} align="center" numberOfLines={1} adjustsFontSizeToFit>
        {money(totalSats)}
      </Text>
      {rate && (
        <Text variant="titleMedium" color={colors.text.secondary} align="center">
          {formatAmountStr(totalSats, bitcoinUnit)}
        </Text>
      )}
      {tipSats > 0n && (
        <Text variant="bodyMedium" color={colors.text.muted} align="center">
          Includes a tip of {money(tipSats)}
        </Text>
      )}
    </View>
  );

  const title = phase === 'tip' ? 'Add a tip?' : phase === 'paid' ? 'Paid' : 'Pay';

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={styles.headerSide}>
            {phase !== 'paid' && <Button title="Back" variant="ghost" size="sm" onPress={handleBack} />}
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            {title}
          </Text>
          <View style={styles.headerSide} />
        </View>

        <ContentColumn style={{ flex: 1 }} maxWidth={isTabletWidth ? 900 : undefined}>
          <KeyboardAwareScrollView
            style={{ flex: 1 }}
            contentContainerStyle={[styles.content, phase !== 'tip' && phase !== 'invoice' && styles.centered]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            bottomOffset={20}
          >
            {(phase === 'preparing' || phase === 'creating') && (
              <>
                <ActivityIndicator size="large" color={colors.gold.pure} />
                <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
                  {phase === 'preparing' ? 'Getting the price...' : 'Creating the invoice...'}
                </Text>
              </>
            )}

            {phase === 'tip' && subtotalSats != null && (
              <>
                {amounts(subtotalSats, 0n, colors.text.primary)}
                <View style={styles.tipOptions}>
                  {TIP_PERCENTAGES.map((percent) => (
                    <TouchableOpacity
                      key={percent}
                      style={styles.tipOption}
                      onPress={() => chooseTip({ kind: 'percent', percent })}
                      accessibilityRole="button"
                      accessibilityLabel={`${percent} percent tip`}
                    >
                      <Text variant="headlineSmall" color={colors.gold.pure}>
                        {percent}%
                      </Text>
                      <Text variant="bodySmall" color={colors.text.muted} numberOfLines={1}>
                        {tipAmount(percent)}
                      </Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity
                    style={[styles.tipOption, styles.tipOptionWide]}
                    onPress={() => chooseTip(NO_TIP)}
                    accessibilityRole="button"
                  >
                    <Text variant="titleMedium" color={colors.text.primary}>
                      No tip
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.tipOption, styles.tipOptionWide, showCustomTip && { borderColor: colors.gold.pure }]}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setShowCustomTip(true);
                    }}
                    accessibilityRole="button"
                  >
                    <Text variant="titleMedium" color={colors.text.primary}>
                      Custom
                    </Text>
                  </TouchableOpacity>
                </View>
                {showCustomTip && (
                  <View style={styles.full}>
                    <Input
                      label={`Tip (${tipCurrency === SATS ? 'sats' : tipCurrency})`}
                      placeholder={tipCurrency === SATS ? '0' : '0.00'}
                      value={tipText}
                      onChangeText={(text) => {
                        setTipText(sanitizeAmountInput(text, tipCurrency));
                        setTipError(null);
                      }}
                      keyboardType={tipCurrency === SATS ? 'number-pad' : 'decimal-pad'}
                      returnKeyType="done"
                      onSubmitEditing={handleCustomTip}
                      autoFocus
                      error={tipError || undefined}
                    />
                    <Button title="Continue" variant="primary" size="lg" onPress={handleCustomTip} disabled={!tipText} />
                  </View>
                )}
              </>
            )}

            {phase === 'invoice' && invoice && charge && !isExpired && (
              <>
                {amounts(charge.totalSats, charge.tipSats, colors.gold.pure)}
                <QRDisplay value={invoice.bolt11} size={qrSize} label="Scan to pay with Lightning" />
                <View style={styles.expiry}>
                  <Ionicons name="time" size={16} color={colors.text.muted} />
                  <Text variant="bodySmall" color={colors.text.muted}>
                    Expires in {countdown(msLeft)}
                  </Text>
                </View>
                <View style={styles.expiry}>
                  <ActivityIndicator size="small" color={colors.text.muted} />
                  <Text variant="bodySmall" color={colors.text.muted}>
                    Waiting for the payment
                  </Text>
                </View>
              </>
            )}

            {isExpired && charge && (
              <>
                <View style={[styles.statusIcon, { backgroundColor: colors.status.warning + '20' }]}>
                  <Ionicons name="time" size={56} color={colors.status.warning} />
                </View>
                <Text variant="headlineSmall" color={colors.text.primary} align="center">
                  Invoice expired
                </Text>
                <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
                  It was not paid in time. Create a new one for the same sale.
                </Text>
                <View style={styles.full}>
                  <Button title="Create a new invoice" variant="primary" size="lg" onPress={restart} />
                </View>
              </>
            )}

            {phase === 'paid' && charge && (
              <>
                <View style={[styles.statusIcon, { backgroundColor: colors.status.success + '20' }]}>
                  <Ionicons name="checkmark" size={64} color={colors.status.success} />
                </View>
                <Text variant="headlineMedium" color={colors.status.success} align="center">
                  Paid
                </Text>
                {amounts(charge.totalSats, charge.tipSats, colors.text.primary)}
                <View style={styles.full}>
                  <Button title="New sale" variant="primary" size="lg" onPress={handleBack} />
                  <Button title="View sales" variant="ghost" size="md" onPress={() => router.replace('/pos-sales')} />
                </View>
              </>
            )}

            {phase === 'error' && (
              <>
                <View style={[styles.statusIcon, { backgroundColor: colors.status.error + '20' }]}>
                  <Ionicons name="alert" size={56} color={colors.status.error} />
                </View>
                <Text variant="bodyLarge" color={colors.text.primary} style={styles.note}>
                  {error}
                </Text>
                <View style={styles.full}>
                  <Button title="Try again" variant="primary" size="lg" onPress={restart} />
                  <Button title="Back to the sale" variant="ghost" size="md" onPress={handleBack} />
                </View>
              </>
            )}
          </KeyboardAwareScrollView>
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
