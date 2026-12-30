/**
 * Conversation Screen
 *
 * One private chat. Param: `pubkey`, the other person's Nostr public key (hex).
 */

import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, FlatList, Modal, TextInput, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { format, isSameDay } from 'date-fns';
import { ContentColumn } from '@/components';
import { Button, Input, Text } from '@/components/ui';
import { useChatStore, useChatName } from '@/stores/chatStore';
import { useContactsStore } from '@/stores/contactsStore';
import { openSend } from '@/stores/sendStore';
import { MAX_MESSAGE_LENGTH, shortNpub, type ChatMessage } from '@/services/nostr/core';
import { useColors } from '@/contexts';
import { spacing, layout } from '@/theme';

const NO_MESSAGES: ChatMessage[] = [];

export default function ConversationScreen() {
  const router = useRouter();
  const { pubkey = '' } = useLocalSearchParams<{ pubkey?: string }>();
  const colors = useColors();
  const name = useChatName(pubkey);
  const status = useChatStore((s) => s.status);
  const messages = useChatStore((s) => s.conversations[pubkey]?.messages ?? NO_MESSAGES);
  // The contact this chat ID is attached to, if any: its Lightning address can be paid.
  const payAddress = useChatStore((s) =>
    Object.keys(s.contactChatIds).find((address) => s.contactChatIds[address] === pubkey)
  );
  const contact = useContactsStore((s) =>
    payAddress ? s.contacts.find((c) => c.address.trim().toLowerCase() === payAddress) : undefined
  );

  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The name being typed in the rename box, or null when the box is closed.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const nickname = useChatStore((s) => s.nicknames[pubkey]);

  // Newest first, for an inverted list that stays at the latest message.
  const newestFirst = useMemo(() => [...messages].reverse(), [messages]);

  useEffect(() => {
    useChatStore.getState().markRead(pubkey);
  }, [pubkey, messages.length]);

  useEffect(() => {
    if (status === 'ready') useChatStore.getState().loadNames([pubkey]).catch(() => undefined);
  }, [pubkey, status]);

  const handleSend = async () => {
    const body = text.trim();
    if (!body || isSending) return;
    setIsSending(true);
    setError(null);
    try {
      await useChatStore.getState().send(pubkey, body);
      setText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the message.');
    } finally {
      setIsSending(false);
    }
  };

  const saveName = () => {
    useChatStore.getState().setNickname(pubkey, nameDraft ?? '');
    setNameDraft(null);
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
          gap: spacing.sm,
        },
        headerText: { flex: 1 },
        listContent: { padding: spacing.md, gap: spacing.xs },
        bubble: {
          maxWidth: '82%',
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
          borderRadius: layout.radius.lg,
        },
        mine: { alignSelf: 'flex-end', backgroundColor: colors.gold.pure },
        theirs: { alignSelf: 'flex-start', backgroundColor: colors.background.secondary },
        day: { alignSelf: 'center', marginVertical: spacing.sm },
        composer: {
          flexDirection: 'row',
          alignItems: 'flex-end',
          gap: spacing.sm,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
          borderTopWidth: 1,
          borderTopColor: colors.border.subtle,
        },
        input: {
          flex: 1,
          minHeight: 40,
          maxHeight: 120,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
          borderRadius: layout.radius.lg,
          backgroundColor: colors.background.secondary,
          color: colors.text.primary,
          fontSize: 16,
        },
        sendButton: {
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.gold.pure,
        },
        empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.sm },
        note: { textAlign: 'center' },
        renameBackdrop: { flex: 1, justifyContent: 'center', padding: spacing.lg, backgroundColor: 'rgba(0,0,0,0.6)' },
        renameCard: {
          alignSelf: 'center',
          width: '100%',
          maxWidth: 420,
          padding: spacing.lg,
          gap: spacing.md,
          borderRadius: layout.radius.lg,
          borderWidth: 1,
          borderColor: colors.border.subtle,
          backgroundColor: colors.background.primary,
        },
        renameActions: { flexDirection: 'row', gap: spacing.sm },
      }),
    [colors]
  );

  const renderItem = ({ item, index }: { item: ChatMessage; index: number }) => {
    const older = newestFirst[index + 1];
    const date = new Date(item.createdAt * 1000);
    const showDay = !older || !isSameDay(date, new Date(older.createdAt * 1000));
    return (
      <View>
        {showDay && (
          <Text variant="labelSmall" color={colors.text.muted} style={styles.day}>
            {format(date, 'PP')}
          </Text>
        )}
        <TouchableOpacity
          activeOpacity={0.8}
          style={[styles.bubble, item.fromMe ? styles.mine : styles.theirs]}
          onLongPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            Clipboard.setStringAsync(item.text);
          }}
          accessibilityHint="Hold to copy"
        >
          <Text variant="bodyMedium" color={item.fromMe ? colors.background.primary : colors.text.primary}>
            {item.text}
          </Text>
          <Text
            variant="labelSmall"
            color={item.fromMe ? colors.background.primary : colors.text.muted}
            style={{ alignSelf: 'flex-end', opacity: 0.8 }}
          >
            {format(date, 'p')}
          </Text>
        </TouchableOpacity>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} hitSlop={12} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={26} color={colors.text.primary} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.headerText}
            onPress={() => setNameDraft(nickname ?? '')}
            accessibilityRole="button"
            accessibilityLabel={`${name}. Change name`}
          >
            <Text variant="titleMedium" color={colors.text.primary} numberOfLines={1}>
              {name}
            </Text>
            <Text variant="labelSmall" color={colors.text.muted} numberOfLines={1}>
              {name !== shortNpub(pubkey) ? shortNpub(pubkey) : 'Tap to add a name'}
            </Text>
          </TouchableOpacity>
          {contact && (
            <Button
              title="Pay"
              variant="secondary"
              size="sm"
              icon={<Ionicons name="flash" size={16} color={colors.gold.pure} />}
              onPress={() => openSend({ invoice: contact.address })}
            />
          )}
        </View>

        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          <ContentColumn style={{ flex: 1 }} maxWidth={820}>
            {messages.length === 0 ? (
              <View style={styles.empty}>
                <Ionicons name="lock-closed-outline" size={32} color={colors.text.muted} />
                <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
                  Messages here are end-to-end encrypted. Only you and {name} can read them.
                </Text>
              </View>
            ) : (
              <FlatList
                data={newestFirst}
                inverted
                keyExtractor={(item) => item.id}
                renderItem={renderItem}
                contentContainerStyle={styles.listContent}
                keyboardShouldPersistTaps="handled"
              />
            )}

            {error && (
              <Text variant="bodySmall" color={colors.status.error} style={[styles.note, { padding: spacing.xs }]}>
                {error}
              </Text>
            )}
            <View style={styles.composer}>
              <TextInput
                style={styles.input}
                value={text}
                onChangeText={(value) => {
                  setText(value);
                  setError(null);
                }}
                placeholder={status === 'ready' ? 'Message' : 'Connecting...'}
                placeholderTextColor={colors.text.muted}
                multiline
                maxLength={MAX_MESSAGE_LENGTH}
                editable={status !== 'off'}
                accessibilityLabel="Message"
              />
              <TouchableOpacity
                style={[styles.sendButton, (!text.trim() || isSending) && { opacity: 0.4 }]}
                onPress={handleSend}
                disabled={!text.trim() || isSending}
                accessibilityLabel="Send message"
              >
                {isSending ? (
                  <ActivityIndicator size="small" color={colors.background.primary} />
                ) : (
                  <Ionicons name="arrow-up" size={20} color={colors.background.primary} />
                )}
              </TouchableOpacity>
            </View>
          </ContentColumn>
        </KeyboardAvoidingView>
      </SafeAreaView>

      <Modal visible={nameDraft !== null} transparent animationType="fade" onRequestClose={() => setNameDraft(null)}>
        <KeyboardAvoidingView style={styles.renameBackdrop} behavior="padding">
          <View style={styles.renameCard}>
            <Text variant="titleMedium" color={colors.text.primary}>
              Name this chat
            </Text>
            <Input
              value={nameDraft ?? ''}
              onChangeText={setNameDraft}
              placeholder="Name"
              autoFocus
              maxLength={40}
              autoCapitalize="words"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={saveName}
              accessibilityLabel="Name"
              hint="Only you see this name. It is saved on this device."
            />
            <View style={styles.renameActions}>
              <Button title="Cancel" variant="secondary" size="md" style={{ flex: 1 }} onPress={() => setNameDraft(null)} />
              <Button title="Save" variant="primary" size="md" style={{ flex: 1 }} onPress={saveName} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}
