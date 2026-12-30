/**
 * Add or Edit Point of Sale Item Screen
 *
 * Params: `id` to edit a saved item.
 */

import React, { useState, useMemo } from 'react';
import { View, StyleSheet, Alert, TouchableOpacity } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ContentColumn } from '@/components';
import { Button, Text, Input } from '@/components/ui';
import { useWalletStore } from '@/stores/walletStore';
import { usePosStore } from '@/stores/posStore';
import { useColors } from '@/contexts';
import { spacing, layout } from '@/theme';
import { useResponsive } from '@/hooks';
import {
  SATS,
  MAX_ITEM_NAME_LENGTH,
  PosError,
  amountToInput,
  sanitizeAmountInput,
  validateItem,
} from '@/utils/pos';

export default function PosItemEditScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const colors = useColors();
  const { isTabletWidth } = useResponsive();
  const fiatCurrency = useWalletStore((s) => s.settings.fiatCurrency);
  const hasPrice = useWalletStore((s) => s.btcFiatPrice != null);
  const existing = usePosStore((s) => s.items.find((i) => i.id === params.id));
  const { addItem, updateItem, removeItem } = usePosStore.getState();

  // A price is in the wallet's fiat currency or in sats. One saved in another
  // fiat currency cannot be charged, so editing it moves it to one that can.
  const keepsCurrency = existing != null && (existing.currency === SATS || existing.currency === fiatCurrency);
  const [name, setName] = useState(existing?.name ?? '');
  const [currency, setCurrency] = useState(keepsCurrency ? existing.currency : hasPrice ? fiatCurrency : SATS);
  const [priceText, setPriceText] = useState(
    keepsCurrency ? amountToInput(BigInt(existing.price), existing.currency) : ''
  );
  const [nameError, setNameError] = useState<string | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  // The name of the item just saved with "Save and add another".
  const [savedName, setSavedName] = useState<string | null>(null);

  const changeCurrency = (next: string) => {
    if (next === currency) return;
    Haptics.selectionAsync();
    setCurrency(next);
    setPriceText('');
    setPriceError(null);
  };

  const handleSave = (addAnother = false) => {
    let item;
    try {
      item = validateItem(name, priceText, currency);
    } catch (err) {
      const message = err instanceof PosError ? err.message : 'Check the name and the price.';
      if (/name/i.test(message)) setNameError(message);
      else setPriceError(message);
      return;
    }
    try {
      if (existing) updateItem(existing.id, item);
      else addItem(item);
    } catch (err) {
      setNameError(err instanceof Error ? err.message : 'This item could not be saved.');
      return;
    }
    if (!addAnother) {
      router.back();
      return;
    }
    // Ready for the next one, in the same currency.
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setSavedName(item.name);
    setName('');
    setPriceText('');
  };

  const handleDelete = () => {
    if (!existing) return;
    Alert.alert('Delete item', `Delete ${existing.name}? Your sales history is not changed.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          removeItem(existing.id);
          router.back();
        },
      },
    ]);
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
        content: { flexGrow: 1, paddingVertical: spacing.lg, gap: spacing.md },
        units: { flexDirection: 'row', gap: spacing.sm },
        unit: {
          flex: 1,
          alignItems: 'center',
          paddingVertical: spacing.sm,
          borderRadius: layout.radius.md,
          borderWidth: 1,
          borderColor: colors.border.subtle,
          backgroundColor: colors.background.secondary,
        },
        unitActive: { borderColor: colors.gold.pure, backgroundColor: colors.gold.glow },
        note: { textAlign: 'center' },
      }),
    [colors]
  );

  const unit = (value: string, label: string) => (
    <TouchableOpacity
      style={[styles.unit, currency === value && styles.unitActive]}
      onPress={() => changeCurrency(value)}
      accessibilityRole="button"
      accessibilityState={{ selected: currency === value }}
    >
      <Text variant="labelLarge" color={currency === value ? colors.gold.pure : colors.text.secondary}>
        {label}
      </Text>
    </TouchableOpacity>
  );

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={styles.headerSide}>
            <Button title={savedName ? 'Done' : 'Cancel'} variant="ghost" size="sm" onPress={() => router.back()} />
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            {existing ? 'Edit item' : 'New item'}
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
              label="Name"
              placeholder="What do you sell?"
              value={name}
              onChangeText={(text) => {
                setName(text);
                setNameError(null);
              }}
              maxLength={MAX_ITEM_NAME_LENGTH}
              autoCapitalize="sentences"
              leftIcon={<Ionicons name="pricetag" size={20} color={colors.text.muted} />}
              error={nameError || undefined}
            />
            <View style={styles.units}>
              {unit(fiatCurrency, fiatCurrency)}
              {unit(SATS, 'sats')}
            </View>
            <Input
              label={`Price (${currency === SATS ? 'sats' : currency})`}
              placeholder={currency === SATS ? '0' : '0.00'}
              value={priceText}
              onChangeText={(text) => {
                setPriceText(sanitizeAmountInput(text, currency));
                setPriceError(null);
              }}
              keyboardType={currency === SATS ? 'number-pad' : 'decimal-pad'}
              leftIcon={<Ionicons name="cash" size={20} color={colors.text.muted} />}
              error={priceError || undefined}
              hint={
                currency === SATS
                  ? 'Always charged as this many sats.'
                  : `Converted to bitcoin at the price when you charge.${hasPrice ? '' : ' The price is not available right now.'}`
              }
            />
            <Button title="Save" variant="primary" size="lg" onPress={() => handleSave()} />
            {!existing && (
              <Button title="Save and add another" variant="secondary" size="lg" onPress={() => handleSave(true)} />
            )}
            {savedName && (
              <Text variant="bodySmall" color={colors.status.success} style={styles.note}>
                {savedName} saved. Add the next item.
              </Text>
            )}
            {existing && <Button title="Delete item" variant="danger" size="md" onPress={handleDelete} />}
            <Text variant="bodySmall" color={colors.text.muted} style={styles.note}>
              Items stay on this device and are backed up encrypted. They come back when you restore this wallet.
            </Text>
          </KeyboardAwareScrollView>
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
