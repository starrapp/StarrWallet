/**
 * Point of Sale Sales Screen
 *
 * The sales that were paid on this device, newest first.
 */

import React, { useMemo } from 'react';
import { View, StyleSheet, FlatList, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { format } from 'date-fns';
import { ContentColumn } from '@/components';
import { Button, Text } from '@/components/ui';
import { useWalletStore } from '@/stores/walletStore';
import { usePosStore } from '@/stores/posStore';
import { useColors } from '@/contexts';
import { spacing } from '@/theme';
import { useResponsive } from '@/hooks';
import { formatAmountStr, formatFiat } from '@/utils/format';
import { describeLines, type SaleRecord } from '@/utils/pos';

export default function PosSalesScreen() {
  const router = useRouter();
  const colors = useColors();
  const { isTabletWidth } = useResponsive();
  const bitcoinUnit = useWalletStore((s) => s.settings.bitcoinUnit);
  const sales = usePosStore((s) => s.sales);

  const handleBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/pos');
  };

  const handleClear = () => {
    Alert.alert(
      'Clear sales history',
      'This removes the list of sales from this device. The payments stay in your wallet history.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Clear', style: 'destructive', onPress: () => usePosStore.getState().clearSales() },
      ]
    );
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
        list: { paddingVertical: spacing.lg, flexGrow: 1 },
        row: {
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: spacing.md,
          paddingVertical: spacing.sm,
          borderBottomWidth: 1,
          borderBottomColor: colors.border.subtle,
        },
        rowText: { flex: 1, gap: spacing.xxs },
        rowAmount: { alignItems: 'flex-end', gap: spacing.xxs },
        empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.lg },
        note: { textAlign: 'center' },
      }),
    [colors]
  );

  const renderItem = ({ item }: { item: SaleRecord }) => {
    const total = BigInt(item.totalSats);
    const tip = BigInt(item.tipSats);
    // The fiat value is the one at the time of the sale, not today's.
    const fiat = (sats: bigint) =>
      item.fiatCurrency && item.btcPrice ? formatFiat(sats, item.btcPrice, item.fiatCurrency) : null;
    const sats = formatAmountStr(total, bitcoinUnit);
    return (
      <View style={styles.row}>
        <View style={styles.rowText}>
          <Text variant="titleSmall" color={colors.text.primary} numberOfLines={2}>
            {describeLines(item.lines)}
          </Text>
          <Text variant="bodySmall" color={colors.text.muted}>
            {format(new Date(item.createdAt), 'MMM d, yyyy · h:mm a')}
          </Text>
          {tip > 0n && (
            <Text variant="bodySmall" color={colors.text.muted}>
              Tip {fiat(tip) ?? formatAmountStr(tip, bitcoinUnit)}
            </Text>
          )}
        </View>
        <View style={styles.rowAmount}>
          <Text variant="titleSmall" color={colors.status.success}>
            {fiat(total) ?? sats}
          </Text>
          {fiat(total) && (
            <Text variant="bodySmall" color={colors.text.muted}>
              {sats}
            </Text>
          )}
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={[styles.headerSide, { alignItems: 'flex-start' }]}>
            <Button title="Back" variant="ghost" size="sm" onPress={handleBack} />
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            Sales
          </Text>
          <View style={[styles.headerSide, { alignItems: 'flex-end' }]}>
            {sales.length > 0 && <Button title="Clear" variant="ghost" size="sm" onPress={handleClear} />}
          </View>
        </View>

        <ContentColumn style={{ flex: 1 }} maxWidth={isTabletWidth ? 900 : undefined}>
          <FlatList
            data={sales}
            keyExtractor={(s) => s.id}
            renderItem={renderItem}
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              <View style={styles.empty}>
                <Ionicons name="receipt-outline" size={48} color={colors.text.muted} />
                <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
                  No sales yet. A sale appears here when its invoice is paid.
                </Text>
              </View>
            }
            ListFooterComponent={
              sales.length > 0 ? (
                <Text variant="bodySmall" color={colors.text.muted} style={[styles.note, { marginTop: spacing.lg }]}>
                  Sales are saved on this device only.
                </Text>
              ) : undefined
            }
          />
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
