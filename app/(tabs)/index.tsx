/**
 * Home Screen
 * 
 * Main wallet view with balance and quick actions.
 */

import React, { useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { formatDistanceToNow } from 'date-fns';
import { Text, FiatAmount } from '@/components/ui';
import { ContentColumn } from '@/components';
import { BalanceCard } from '@/components/wallet';
import { useWalletStore } from '@/stores/walletStore';
import { useWalletSession } from '@/stores/walletSession';
import { useContactFor } from '@/stores/contactsStore';
import { usePosStore } from '@/stores/posStore';
import { useColors } from '@/contexts';
import { spacing, layout } from '@/theme';
import { useResponsive } from '@/hooks';
import { formatSignedAmountStr } from '@/utils/format';
import type { ColorTheme } from '@/theme/colors';
import type { LightningPayment, BitcoinUnit } from '@/types/wallet';

// Styles function - defined before component to ensure it's available
const getStyles = (colors: ColorTheme) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background.primary,
  },
  safeArea: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  logoContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: layout.tabBarHeight + spacing.xl,
  },
  actionsContainer: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.lg,
    marginBottom: spacing.lg,
  },
  actionButton: {
    flex: 1,
  },
  posButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
    borderRadius: layout.radius.lg,
  },
  posIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  posText: { flex: 1, gap: spacing.xxs },
  actionCard: {
    alignItems: 'center',
    paddingVertical: spacing.md,
    // Three tiles share a narrow phone: keep the sides tight so labels fit on one line.
    paddingHorizontal: spacing.xs,
    borderRadius: layout.radius.lg,
    gap: spacing.sm,
  },
  actionIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recentSection: {
    marginTop: spacing.md,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  paymentsList: {
    gap: spacing.sm,
  },
  paymentItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    backgroundColor: colors.background.secondary,
    borderRadius: layout.radius.lg,
    gap: spacing.md,
  },
  paymentIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  paymentDetails: {
    flex: 1,
  },
  emptyState: {
    alignItems: 'center',
    padding: spacing.xl,
    gap: spacing.sm,
  },
  errorContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    gap: spacing.md,
  },
  retryButton: {
    marginTop: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: layout.radius.md,
    borderWidth: 1,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
});

export default function HomeScreen() {
  const router = useRouter();
  const colors = useColors();
  const posEnabled = usePosStore((s) => s.enabled);
  const { isTabletWidth } = useResponsive();
  const {
    balance,
    recentPayments,
    settings,
    isInitializing,
    initError,
    syncNode,
    refreshRecentPayments,
    fetchBtcPrice,
  } = useWalletStore();

  // The session owns the seed and the initialisation it feeds, so Retry asks it
  // rather than reading the keychain here. Nothing runs on mount: AuthGate has
  // already unlocked by the time this screen exists.
  const retry = useWalletSession((state) => state.unlock);

  // Which control started the refresh. The pull-to-refresh spinner must only
  // show for the gesture, not when the button starts the same work.
  const [refreshSource, setRefreshSource] = useState<'pull' | 'button' | null>(null);

  const runRefresh = async (source: 'pull' | 'button') => {
    if (refreshSource) return;
    setRefreshSource(source);
    try {
      // syncNode syncs with the network and updates the balance. A plain
      // refreshBalance only re-reads local state, so nothing would change.
      await syncNode();
      await Promise.all([refreshRecentPayments(), fetchBtcPrice()]);
    } finally {
      setRefreshSource(null);
    }
  };

  const handleSend = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push('/send');
  };

  const handleReceive = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push('/receive');
  };

  const handleBuy = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push('/buy');
  };

  const styles = getStyles(colors);
  
  // Show error state if initialization failed
  if (initError) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background.primary }]}>
        <SafeAreaView style={styles.safeArea}>
          <ContentColumn style={styles.errorContainer}>
            <Ionicons name="warning" size={64} color={colors.status.error} />
            <Text variant="headlineSmall" color={colors.text.primary} align="center">
              Failed to Initialize Wallet
            </Text>
            <Text variant="bodyMedium" color={colors.text.secondary} align="center">
              {initError}
            </Text>
            <TouchableOpacity
              style={[styles.retryButton, { backgroundColor: colors.gold.glow, borderColor: colors.gold.pure }]}
              onPress={retry}
            >
              <Text variant="titleSmall" color={colors.gold.pure}>
                Retry
              </Text>
            </TouchableOpacity>
            {initError?.includes('corrupted') && (
              <TouchableOpacity
                style={[styles.retryButton, { marginTop: spacing.sm }]}
                onPress={() => router.replace('/onboarding')}
              >
                <Text variant="titleSmall" color={colors.text.secondary}>
                  Create New Wallet
                </Text>
              </TouchableOpacity>
            )}
          </ContentColumn>
        </SafeAreaView>
      </View>
    );
  }

  // Show loading state during initialization
  if (isInitializing) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background.primary }]}>
        <SafeAreaView style={styles.safeArea}>
          <ContentColumn style={styles.loadingContainer}>
            <Ionicons name="logo-bitcoin" size={48} color={colors.gold.pure} />
            <Text variant="titleMedium" color={colors.text.primary}>
              Connecting to Lightning Network...
            </Text>
          </ContentColumn>
        </SafeAreaView>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background.primary }]}>
      <SafeAreaView style={styles.safeArea}>
        <ContentColumn style={{ flex: 1 }} maxWidth={isTabletWidth ? 980 : undefined}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.logoContainer}>
              <Ionicons name="logo-bitcoin" size={28} color={colors.gold.pure} />
              <Text variant="headlineSmall" color={colors.text.primary}>
                Starr
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => router.push('/settings')}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Settings"
            >
              <Ionicons name="settings-outline" size={24} color={colors.text.primary} />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={refreshSource === 'pull'}
                onRefresh={() => runRefresh('pull')}
                tintColor={colors.gold.pure}
              />
            }
          >
            {/* Balance Card */}
            <BalanceCard
              balance={balance}
              onRefresh={() => runRefresh('button')}
              isLoading={refreshSource !== null}
            />

            {/* Quick Actions */}
            <View style={styles.actionsContainer}>
              <TouchableOpacity style={styles.actionButton} onPress={handleSend}>
                <View style={[styles.actionCard, { backgroundColor: colors.background.secondary }]}>
                  <View style={[styles.actionIcon, { backgroundColor: colors.background.tertiary }]}>
                    <Ionicons name="arrow-up" size={24} color={colors.text.primary} />
                  </View>
                  <Text variant="titleMedium" color={colors.text.primary} numberOfLines={1} adjustsFontSizeToFit>
                    Send
                  </Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity style={styles.actionButton} onPress={handleReceive}>
                <View style={[styles.actionCard, { backgroundColor: colors.gold.pure }]}>
                  <View style={[styles.actionIcon, { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
                    <Ionicons name="arrow-down" size={24} color="#FFFFFF" />
                  </View>
                  <Text variant="titleMedium" color="#FFFFFF" numberOfLines={1} adjustsFontSizeToFit>
                    Receive
                  </Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity style={styles.actionButton} onPress={handleBuy}>
                <View style={[styles.actionCard, { backgroundColor: colors.background.secondary }]}>
                  <View style={[styles.actionIcon, { backgroundColor: colors.background.tertiary }]}>
                    <Ionicons name="card-outline" size={24} color={colors.text.primary} />
                  </View>
                  <Text variant="titleMedium" color={colors.text.primary} numberOfLines={1} adjustsFontSizeToFit>
                    Buy
                  </Text>
                </View>
              </TouchableOpacity>
            </View>

            {posEnabled && (
              <TouchableOpacity
                style={[styles.posButton, { backgroundColor: colors.background.secondary }]}
                onPress={() => router.push('/pos')}
                accessibilityRole="button"
                accessibilityLabel="Point of sale"
              >
                <View style={[styles.posIcon, { backgroundColor: colors.background.tertiary }]}>
                  <Ionicons name="storefront-outline" size={22} color={colors.gold.pure} />
                </View>
                <View style={styles.posText}>
                  <Text variant="titleMedium" color={colors.text.primary} numberOfLines={1}>
                    Point of sale
                  </Text>
                  <Text variant="bodySmall" color={colors.text.muted} numberOfLines={1}>
                    Charge a customer
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={colors.text.muted} />
              </TouchableOpacity>
            )}

            {/* Recent Activity */}
            <View style={styles.recentSection}>
              <View style={styles.sectionHeader}>
                <Text variant="titleMedium" color={colors.text.primary}>
                  Recent Activity
                </Text>
                {recentPayments.length > 0 && (
                  <TouchableOpacity onPress={() => router.push('/(tabs)/history')}>
                    <Text variant="labelMedium" color={colors.gold.pure}>
                      See All
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              {recentPayments.length > 0 ? (
                <View style={styles.paymentsList}>
                  {recentPayments.map((payment) => (
                    <PaymentItem key={payment.id} payment={payment} currency={settings.bitcoinUnit} />
                  ))}
                </View>
              ) : (
                <View style={styles.emptyState}>
                  <Ionicons name="flash-outline" size={48} color={colors.text.muted} />
                  <Text variant="bodyMedium" color={colors.text.secondary} align="center">
                    No payments yet
                  </Text>
                  <Text variant="bodySmall" color={colors.text.muted} align="center">
                    Send or receive your first Lightning payment
                  </Text>
                </View>
              )}
            </View>
          </ScrollView>
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}

const PaymentItem: React.FC<{ payment: LightningPayment; currency: BitcoinUnit }> = ({ payment, currency }) => {
  const router = useRouter();
  const colors = useColors();
  const isReceive = payment.type === 'receive';
  const styles = getStyles(colors);
  const formattedAmount = formatSignedAmountStr(payment.amountSats, isReceive ? '+' : '-', currency);
  const contact = useContactFor(payment.recipient);
  const title = contact?.name || payment.description || (isReceive ? 'Received' : 'Sent');

  const handlePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    router.push(`/payment/${payment.id}`);
  };

  return (
    <TouchableOpacity
      style={[styles.paymentItem, { backgroundColor: colors.background.secondary }]}
      onPress={handlePress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`${isReceive ? 'Received' : 'Sent'} ${contact?.name ?? payment.description ?? ''}, ${formattedAmount}`}
    >
      <View style={[
        styles.paymentIcon,
        { backgroundColor: isReceive ? colors.status.success + '20' : colors.text.muted + '20' },
      ]}>
        <Ionicons
          name={isReceive ? 'arrow-down' : 'arrow-up'}
          size={16}
          color={isReceive ? colors.status.success : colors.text.primary}
        />
      </View>
      <View style={styles.paymentDetails}>
        <Text variant="titleSmall" numberOfLines={1} color={colors.text.primary}>
          {title}
        </Text>
        <Text variant="bodySmall" color={colors.text.muted}>
          {formatDistanceToNow(payment.timestamp, { addSuffix: true })}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
        <Text
          variant="titleSmall"
          color={isReceive ? colors.status.success : colors.text.primary}
        >
          {formattedAmount}
        </Text>
        <FiatAmount sats={payment.amountSats} style={{ textAlign: 'right' }} />
      </View>
    </TouchableOpacity>
  );
};
