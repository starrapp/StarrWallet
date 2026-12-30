/**
 * Send USDC or USDT Screen
 *
 * Pays an address on another chain (Ethereum family, Solana, Tron) from the
 * bitcoin balance. The SDK's provider converts the sats and delivers the coin.
 * The user picks the coin and chain, because one address can exist on several
 * chains and a payment on the wrong one may not reach the recipient.
 * Param: `input`, the scanned or pasted address.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ActivityIndicator, TouchableOpacity } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ContentColumn } from '@/components';
import { Button, Text, Input } from '@/components/ui';
import { BreezService, formatSdkError } from '@/services/breez';
import { useWalletStore } from '@/stores/walletStore';
import { useColors } from '@/contexts';
import { spacing, layout } from '@/theme';
import { useResponsive } from '@/hooks';
import { formatSats } from '@/utils/format';
import type { StablecoinQuote, StablecoinRoute } from '@/types/wallet';

const chainName = (chain: string) => (chain ? chain.charAt(0).toUpperCase() + chain.slice(1) : chain);

export default function SendStablecoinScreen() {
  const router = useRouter();
  const { input } = useLocalSearchParams<{ input?: string }>();
  const colors = useColors();
  const { isTabletWidth } = useResponsive();
  const isInitialized = useWalletStore((s) => s.isInitialized);
  const balance = useWalletStore((s) => s.balance);

  const [routes, setRoutes] = useState<StablecoinRoute[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [routeId, setRouteId] = useState<string | null>(null);
  const [amountText, setAmountText] = useState('');
  const [quote, setQuote] = useState<StablecoinQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!isInitialized || !input) return;
    let cancelled = false;
    BreezService.getStablecoinRoutes(input)
      .then((found) => {
        if (cancelled) return;
        if (found.length === 0) setLoadError('This address cannot be paid from this wallet right now.');
        else setRoutes(found);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(formatSdkError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [input, isInitialized]);

  const route = routes?.find((r) => r.id === routeId) ?? null;
  const amount = /^[0-9]+$/.test(amountText) ? BigInt(amountText) : 0n;

  const reset = () => {
    setQuote(null);
    setError(null);
  };

  const handleReview = async () => {
    if (isWorking || !input) return;
    if (!route) return setError('Choose the coin and network the recipient expects.');
    if (amount <= 0n) return setError('Enter an amount in sats.');
    if (route.minSats != null && amount < route.minSats) {
      return setError(`The smallest amount on this network is ${formatSats(route.minSats)} sats.`);
    }
    if (route.maxSats != null && amount > route.maxSats) {
      return setError(`The largest amount on this network is ${formatSats(route.maxSats)} sats.`);
    }
    if (balance && amount > balance.lightning) return setError('Insufficient balance');
    setIsWorking(true);
    setError(null);
    try {
      setQuote(await BreezService.prepareStablecoinSend(input, route.id, amount));
    } catch (err) {
      setError(formatSdkError(err));
    } finally {
      setIsWorking(false);
    }
  };

  const handleSend = async () => {
    if (isWorking || !quote) return;
    if (quote.expiresAt.getTime() <= Date.now()) {
      setQuote(null);
      setError('The quote expired. Review the payment again.');
      return;
    }
    if (balance && quote.amountSats + quote.feeSats > balance.lightning) {
      setError('Insufficient balance for the amount and the fee.');
      return;
    }
    setIsWorking(true);
    setError(null);
    try {
      await useWalletStore.getState().sendPayment(quote);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setDone(true);
      useWalletStore.getState().refreshRecentPayments();
    } catch (err) {
      setQuote(null);
      setError(formatSdkError(err));
    } finally {
      setIsWorking(false);
    }
  };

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
        headerSide: { minWidth: 76, alignItems: 'flex-start', justifyContent: 'center' },
        headerTitle: { flex: 1, textAlign: 'center' },
        content: { flexGrow: 1, padding: spacing.lg, gap: spacing.md },
        card: {
          padding: spacing.md,
          borderRadius: layout.radius.lg,
          backgroundColor: colors.background.secondary,
          gap: spacing.sm,
        },
        row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
        mono: { fontFamily: 'monospace', fontSize: 12 },
        option: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
          padding: spacing.md,
          borderRadius: layout.radius.lg,
          borderWidth: 1,
          borderColor: colors.border.subtle,
          backgroundColor: colors.background.secondary,
        },
        optionActive: { borderColor: colors.gold.pure },
        center: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl },
        note: { textAlign: 'center' },
      }),
    [colors]
  );

  let body: React.ReactNode;
  if (done && quote) {
    body = (
      <View style={styles.center}>
        <Ionicons name="checkmark-circle" size={64} color={colors.status.success} />
        <Text variant="titleMedium" color={colors.text.primary} style={styles.note}>
          Payment sent
        </Text>
        <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
          About {quote.estimatedOut} {quote.asset} is on its way on {chainName(quote.chain)}. Delivery can take a few
          minutes.
        </Text>
        <Button title="Done" variant="primary" size="lg" onPress={() => router.back()} style={{ alignSelf: 'stretch' }} />
      </View>
    );
  } else if (loadError) {
    body = (
      <View style={styles.center}>
        <Ionicons name="alert-circle" size={48} color={colors.status.error} />
        <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
          {loadError}
        </Text>
      </View>
    );
  } else if (!routes) {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={colors.gold.pure} />
      </View>
    );
  } else {
    body = (
      <>
        <View style={styles.card}>
          <Text variant="labelMedium" color={colors.text.muted}>
            To
          </Text>
          <Text variant="bodySmall" color={colors.text.primary} style={styles.mono}>
            {input}
          </Text>
        </View>

        <Text variant="labelMedium" color={colors.text.muted}>
          Coin and network
        </Text>
        <View accessibilityRole="radiogroup" style={{ gap: spacing.sm }}>
          {routes.map((r) => {
            const active = r.id === routeId;
            return (
              <TouchableOpacity
                key={r.id}
                style={[styles.option, active && styles.optionActive]}
                onPress={() => {
                  Haptics.selectionAsync();
                  setRouteId(r.id);
                  reset();
                }}
                disabled={isWorking}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
              >
                <Text variant="titleSmall" color={colors.text.primary} style={{ flex: 1 }}>
                  {r.asset.toUpperCase()} on {chainName(r.chain)}
                </Text>
                <Ionicons
                  name={active ? 'radio-button-on' : 'radio-button-off'}
                  size={20}
                  color={active ? colors.gold.pure : colors.text.muted}
                />
              </TouchableOpacity>
            );
          })}
        </View>
        <Text variant="bodySmall" color={colors.text.muted}>
          Ask the recipient which one they accept. A payment on a network they do not use may be lost.
        </Text>

        <Input
          label="Amount (sats)"
          placeholder="0"
          value={amountText}
          onChangeText={(text) => {
            setAmountText(text.replace(/[^0-9]/g, ''));
            reset();
          }}
          keyboardType="number-pad"
          editable={!isWorking}
          leftIcon={<Ionicons name="flash" size={20} color={colors.text.muted} />}
        />

        {quote && (
          <View style={styles.card}>
            <View style={styles.row}>
              <Text variant="bodyMedium" color={colors.text.secondary}>
                Recipient gets about
              </Text>
              <Text variant="titleSmall" color={colors.gold.pure}>
                {quote.estimatedOut} {quote.asset.toUpperCase()}
              </Text>
            </View>
            <View style={styles.row}>
              <Text variant="bodyMedium" color={colors.text.secondary}>
                Network
              </Text>
              <Text variant="bodyMedium" color={colors.text.primary}>
                {chainName(quote.chain)}
              </Text>
            </View>
            <View style={styles.row}>
              <Text variant="bodyMedium" color={colors.text.secondary}>
                You pay
              </Text>
              <Text variant="bodyMedium" color={colors.text.primary}>
                {formatSats(quote.amountSats + quote.feeSats)} sats
              </Text>
            </View>
            <Text variant="bodySmall" color={colors.text.muted}>
              You pay a little more than the amount you entered. The extra covers the conversion fee and small
              price changes. What the recipient gets follows the bitcoin price when the payment is made.
            </Text>
          </View>
        )}

        {error && (
          <Text variant="bodySmall" color={colors.status.error} style={styles.note}>
            {error}
          </Text>
        )}

        <Button
          title={isWorking ? 'One moment...' : quote ? 'Send' : 'Review'}
          variant="primary"
          size="lg"
          onPress={quote ? handleSend : handleReview}
          loading={isWorking}
          disabled={isWorking}
        />
      </>
    );
  }

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={styles.headerSide}>
            <Button title="Close" variant="ghost" size="sm" onPress={() => router.back()} disabled={isWorking} />
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            Send USDC or USDT
          </Text>
          <View style={styles.headerSide} />
        </View>
        <ContentColumn style={{ flex: 1 }} maxWidth={isTabletWidth ? 900 : undefined}>
          <KeyboardAwareScrollView
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            bottomOffset={20}
          >
            {body}
          </KeyboardAwareScrollView>
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
