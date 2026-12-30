/**
 * My Chat ID Screen
 *
 * The wallet's Nostr public key as a QR code. Sharing it lets others start a
 * chat. It is safe to share: it is not the recovery phrase and cannot move funds.
 */

import React, { useMemo } from 'react';
import { View, StyleSheet, Share } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import QRCode from 'react-native-qrcode-svg';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { ContentColumn } from '@/components';
import { Button, Text } from '@/components/ui';
import { useChatStore } from '@/stores/chatStore';
import { npubOf } from '@/services/nostr/core';
import { useColors } from '@/contexts';
import { spacing, layout } from '@/theme';

export default function ChatIdScreen() {
  const router = useRouter();
  const colors = useColors();
  const pubkey = useChatStore((s) => s.pubkey);
  const npub = pubkey ? npubOf(pubkey) : null;
  const [copied, setCopied] = React.useState(false);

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
        content: { flex: 1, padding: spacing.lg, gap: spacing.md, alignItems: 'center' },
        qr: { padding: spacing.md, borderRadius: layout.radius.lg, backgroundColor: '#FFFFFF' },
        mono: { fontFamily: 'monospace', fontSize: 12, textAlign: 'center' },
        note: { textAlign: 'center' },
        actions: { alignSelf: 'stretch', gap: spacing.sm },
      }),
    [colors]
  );

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={styles.headerSide}>
            <Button title="Close" variant="ghost" size="sm" onPress={() => router.back()} />
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            My chat ID
          </Text>
          <View style={styles.headerSide} />
        </View>
        <ContentColumn style={{ flex: 1 }} maxWidth={520}>
          <View style={styles.content}>
            {npub ? (
              <>
                <View style={styles.qr}>
                  <QRCode value={`nostr:${npub}`} size={220} />
                </View>
                <Text variant="bodySmall" color={colors.text.secondary} style={styles.mono}>
                  {npub}
                </Text>
                <Text variant="bodySmall" color={colors.text.muted} style={styles.note}>
                  Anyone with this ID can send you a private message. It is safe to share: it cannot move your funds
                  and it is not your recovery phrase. It comes back when you restore this wallet.
                </Text>
                <View style={styles.actions}>
                  <Button
                    title={copied ? 'Copied' : 'Copy'}
                    variant="primary"
                    size="lg"
                    icon={<Ionicons name="copy-outline" size={18} color={colors.background.primary} />}
                    onPress={async () => {
                      await Clipboard.setStringAsync(npub);
                      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                      setCopied(true);
                    }}
                  />
                  <Button
                    title="Share"
                    variant="secondary"
                    size="lg"
                    onPress={() => Share.share({ message: npub }).catch(() => undefined)}
                  />
                </View>
              </>
            ) : (
              <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
                Unlock the wallet to see your chat ID.
              </Text>
            )}
          </View>
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
