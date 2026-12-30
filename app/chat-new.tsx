/**
 * New Chat Screen
 *
 * Starts a chat from a chat ID (npub), a Nostr address (name@domain), a saved
 * contact that has a chat ID, or the follow list of a Nostr account.
 */

import React, { useMemo, useState } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { ContentColumn } from '@/components';
import { Button, Text, Input } from '@/components/ui';
import { ChatService } from '@/services/nostr/ChatService';
import { shortNpub } from '@/services/nostr/core';
import { useChatStore } from '@/stores/chatStore';
import { useContactsStore } from '@/stores/contactsStore';
import { useColors } from '@/contexts';
import { spacing, layout } from '@/theme';
import { useResponsive } from '@/hooks';

const MAX_FOLLOWS_SHOWN = 200;

export default function NewChatScreen() {
  const router = useRouter();
  const colors = useColors();
  const { isTabletWidth } = useResponsive();
  const status = useChatStore((s) => s.status);
  const myPubkey = useChatStore((s) => s.pubkey);
  const names = useChatStore((s) => s.names);
  const contactChatIds = useChatStore((s) => s.contactChatIds);
  const contacts = useContactsStore((s) => s.contacts);
  const chatContacts = useMemo(
    () =>
      contacts
        .map((c) => ({ contact: c, peer: contactChatIds[c.address.trim().toLowerCase()] }))
        .filter((x): x is { contact: (typeof contacts)[number]; peer: string } => !!x.peer),
    [contacts, contactChatIds]
  );

  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const [follows, setFollows] = useState<string[] | null>(null);

  const open = (peer: string) => router.replace({ pathname: '/chat/[pubkey]', params: { pubkey: peer } });

  const resolve = async (): Promise<string | null> => {
    if (status === 'off') {
      setError('Unlock the wallet to use chat.');
      return null;
    }
    setIsWorking(true);
    setError(null);
    try {
      return (await ChatService.resolveChatId(input)).pubkey;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'This chat ID could not be read.');
      return null;
    } finally {
      setIsWorking(false);
    }
  };

  const handleStart = async () => {
    if (isWorking) return;
    const peer = await resolve();
    if (!peer) return;
    if (peer === myPubkey) return setError('This is your own chat ID.');
    open(peer);
  };

  const handleImport = async () => {
    if (isWorking) return;
    const account = await resolve();
    if (!account) return;
    setIsWorking(true);
    try {
      const found = (await ChatService.fetchFollows(account)).filter((p) => p !== myPubkey);
      if (found.length === 0) {
        setError('This account follows nobody, or its list could not be found.');
        return;
      }
      setFollows(found.slice(0, MAX_FOLLOWS_SHOWN));
      useChatStore.getState().loadNames(found.slice(0, MAX_FOLLOWS_SHOWN)).catch(() => undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The list could not be loaded.');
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
        actions: { flexDirection: 'row', gap: spacing.sm },
        action: { flex: 1 },
        person: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
          padding: spacing.md,
          borderRadius: layout.radius.lg,
          backgroundColor: colors.background.secondary,
        },
        personText: { flex: 1 },
        section: { marginTop: spacing.sm },
      }),
    [colors]
  );

  const person = (peer: string, title: string, subtitle: string) => (
    <TouchableOpacity key={peer} style={styles.person} onPress={() => open(peer)}>
      <Ionicons name="person-circle-outline" size={28} color={colors.gold.pure} />
      <View style={styles.personText}>
        <Text variant="titleSmall" color={colors.text.primary} numberOfLines={1}>
          {title}
        </Text>
        <Text variant="bodySmall" color={colors.text.secondary} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.text.muted} />
    </TouchableOpacity>
  );

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={styles.headerSide}>
            <Button title="Close" variant="ghost" size="sm" onPress={() => router.back()} />
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            New chat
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
              label="Chat ID or Nostr address"
              placeholder="npub1… or name@domain"
              value={input}
              onChangeText={(value) => {
                setInput(value);
                setError(null);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              leftIcon={<Ionicons name="at" size={20} color={colors.text.muted} />}
              error={error || undefined}
            />
            <View style={styles.actions}>
              <Button
                title="Paste"
                variant="secondary"
                size="md"
                style={styles.action}
                onPress={async () => {
                  setInput((await Clipboard.getStringAsync()).trim());
                  setError(null);
                }}
              />
              <Button
                title="Scan"
                variant="secondary"
                size="md"
                style={styles.action}
                icon={<Ionicons name="scan" size={16} color={colors.gold.pure} />}
                onPress={() => router.push('/scan')}
              />
            </View>
            <Button
              title={isWorking ? 'Looking up...' : 'Start chat'}
              variant="primary"
              size="lg"
              onPress={handleStart}
              loading={isWorking}
              disabled={isWorking || !input.trim()}
            />
            <Button
              title="Show who this account follows"
              variant="ghost"
              size="md"
              onPress={handleImport}
              disabled={isWorking || !input.trim()}
            />
            <Text variant="bodySmall" color={colors.text.muted}>
              Enter your own Nostr account above and tap &quot;Show who this account follows&quot; to pick from the
              people you already follow.
            </Text>

            {chatContacts.length > 0 && !follows && (
              <>
                <Text variant="labelMedium" color={colors.text.muted} style={styles.section}>
                  Contacts
                </Text>
                {chatContacts.map(({ contact, peer }) => person(peer, contact.name, contact.address))}
              </>
            )}

            {follows && (
              <>
                <Text variant="labelMedium" color={colors.text.muted} style={styles.section}>
                  {follows.length} followed {follows.length === 1 ? 'account' : 'accounts'}
                </Text>
                {follows.map((peer) => person(peer, names[peer] ?? shortNpub(peer), shortNpub(peer)))}
              </>
            )}
          </KeyboardAwareScrollView>
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
