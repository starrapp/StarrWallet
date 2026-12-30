/**
 * Buy Screen
 *
 * Buys bitcoin through MoonPay, opened in the system browser so Apple Pay and
 * Google Pay work. Two deliveries:
 * - Faster: MoonPay delivers USDC to a deposit address the SDK quotes, and the
 *   SDK's provider converts it to bitcoin in the wallet.
 * - On-chain: MoonPay sends bitcoin to the wallet's deposit address.
 */

import React, { useState, useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity, Linking } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ContentColumn } from '@/components';
import { Button, Text, Input } from '@/components/ui';
import { BreezService, formatSdkError } from '@/services/breez';
import { getMoonpayBuyUrl } from '@/services/moonpay';
import { useWalletStore } from '@/stores/walletStore';
import { useColors } from '@/contexts';
import { spacing, layout } from '@/theme';
import { useResponsive } from '@/hooks';
import { formatSats } from '@/utils/format';
import type { BuyUsdcQuote } from '@/types/wallet';

type Delivery = 'fast' | 'onchain';

const PRESETS = [50, 100, 250];
const MAX_USD = 20000;

export default function BuyScreen() {
  const router = useRouter();
  const colors = useColors();
  const { isTabletWidth } = useResponsive();
  const isInitialized = useWalletStore((s) => s.isInitialized);

  const [amountText, setAmountText] = useState('');
  const [delivery, setDelivery] = useState<Delivery>('fast');
  const [quote, setQuote] = useState<BuyUsdcQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);

  const amount = /^[0-9]+$/.test(amountText) ? parseInt(amountText, 10) : 0;

  const changeAmount = (text: string) => {
    setAmountText(text.replace(/[^0-9]/g, ''));
    setQuote(null);
    setError(null);
  };

  const changeDelivery = (next: Delivery) => {
    Haptics.selectionAsync();
    setDelivery(next);
    setQuote(null);
    setError(null);
  };

  const run = async (work: () => Promise<void>) => {
    if (isWorking) return;
    setIsWorking(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(formatSdkError(err));
    } finally {
      setIsWorking(false);
    }
  };

  const openMoonpay = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      throw new Error('Could not open MoonPay in your browser.');
    }
    router.back();
  };

  const handleContinue = () =>
    run(async () => {
      if (amount <= 0) throw new Error('Enter an amount in US dollars.');
      if (amount > MAX_USD) throw new Error(`The most you can buy at once is $${MAX_USD.toLocaleString('en-US')}.`);

      if (delivery === 'onchain') {
        const walletAddress = await BreezService.getOnchainReceiveAddress();
        await openMoonpay(await getMoonpayBuyUrl({ asset: 'btc', walletAddress, usdAmount: amount }));
        return;
      }
      if (!quote) {
        // First press: show what the conversion gives before leaving the app.
        setQuote(await BreezService.getBuyUsdcQuote(BigInt(amount) * 100n));
        return;
      }
      if (quote.expiresAt.getTime() <= Date.now()) {
        setQuote(await BreezService.getBuyUsdcQuote(BigInt(amount) * 100n));
        throw new Error('The estimate expired, so it was updated. Check it and continue.');
      }
      await openMoonpay(
        await getMoonpayBuyUrl({ asset: 'usdc_sol', walletAddress: quote.depositAddress, usdcAmount: quote.usdcAmount })
      );
    });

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
        presets: { flexDirection: 'row', gap: spacing.sm },
        preset: {
          flex: 1,
          alignItems: 'center',
          paddingVertical: spacing.sm,
          borderRadius: layout.radius.md,
          borderWidth: 1,
          borderColor: colors.border.subtle,
          backgroundColor: colors.background.secondary,
        },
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
        optionText: { flex: 1, gap: 2 },
        card: {
          padding: spacing.md,
          borderRadius: layout.radius.lg,
          backgroundColor: colors.background.secondary,
          gap: spacing.sm,
        },
        row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
        note: { textAlign: 'center' },
      }),
    [colors]
  );

  const option = (value: Delivery, icon: keyof typeof Ionicons.glyphMap, title: string, detail: string) => {
    const active = delivery === value;
    return (
      <TouchableOpacity
        style={[styles.option, active && styles.optionActive]}
        onPress={() => changeDelivery(value)}
        accessibilityRole="radio"
        accessibilityState={{ selected: active }}
      >
        <Ionicons name={icon} size={22} color={active ? colors.gold.pure : colors.text.secondary} />
        <View style={styles.optionText}>
          <Text variant="titleSmall" color={colors.text.primary}>
            {title}
          </Text>
          <Text variant="bodySmall" color={colors.text.secondary}>
            {detail}
          </Text>
        </View>
        <Ionicons
          name={active ? 'radio-button-on' : 'radio-button-off'}
          size={20}
          color={active ? colors.gold.pure : colors.text.muted}
        />
      </TouchableOpacity>
    );
  };

  const buttonTitle = isWorking
    ? 'One moment...'
    : delivery === 'fast' && !quote
      ? 'See estimate'
      : 'Continue to MoonPay';

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={styles.headerSide}>
            <Button title="Close" variant="ghost" size="sm" onPress={() => router.back()} />
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            Buy bitcoin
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
            <Input
              label="Amount (USD)"
              placeholder="0"
              value={amountText}
              onChangeText={changeAmount}
              keyboardType="number-pad"
              maxLength={5}
              leftIcon={<Ionicons name="logo-usd" size={20} color={colors.text.muted} />}
            />
            <View style={styles.presets}>
              {PRESETS.map((preset) => (
                <TouchableOpacity key={preset} style={styles.preset} onPress={() => changeAmount(String(preset))}>
                  <Text variant="labelLarge" color={colors.text.primary}>
                    ${preset}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View accessibilityRole="radiogroup" style={{ gap: spacing.sm }}>
              {option('fast', 'flash', 'Faster', 'Arrives minutes after payment. A conversion fee applies.')}
              {option('onchain', 'link', 'On-chain', 'Bitcoin sent on the Bitcoin network. Waits for confirmations.')}
            </View>

            {quote && delivery === 'fast' && (
              <View style={styles.card}>
                <View style={styles.row}>
                  <Text variant="bodyMedium" color={colors.text.secondary}>
                    You buy
                  </Text>
                  <Text variant="bodyMedium" color={colors.text.primary}>
                    ${quote.usdcAmount}
                  </Text>
                </View>
                {quote.conversionFee && (
                  <View style={styles.row}>
                    <Text variant="bodyMedium" color={colors.text.secondary}>
                      Conversion fee
                    </Text>
                    <Text variant="bodyMedium" color={colors.text.primary}>
                      {quote.conversionFee}
                    </Text>
                  </View>
                )}
                <View style={styles.row}>
                  <Text variant="bodyMedium" color={colors.text.secondary}>
                    You receive about
                  </Text>
                  <Text variant="titleSmall" color={colors.gold.pure}>
                    {formatSats(quote.expectedSats)} sats
                  </Text>
                </View>
                <Text variant="bodySmall" color={colors.text.muted}>
                  MoonPay adds its own fee at checkout. The amount you receive follows the bitcoin price when the
                  payment arrives.
                </Text>
              </View>
            )}

            {error && (
              <Text variant="bodySmall" color={colors.status.error} style={styles.note}>
                {error}
              </Text>
            )}

            <Button
              title={buttonTitle}
              variant="primary"
              size="lg"
              onPress={handleContinue}
              loading={isWorking}
              disabled={isWorking || !isInitialized || amount <= 0}
            />
            <Text variant="bodySmall" color={colors.text.muted} style={styles.note}>
              MoonPay opens in your browser and handles the payment. The bitcoin arrives in this wallet.
            </Text>
          </KeyboardAwareScrollView>
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
