/**
 * Chat Tab
 *
 * Private conversations over Nostr. Lists the chats found on the relays for
 * this wallet's chat identity.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { formatDistanceToNowStrict } from 'date-fns';
import { ContentColumn } from '@/components';
import { Button, Text } from '@/components/ui';
import { useChatStore, useChatName } from '@/stores/chatStore';
import { unreadCount, type Conversation } from '@/services/nostr/core';
import { useColors } from '@/contexts';
import { spacing, layout } from '@/theme';

function ChatRow({ conversation, onPress }: { conversation: Conversation; onPress: () => void }) {
  const colors = useColors();
  const name = useChatName(conversation.peer);
  const unread = useChatStore((s) => unreadCount(conversation, s.lastRead[conversation.peer]));
  const last = conversation.messages[conversation.messages.length - 1];
  // The age is worked out when the row draws. Redraw so it does not go stale.
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <TouchableOpacity style={[rowStyles.row, { borderBottomColor: colors.border.subtle }]} onPress={onPress}>
      <View style={[rowStyles.avatar, { backgroundColor: colors.background.secondary }]}>
        <Text variant="titleMedium" color={colors.gold.pure}>
          {name.charAt(0).toUpperCase()}
        </Text>
      </View>
      <View style={rowStyles.text}>
        <View style={rowStyles.line}>
          <Text variant="titleSmall" color={colors.text.primary} numberOfLines={1} style={{ flex: 1 }}>
            {name}
          </Text>
          <Text variant="labelSmall" color={colors.text.muted}>
            {formatDistanceToNowStrict(new Date(last.createdAt * 1000))}
          </Text>
        </View>
        <View style={rowStyles.line}>
          <Text
            variant="bodySmall"
            color={unread > 0 ? colors.text.primary : colors.text.secondary}
            numberOfLines={1}
            style={{ flex: 1 }}
          >
            {last.fromMe ? 'You: ' : ''}
            {last.text}
          </Text>
          {unread > 0 && (
            <View style={[rowStyles.badge, { backgroundColor: colors.gold.pure }]}>
              <Text variant="labelSmall" color={colors.background.primary}>
                {unread > 99 ? '99+' : unread}
              </Text>
            </View>
          )}
        </View>
      </View>
    </TouchableOpacity>
  );
}

const rowStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: spacing.xxs },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  badge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
});

export default function ChatTab() {
  const router = useRouter();
  const colors = useColors();
  const status = useChatStore((s) => s.status);
  const conversations = useChatStore((s) => s.conversations);
  const list = useMemo(
    () => Object.values(conversations).sort((a, b) => b.lastMessageAt - a.lastMessageAt),
    [conversations]
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: { flex: 1, backgroundColor: colors.background.primary },
        safeArea: { flex: 1 },
        header: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.md,
          gap: spacing.sm,
        },
        iconButton: {
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.background.secondary,
        },
        empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md },
        listContent: { paddingBottom: layout.tabBarHeight + spacing.lg },
        note: { textAlign: 'center' },
      }),
    [colors]
  );

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <ContentColumn style={{ flex: 1 }} maxWidth={820}>
          <View style={styles.header}>
            <Text variant="headlineMedium" color={colors.text.primary} style={{ flex: 1 }}>
              Chat
            </Text>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => router.push('/chat-id')}
              accessibilityLabel="My chat ID"
            >
              <Ionicons name="qr-code" size={20} color={colors.text.primary} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => router.push('/chat-new')}
              accessibilityLabel="New chat"
            >
              <Ionicons name="create-outline" size={20} color={colors.text.primary} />
            </TouchableOpacity>
          </View>

          {list.length === 0 ? (
            <View style={styles.empty}>
              {status !== 'ready' ? (
                <>
                  <ActivityIndicator color={colors.gold.pure} />
                  <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
                    {status === 'connecting' ? 'Looking for your messages...' : 'Unlock the wallet to use chat.'}
                  </Text>
                </>
              ) : (
                <>
                  <Ionicons name="chatbubbles-outline" size={48} color={colors.text.muted} />
                  <Text variant="titleMedium" color={colors.text.primary} style={styles.note}>
                    No chats yet
                  </Text>
                  <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
                    Messages are private and end-to-end encrypted. Share your chat ID, or start a chat with someone
                    else&apos;s.
                  </Text>
                  <Button title="New chat" variant="primary" size="md" onPress={() => router.push('/chat-new')} />
                  <Button title="My chat ID" variant="ghost" size="md" onPress={() => router.push('/chat-id')} />
                </>
              )}
            </View>
          ) : (
            <FlatList
              data={list}
              keyExtractor={(item) => item.peer}
              renderItem={({ item }) => (
                <ChatRow
                  conversation={item}
                  onPress={() => router.push({ pathname: '/chat/[pubkey]', params: { pubkey: item.peer } })}
                />
              )}
              contentContainerStyle={styles.listContent}
            />
          )}
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
