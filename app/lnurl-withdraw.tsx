/**
 * LNURL-withdraw Screen
 *
 * A service (a voucher, an exchange withdrawal, a faucet) offers funds, and the
 * wallet pulls them. Param: `input`, the scanned or pasted LNURL.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ActivityIndicator } from 'react-native';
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
import type { ParsedLnurlWithdraw } from '@/types/wallet';

export default function LnurlWithdrawScreen() {
  const router = useRouter();
  const { input } = useLocalSearchParams<{ input?: string }>();
  const colors = useColors();
  const { isTabletWidth } = useResponsive();
  const isInitialized = useWalletStore((s) => s.isInitialized);

  const [request, setRequest] = useState<ParsedLnurlWithdraw | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amountText, setAmountText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!isInitialized) return;
    let cancelled = false;
    (async () => {
      const parsed = input ? await BreezService.parse(input) : null;
      if (cancelled) return;
      if (parsed?.type !== 'lnurl_withdraw') {
        setLoadError('This withdrawal code could not be read. It may have expired or been used.');
      } else if (parsed.maxSats < 1n || parsed.maxSats < parsed.minSats) {
        setLoadError('This withdrawal has nothing left to collect.');
      } else {
        setRequest(parsed);
        setAmountText(parsed.maxSats.toString());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [input, isInitialized]);

  const fixedAmount = request != null && request.minSats === request.maxSats;

  const handleWithdraw = async () => {
    if (isWorking || !request || !input) return;
    const amount = /^[0-9]+$/.test(amountText) ? BigInt(amountText) : 0n;
    const min = request.minSats > 0n ? request.minSats : 1n;
    if (amount < min || amount > request.maxSats) {
      setError(
        fixedAmount
          ? `The amount is ${formatSats(request.maxSats)} sats.`
          : `Enter an amount from ${formatSats(min)} to ${formatSats(request.maxSats)} sats.`
      );
      return;
    }
    setIsWorking(true);
    setError(null);
    try {
      await BreezService.lnurlWithdraw(input, amount);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setDone(true);
      useWalletStore.getState().syncNode();
      useWalletStore.getState().refreshRecentPayments();
    } catch (err) {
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
          gap: spacing.xs,
        },
        center: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl },
        note: { textAlign: 'center' },
      }),
    [colors]
  );

  let body: React.ReactNode;
  if (done) {
    body = (
      <View style={styles.center}>
        <Ionicons name="checkmark-circle" size={64} color={colors.status.success} />
        <Text variant="titleMedium" color={colors.text.primary} style={styles.note}>
          Withdrawal requested
        </Text>
        <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
          {request?.domain} is sending the payment. It appears in your history when it arrives.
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
  } else if (!request) {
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
            From
          </Text>
          <Text variant="titleMedium" color={colors.text.primary}>
            {request.domain}
          </Text>
          {!!request.description && (
            <Text variant="bodyMedium" color={colors.text.secondary}>
              {request.description}
            </Text>
          )}
        </View>
        <Input
          label="Amount (sats)"
          value={amountText}
          onChangeText={(text) => {
            setAmountText(text.replace(/[^0-9]/g, ''));
            setError(null);
          }}
          keyboardType="number-pad"
          editable={!fixedAmount && !isWorking}
          leftIcon={<Ionicons name="flash" size={20} color={colors.text.muted} />}
          error={error || undefined}
        />
        {!fixedAmount && (
          <Text variant="bodySmall" color={colors.text.muted}>
            You can withdraw from {formatSats(request.minSats > 0n ? request.minSats : 1n)} to{' '}
            {formatSats(request.maxSats)} sats.
          </Text>
        )}
        <Button
          title={isWorking ? 'Withdrawing...' : 'Withdraw to this wallet'}
          variant="primary"
          size="lg"
          onPress={handleWithdraw}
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
            <Button title="Close" variant="ghost" size="sm" onPress={() => router.back()} />
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            Withdraw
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
