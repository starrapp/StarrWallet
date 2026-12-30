/**
 * Point of Sale Items Screen
 *
 * The saved items a sale can be built from. A tap on one edits it.
 */

import React, { useMemo } from 'react';
import { View, StyleSheet, FlatList, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ContentColumn } from '@/components';
import { Button, Text } from '@/components/ui';
import { usePosStore } from '@/stores/posStore';
import { useColors } from '@/contexts';
import { spacing } from '@/theme';
import { useResponsive } from '@/hooks';
import { formatPosAmount, type PosItem } from '@/utils/pos';

export default function PosItemsScreen() {
  const router = useRouter();
  const colors = useColors();
  const { isTabletWidth } = useResponsive();
  const items = usePosStore((s) => s.items);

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
          alignItems: 'center',
          gap: spacing.md,
          paddingVertical: spacing.sm,
          borderBottomWidth: 1,
          borderBottomColor: colors.border.subtle,
        },
        icon: {
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.background.secondary,
        },
        rowText: { flex: 1, gap: spacing.xxs },
        empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.lg },
        note: { textAlign: 'center' },
      }),
    [colors]
  );

  const renderItem = ({ item }: { item: PosItem }) => (
    <TouchableOpacity
      style={styles.row}
      onPress={() => router.push({ pathname: '/pos-item-edit', params: { id: item.id } })}
      accessibilityRole="button"
      accessibilityLabel={`Edit ${item.name}`}
    >
      <View style={styles.icon}>
        <Ionicons name="pricetag" size={18} color={colors.gold.pure} />
      </View>
      <View style={styles.rowText}>
        <Text variant="titleSmall" color={colors.text.primary} numberOfLines={1}>
          {item.name}
        </Text>
        <Text variant="bodySmall" color={colors.text.muted} numberOfLines={1}>
          {formatPosAmount(BigInt(item.price), item.currency)}
        </Text>
      </View>
      <Ionicons name="pencil" size={20} color={colors.text.muted} />
    </TouchableOpacity>
  );

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={[styles.headerSide, { alignItems: 'flex-start' }]}>
            <Button title="Back" variant="ghost" size="sm" onPress={() => router.back()} />
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            Items
          </Text>
          <View style={[styles.headerSide, { alignItems: 'flex-end' }]}>
            <Button title="Add" variant="ghost" size="sm" onPress={() => router.push('/pos-item-edit')} />
          </View>
        </View>

        <ContentColumn style={{ flex: 1 }} maxWidth={isTabletWidth ? 900 : undefined}>
          <FlatList
            data={items}
            keyExtractor={(i) => i.id}
            renderItem={renderItem}
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              <View style={styles.empty}>
                <Ionicons name="pricetags-outline" size={48} color={colors.text.muted} />
                <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
                  No items yet. Save the things you sell to add them to a sale in one tap.
                </Text>
                <Button title="Add item" variant="primary" size="md" onPress={() => router.push('/pos-item-edit')} />
              </View>
            }
            ListFooterComponent={
              items.length > 0 ? (
                <Text variant="bodySmall" color={colors.text.muted} style={[styles.note, { marginTop: spacing.lg }]}>
                  Items stay on this device and are backed up encrypted. They come back when you restore this wallet.
                </Text>
              ) : undefined
            }
          />
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
