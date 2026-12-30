/**
 * Point of Sale Screen
 *
 * Builds a sale: a custom amount, saved items, or both. "Charge" opens the
 * screen the customer pays on.
 */

import React, { useState, useMemo, useEffect } from 'react';
import { View, StyleSheet, TouchableOpacity, Switch } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView, KeyboardStickyView } from 'react-native-keyboard-controller';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ContentColumn } from '@/components';
import { Button, Text, Input } from '@/components/ui';
import { useWalletStore } from '@/stores/walletStore';
import { usePosStore } from '@/stores/posStore';
import { useColors } from '@/contexts';
import { spacing, layout } from '@/theme';
import { useResponsive } from '@/hooks';
import { formatAmountStr, formatFiat } from '@/utils/format';
import {
  SATS,
  MAX_QUANTITY,
  PosError,
  cartSubtotals,
  computeCharge,
  formatPosAmount,
  isChargeable,
  makeRate,
  parseAmountInput,
  sanitizeAmountInput,
  type CartLine,
  type Charge,
} from '@/utils/pos';

export default function PosScreen() {
  const router = useRouter();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { isTabletWidth } = useResponsive();
  const isInitialized = useWalletStore((s) => s.isInitialized);
  const btcFiatPrice = useWalletStore((s) => s.btcFiatPrice);
  const fiatCurrency = useWalletStore((s) => s.settings.fiatCurrency);
  const bitcoinUnit = useWalletStore((s) => s.settings.bitcoinUnit);
  const items = usePosStore((s) => s.items);
  const cart = usePosStore((s) => s.cart);
  const tipEnabled = usePosStore((s) => s.tipEnabled);
  const { addToCart, addCustomAmount, setQuantity, clearCart, setTipEnabled } = usePosStore.getState();

  const [amountText, setAmountText] = useState('');
  const [amountError, setAmountError] = useState<string | null>(null);

  // The price the wallet loaded at start can be hours old by the time of a sale.
  // Kept fresh while the screen is open, so the charge can use the price shown here.
  useEffect(() => {
    useWalletStore.getState().fetchBtcPrice();
    const timer = setInterval(() => useWalletStore.getState().fetchBtcPrice(), 30_000);
    return () => clearInterval(timer);
  }, []);

  const rate = useMemo(() => makeRate(fiatCurrency, btcFiatPrice), [fiatCurrency, btcFiatPrice]);
  // Amounts are typed in the fiat currency when there is a price for it, otherwise in sats.
  const entryCurrency = rate ? rate.currency : SATS;

  // An amount that is typed but not added yet counts, so "Charge" works straight after typing it.
  const typedAmount = parseAmountInput(amountText, entryCurrency);
  const lines = useMemo(
    (): CartLine[] =>
      typedAmount != null && typedAmount > 0n
        ? [...cart, { key: 'typed', name: 'Custom amount', unitPrice: typedAmount, currency: entryCurrency, quantity: 1 }]
        : cart,
    [cart, typedAmount, entryCurrency]
  );

  const total = useMemo((): { charge: Charge | null; error: string | null } => {
    if (lines.length === 0) return { charge: null, error: null };
    try {
      return { charge: computeCharge(lines, { kind: 'none' }, rate), error: null };
    } catch (err) {
      return { charge: null, error: err instanceof PosError ? err.message : 'This sale cannot be charged.' };
    }
  }, [lines, rate]);

  const totalText = useMemo(() => {
    if (!total.charge) return rate ? formatPosAmount(0n, rate.currency) : formatAmountStr(0n, bitcoinUnit);
    const sats = total.charge.subtotalSats;
    if (!rate) return formatAmountStr(sats, bitcoinUnit);
    const parts = cartSubtotals(lines, rate.currency);
    // Prices typed in fiat add up exactly; a part priced in sats makes the fiat total an estimate.
    return parts.sats === 0n ? formatPosAmount(parts.fiat, rate.currency) : formatFiat(sats, rate.price, rate.currency);
  }, [total.charge, rate, lines, bitcoinUnit]);

  const handleClose = () => {
    if (router.canDismiss()) router.dismiss();
    else if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
  };

  /** Moves the typed amount into the sale. False when the text is not an amount above zero. */
  const addTypedAmount = (): boolean => {
    if (typedAmount == null || typedAmount <= 0n) {
      setAmountError('Enter an amount above zero');
      return false;
    }
    addCustomAmount(typedAmount, entryCurrency);
    setAmountText('');
    setAmountError(null);
    return true;
  };

  const handleCharge = () => {
    if (!total.charge) return;
    if (amountText && !addTypedAmount()) return;
    router.push('/pos-charge');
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
        headerSide: { minWidth: 76, justifyContent: 'center' },
        headerTitle: { flex: 1, textAlign: 'center' },
        content: { flexGrow: 1, paddingVertical: spacing.lg, gap: spacing.lg },
        section: { gap: spacing.sm },
        sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
        amountRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
        amountInput: { flex: 1 },
        addButton: { height: layout.inputHeight },
        tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
        tile: {
          flexBasis: isTabletWidth ? '31%' : '47%',
          flexGrow: 1,
          padding: spacing.md,
          gap: spacing.xxs,
          borderRadius: layout.radius.lg,
          borderWidth: 1,
          borderColor: colors.border.subtle,
          backgroundColor: colors.background.secondary,
        },
        tileActive: { borderColor: colors.gold.pure },
        addTile: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: spacing.xs,
          minHeight: 64,
          borderStyle: 'dashed',
          backgroundColor: 'transparent',
        },
        tileDisabled: { opacity: 0.5 },
        badge: {
          position: 'absolute',
          top: spacing.xs,
          right: spacing.xs,
          minWidth: 24,
          height: 24,
          borderRadius: 12,
          paddingHorizontal: 6,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.gold.pure,
        },
        card: {
          borderRadius: layout.radius.lg,
          backgroundColor: colors.background.secondary,
          paddingHorizontal: spacing.md,
        },
        line: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.sm,
          paddingVertical: spacing.sm,
        },
        lineBorder: { borderTopWidth: 1, borderTopColor: colors.border.subtle },
        lineText: { flex: 1, gap: 2 },
        stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
        stepButton: {
          width: 36,
          height: 36,
          borderRadius: 18,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.background.tertiary,
          borderWidth: 1,
          borderColor: colors.border.subtle,
        },
        quantity: { minWidth: 28, textAlign: 'center' },
        settingRow: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
          padding: spacing.md,
          borderRadius: layout.radius.lg,
          backgroundColor: colors.background.secondary,
        },
        settingText: { flex: 1, gap: 2 },
        footer: {
          paddingTop: spacing.md,
          paddingBottom: spacing.sm,
          gap: spacing.sm,
          // Drawn over the list when the keyboard lifts it.
          backgroundColor: colors.background.primary,
          borderTopWidth: 1,
          borderTopColor: colors.border.subtle,
        },
        totalRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: spacing.md },
        totalAmount: { alignItems: 'flex-end', flex: 1 },
        note: { textAlign: 'center' },
      }),
    [colors, isTabletWidth]
  );

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={[styles.headerSide, { alignItems: 'flex-start' }]}>
            <Button title="Close" variant="ghost" size="sm" onPress={handleClose} />
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            Point of sale
          </Text>
          <View style={[styles.headerSide, { alignItems: 'flex-end' }]}>
            <Button title="Sales" variant="ghost" size="sm" onPress={() => router.push('/pos-sales')} />
          </View>
        </View>

        <ContentColumn style={{ flex: 1 }} maxWidth={isTabletWidth ? 900 : undefined}>
          <KeyboardAwareScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            bottomOffset={20}
          >
            <View style={styles.amountRow}>
              <Input
                containerStyle={styles.amountInput}
                label={`Custom amount (${entryCurrency === SATS ? 'sats' : entryCurrency})`}
                placeholder={entryCurrency === SATS ? '0' : '0.00'}
                value={amountText}
                onChangeText={(text) => {
                  setAmountText(sanitizeAmountInput(text, entryCurrency));
                  setAmountError(null);
                }}
                keyboardType={entryCurrency === SATS ? 'number-pad' : 'decimal-pad'}
                returnKeyType="done"
                // Done on an empty field only closes the keypad.
                onSubmitEditing={() => {
                  if (amountText.trim()) addTypedAmount();
                }}
                leftIcon={<Ionicons name="calculator" size={20} color={colors.text.muted} />}
              />
              <Button
                title="Add"
                variant="secondary"
                size="md"
                onPress={addTypedAmount}
                disabled={!amountText}
                style={styles.addButton}
              />
            </View>
            {amountError && (
              <Text variant="bodySmall" color={colors.status.error} style={{ marginTop: -spacing.md }}>
                {amountError}
              </Text>
            )}

            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <Text variant="labelMedium" color={colors.text.muted}>
                  Items
                </Text>
                {items.length > 0 && (
                  <Button title="Edit" variant="ghost" size="sm" onPress={() => router.push('/pos-items')} />
                )}
              </View>
              {items.length === 0 && (
                <Text variant="bodySmall" color={colors.text.muted}>
                  Save the things you sell, then tap them to build a sale.
                </Text>
              )}
              <View style={styles.tiles}>
                {items.map((item) => {
                  const usable = isChargeable(item.currency, rate);
                  const inCart = cart.find((l) => l.key === item.id)?.quantity ?? 0;
                  return (
                    <TouchableOpacity
                      key={item.id}
                      style={[styles.tile, inCart > 0 && styles.tileActive, !usable && styles.tileDisabled]}
                      disabled={!usable || inCart >= MAX_QUANTITY}
                      onPress={() => {
                        Haptics.selectionAsync();
                        addToCart(item);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Add ${item.name}`}
                    >
                      <Text variant="titleSmall" color={colors.text.primary} numberOfLines={2}>
                        {item.name}
                      </Text>
                      <Text variant="bodySmall" color={colors.text.muted} numberOfLines={1}>
                        {formatPosAmount(BigInt(item.price), item.currency)}
                        {usable ? '' : ' · cannot be charged now'}
                      </Text>
                      {inCart > 0 && (
                        <View style={styles.badge}>
                          <Text variant="labelMedium" color="#FFFFFF">
                            {inCart}
                          </Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                })}
                <TouchableOpacity
                  style={[styles.tile, styles.addTile]}
                  onPress={() => router.push('/pos-item-edit')}
                  accessibilityRole="button"
                  accessibilityLabel="Add item"
                >
                  <Ionicons name="add" size={22} color={colors.gold.pure} />
                  <Text variant="titleSmall" color={colors.gold.pure}>
                    Add item
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {cart.length > 0 && (
              <View style={styles.section}>
                <View style={styles.sectionHeader}>
                  <Text variant="labelMedium" color={colors.text.muted}>
                    Current sale
                  </Text>
                  <Button title="Clear" variant="ghost" size="sm" onPress={clearCart} />
                </View>
                <View style={styles.card}>
                  {cart.map((line, index) => (
                    <View key={line.key} style={[styles.line, index > 0 && styles.lineBorder]}>
                      <View style={styles.lineText}>
                        <Text variant="titleSmall" color={colors.text.primary} numberOfLines={1}>
                          {line.name}
                        </Text>
                        <Text variant="bodySmall" color={colors.text.muted} numberOfLines={1}>
                          {line.quantity > 1
                            ? `${line.quantity} × ${formatPosAmount(line.unitPrice, line.currency)} = `
                            : ''}
                          {formatPosAmount(line.unitPrice * BigInt(line.quantity), line.currency)}
                        </Text>
                      </View>
                      <View style={styles.stepper}>
                        <TouchableOpacity
                          style={styles.stepButton}
                          onPress={() => setQuantity(line.key, line.quantity - 1)}
                          accessibilityRole="button"
                          accessibilityLabel={line.quantity > 1 ? `One less ${line.name}` : `Remove ${line.name}`}
                        >
                          <Ionicons
                            name={line.quantity > 1 ? 'remove' : 'trash-outline'}
                            size={18}
                            color={line.quantity > 1 ? colors.text.primary : colors.status.error}
                          />
                        </TouchableOpacity>
                        <Text variant="titleSmall" color={colors.text.primary} style={styles.quantity}>
                          {line.quantity}
                        </Text>
                        <TouchableOpacity
                          style={styles.stepButton}
                          disabled={line.quantity >= MAX_QUANTITY}
                          onPress={() => setQuantity(line.key, line.quantity + 1)}
                          accessibilityRole="button"
                          accessibilityLabel={`One more ${line.name}`}
                        >
                          <Ionicons name="add" size={18} color={colors.text.primary} />
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            )}

            <View style={styles.settingRow}>
              <Ionicons name="heart-outline" size={22} color={colors.gold.pure} />
              <View style={styles.settingText}>
                <Text variant="titleSmall" color={colors.text.primary}>
                  Ask for a tip
                </Text>
                <Text variant="bodySmall" color={colors.text.muted}>
                  The customer chooses a tip before paying.
                </Text>
              </View>
              <Switch
                value={tipEnabled}
                onValueChange={setTipEnabled}
                trackColor={{ false: colors.background.elevated, true: colors.gold.pure }}
                accessibilityLabel="Ask for a tip"
              />
            </View>

            {!rate && (
              <Text variant="bodySmall" color={colors.text.muted} style={styles.note}>
                The bitcoin price is not available, so amounts are in sats.
              </Text>
            )}
          </KeyboardAwareScrollView>

          {/* Rides above the keyboard, so the total shows while an amount is typed. */}
          <KeyboardStickyView style={styles.footer} offset={{ opened: insets.bottom }}>
            <View style={styles.totalRow}>
              <Text variant="titleMedium" color={colors.text.secondary}>
                Total
              </Text>
              <View style={styles.totalAmount}>
                <Text variant="amountMedium" color={colors.text.primary} numberOfLines={1} adjustsFontSizeToFit>
                  {totalText}
                </Text>
                {rate && total.charge && (
                  <Text variant="bodySmall" color={colors.text.muted}>
                    {formatAmountStr(total.charge.subtotalSats, bitcoinUnit)}
                  </Text>
                )}
              </View>
            </View>
            {total.error && (
              <Text variant="bodySmall" color={colors.status.error}>
                {total.error}
              </Text>
            )}
            <Button
              title="Charge"
              variant="primary"
              size="lg"
              onPress={handleCharge}
              disabled={!total.charge || !isInitialized}
            />
          </KeyboardStickyView>
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
