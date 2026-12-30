/**
 * Contacts Screen
 *
 * The saved payment recipients. A tap on one opens Send for it.
 */

import React, { useMemo } from 'react';
import { View, StyleSheet, FlatList, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ContentColumn } from '@/components';
import { Button, Text } from '@/components/ui';
import { useChatStore } from '@/stores/chatStore';
import { useContactsStore, type Contact } from '@/stores/contactsStore';
import { openSend } from '@/stores/sendStore';
import { useColors } from '@/contexts';
import { spacing } from '@/theme';
import { useResponsive } from '@/hooks';

export default function ContactsScreen() {
  const router = useRouter();
  const colors = useColors();
  const { isTabletWidth } = useResponsive();
  const contacts = useContactsStore((s) => s.contacts);

  const handleClose = () => {
    if (router.canDismiss()) router.dismiss();
    else if (router.canGoBack()) router.back();
    else router.replace('/(tabs)');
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
        list: { padding: spacing.lg, flexGrow: 1 },
        row: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
          paddingVertical: spacing.sm,
          borderBottomWidth: 1,
          borderBottomColor: colors.border.subtle,
        },
        avatar: {
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.background.secondary,
        },
        rowText: { flex: 1, gap: spacing.xxs },
        edit: { padding: spacing.sm },
        empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.lg },
        note: { textAlign: 'center' },
      }),
    [colors]
  );

  const chatIds = useChatStore((st) => st.contactChatIds);

  const renderItem = ({ item }: { item: Contact }) => (
    <View style={styles.row}>
      <TouchableOpacity
        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
        onPress={() => openSend({ invoice: item.address })}
        accessibilityRole="button"
        accessibilityLabel={`Pay ${item.name}`}
      >
        <View style={styles.avatar}>
          <Text variant="titleSmall" color={colors.gold.pure}>
            {item.name.trim().charAt(0).toUpperCase() || '?'}
          </Text>
        </View>
        <View style={styles.rowText}>
          <Text variant="titleSmall" color={colors.text.primary} numberOfLines={1}>
            {item.name}
          </Text>
          <Text variant="bodySmall" color={colors.text.muted} numberOfLines={1}>
            {item.address}
          </Text>
        </View>
      </TouchableOpacity>
      {chatIds[item.address.trim().toLowerCase()] && (
        <TouchableOpacity
          style={styles.edit}
          onPress={() =>
            router.push({
              pathname: '/chat/[pubkey]',
              params: { pubkey: chatIds[item.address.trim().toLowerCase()] },
            })
          }
          accessibilityRole="button"
          accessibilityLabel={`Message ${item.name}`}
        >
          <Ionicons name="chatbubble-outline" size={20} color={colors.gold.pure} />
        </TouchableOpacity>
      )}
      <TouchableOpacity
        style={styles.edit}
        onPress={() => router.push({ pathname: '/contact-edit', params: { id: item.id } })}
        accessibilityRole="button"
        accessibilityLabel={`Edit ${item.name}`}
      >
        <Ionicons name="pencil" size={20} color={colors.text.muted} />
      </TouchableOpacity>
    </View>
  );

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={[styles.headerSide, { alignItems: 'flex-start' }]}>
            <Button title="Close" variant="ghost" size="sm" onPress={handleClose} />
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            Contacts
          </Text>
          <View style={[styles.headerSide, { alignItems: 'flex-end' }]}>
            <Button title="Add" variant="ghost" size="sm" onPress={() => router.push('/contact-edit')} />
          </View>
        </View>

        <ContentColumn style={{ flex: 1 }} maxWidth={isTabletWidth ? 900 : undefined}>
          <FlatList
            data={contacts}
            keyExtractor={(c) => c.id}
            renderItem={renderItem}
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              <View style={styles.empty}>
                <Ionicons name="people-outline" size={48} color={colors.text.muted} />
                <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
                  No contacts yet. Save a Lightning address to pay it again in two taps.
                </Text>
                <Button title="Add contact" variant="primary" size="md" onPress={() => router.push('/contact-edit')} />
              </View>
            }
            ListFooterComponent={
              contacts.length > 0 ? (
                <Text variant="bodySmall" color={colors.text.muted} style={[styles.note, { marginTop: spacing.lg }]}>
                  Contacts sync between the devices that use this wallet.
                </Text>
              ) : undefined
            }
          />
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
