/**
 * LNURL-auth Screen
 *
 * A website asks the wallet to log in. The wallet answers with a key made for
 * that website alone, so no password, email or balance is shared. The user
 * confirms the website's name first. Param: `input`, the scanned or pasted LNURL.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ContentColumn } from '@/components';
import { Button, Text } from '@/components/ui';
import { BreezService, formatSdkError } from '@/services/breez';
import { useWalletStore } from '@/stores/walletStore';
import { useColors } from '@/contexts';
import { spacing, layout } from '@/theme';
import { useResponsive } from '@/hooks';
import type { ParsedLnurlAuth } from '@/types/wallet';

const ACTIONS: Record<string, { title: string; button: string; done: string }> = {
  register: { title: 'Create an account', button: 'Create account', done: 'Account created' },
  login: { title: 'Log in', button: 'Log in', done: 'Logged in' },
  link: { title: 'Link this wallet', button: 'Link wallet', done: 'Wallet linked' },
  auth: { title: 'Confirm', button: 'Confirm', done: 'Confirmed' },
};

export default function LnurlAuthScreen() {
  const router = useRouter();
  const { input } = useLocalSearchParams<{ input?: string }>();
  const colors = useColors();
  const { isTabletWidth } = useResponsive();
  const isInitialized = useWalletStore((s) => s.isInitialized);

  const [request, setRequest] = useState<ParsedLnurlAuth | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!isInitialized) return;
    let cancelled = false;
    (async () => {
      const parsed = input ? await BreezService.parse(input) : null;
      if (cancelled) return;
      if (parsed?.type === 'lnurl_auth') setRequest(parsed);
      else setLoadError(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [input, isInitialized]);

  const labels = ACTIONS[request?.action ?? 'login'] ?? ACTIONS.login;

  const handleConfirm = async () => {
    if (isWorking || !input) return;
    setIsWorking(true);
    setError(null);
    try {
      await BreezService.lnurlAuth(input);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setDone(true);
    } catch (err) {
      setError(formatSdkError(err));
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
        content: { flex: 1, padding: spacing.lg, gap: spacing.md },
        card: {
          padding: spacing.lg,
          borderRadius: layout.radius.lg,
          backgroundColor: colors.background.secondary,
          alignItems: 'center',
          gap: spacing.sm,
        },
        center: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl },
        note: { textAlign: 'center' },
      }),
    [colors]
  );

  let body: React.ReactNode;
  if (done) {
    body = (
      <View style={styles.center}>
        <Ionicons name="checkmark-circle" size={64} color={colors.status.success} />
        <Text variant="titleMedium" color={colors.text.primary} style={styles.note}>
          {labels.done}
        </Text>
        <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
          Go back to {request?.domain} to continue.
        </Text>
        <Button title="Done" variant="primary" size="lg" onPress={() => router.back()} style={{ alignSelf: 'stretch' }} />
      </View>
    );
  } else if (loadError) {
    body = (
      <View style={styles.center}>
        <Ionicons name="alert-circle" size={48} color={colors.status.error} />
        <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
          This login code could not be read. It may have expired.
        </Text>
      </View>
    );
  } else if (!request) {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={colors.gold.pure} />
      </View>
    );
  } else {
    body = (
      <>
        <View style={styles.card}>
          <Ionicons name="key" size={32} color={colors.gold.pure} />
          <Text variant="bodyMedium" color={colors.text.secondary} style={styles.note}>
            {labels.title} at
          </Text>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.note}>
            {request.domain}
          </Text>
        </View>
        <Text variant="bodySmall" color={colors.text.muted} style={styles.note}>
          Check that this is the website you are using. It receives a key made only for it. It does not see your
          balance, your payments or your recovery phrase.
        </Text>
        {error && (
          <Text variant="bodySmall" color={colors.status.error} style={styles.note}>
            {error}
          </Text>
        )}
        <Button
          title={isWorking ? 'One moment...' : labels.button}
          variant="primary"
          size="lg"
          onPress={handleConfirm}
          loading={isWorking}
          disabled={isWorking}
        />
        <Button title="Cancel" variant="ghost" size="md" onPress={() => router.back()} disabled={isWorking} />
      </>
    );
  }

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={styles.headerSide}>
            <Button title="Close" variant="ghost" size="sm" onPress={() => router.back()} />
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            {labels.title}
          </Text>
          <View style={styles.headerSide} />
        </View>
        <ContentColumn style={{ flex: 1 }} maxWidth={isTabletWidth ? 900 : undefined}>
          <View style={styles.content}>{body}</View>
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
