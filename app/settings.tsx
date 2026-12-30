/**
 * Settings Screen
 */

import React, { useState, useMemo } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  Modal,
  Linking,
  Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { Text, Input } from '@/components/ui';
import { ContentColumn } from '@/components';
import type { BitcoinUnit, FiatCurrency, MaxDepositClaimFeeSetting } from '@/types/wallet';
import { useWalletStore } from '@/stores/walletStore';
import { useContactsStore } from '@/stores/contactsStore';
import { usePosStore } from '@/stores/posStore';
import { BREEZ_CONFIG } from '@/config';
import { useTheme, useColors } from '@/contexts';
import { spacing, layout } from '@/theme';
import { useResponsive } from '@/hooks';
import type { ColorTheme } from '@/theme/colors';

// Currency options
const BITCOIN_UNITS = [
  { value: 'BTC', label: 'Bitcoin', symbol: '₿', description: 'Display as BTC (0.00100000)' },
  { value: 'SATS', label: 'Satoshis', symbol: 'sats', description: 'Display as sats (100,000)' },
];

const FIAT_CURRENCIES = [
  { value: 'USD', label: 'US Dollar', symbol: '$' },
  { value: 'EUR', label: 'Euro', symbol: '€' },
  { value: 'GBP', label: 'British Pound', symbol: '£' },
  { value: 'JPY', label: 'Japanese Yen', symbol: '¥' },
  { value: 'CAD', label: 'Canadian Dollar', symbol: 'C$' },
  { value: 'AUD', label: 'Australian Dollar', symbol: 'A$' },
  { value: 'CHF', label: 'Swiss Franc', symbol: 'CHF' },
  { value: 'CNY', label: 'Chinese Yuan', symbol: '¥' },
  { value: 'INR', label: 'Indian Rupee', symbol: '₹' },
  { value: 'MXN', label: 'Mexican Peso', symbol: '$' },
  { value: 'BRL', label: 'Brazilian Real', symbol: 'R$' },
  { value: 'KRW', label: 'South Korean Won', symbol: '₩' },
];

// External links - replace these with your actual URLs
const EXTERNAL_LINKS = {
  TERMS: 'https://starr.app/terms',
  PRIVACY: 'https://starr.app/privacy',
  SUPPORT: 'https://support.starr.app/',
  ABOUT: 'https://starr.app/about',
  CAREERS: 'mailto:careers@starr.app',
  GITHUB: 'https://github.com/starrapp/StarrWallet',
};

// Get app version from expo constants
const APP_VERSION = Constants.expoConfig?.version || '1.0.0';

function getMaxDepositClaimFeeSubtitle(setting: MaxDepositClaimFeeSetting): string {
  switch (setting.type) {
    case 'conservative':
      return 'Conservative (1 sats/vbyte)';
    case 'network_recommended':
      return `Network recommended (+${setting.leewaySatPerVbyte ?? 1} sats/vbyte)`;
    case 'rate':
      return `Custom rate (${setting.satPerVbyte ?? 10} sats/vbyte)`;
    case 'fixed':
      return `Custom max (${setting.amountSats ?? 1000} sats)`;
    case 'disabled':
      return 'No automatic claiming';
    default:
      return 'Conservative (1 sats/vbyte)';
  }
}

export default function SettingsScreen() {
  const router = useRouter();
  const { isTabletWidth } = useResponsive();
  const { settings, updateSettings, lightningAddress, isLoadingLightningAddress } = useWalletStore();
  const contactCount = useContactsStore((s) => s.contacts.length);
  const posSaleCount = usePosStore((s) => s.sales.length);
  const posEnabled = usePosStore((s) => s.enabled);
  const { mode: themeMode, setMode: setThemeMode, isDark } = useTheme();
  const colors = useColors();
  const styles = useMemo(() => createSettingsStyles(colors), [colors]);
  const [showBitcoinUnitModal, setShowBitcoinUnitModal] = useState(false);
  const [showFiatCurrencyModal, setShowFiatCurrencyModal] = useState(false);
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [showMaxDepositClaimFeeModal, setShowMaxDepositClaimFeeModal] = useState(false);

  const handleBitcoinUnitSelect = (unit: BitcoinUnit) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    updateSettings({ bitcoinUnit: unit });
    setShowBitcoinUnitModal(false);
  };

  const handleFiatCurrencySelect = (currency: FiatCurrency) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    updateSettings({ fiatCurrency: currency });
    setShowFiatCurrencyModal(false);
  };

  // canOpenURL is not used as a gate: on Android 11+ it returns false for any scheme
  // missing from the manifest <queries> block, and mailto is not declared there.
  const openExternalLink = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch (error) {
      console.error('Failed to open link:', error);
      Alert.alert('Error', 'Failed to open link.');
    }
  };

  const handleAbout = () => {
    Alert.alert(
      'About Starr',
      `Version ${APP_VERSION}\n\nStarr is a non-custodial Lightning wallet built for simplicity and security.`,
      [
        { text: 'About', onPress: () => openExternalLink(EXTERNAL_LINKS.ABOUT) },
        { text: 'Careers', onPress: () => openExternalLink(EXTERNAL_LINKS.CAREERS) },
        { text: 'View on GitHub', onPress: () => openExternalLink(EXTERNAL_LINKS.GITHUB) },
        { text: 'OK' },
      ],
      // Android keeps only the first three buttons and defaults to cancelable:
      // false, so 'OK' is dropped and the dialog cannot be dismissed without it.
      { cancelable: true }
    );
  };

  const handleSupport = () => {
    Alert.alert(
      'Get Support',
      'How would you like to get help?',
      [
        { text: 'Visit Support Page', onPress: () => openExternalLink(EXTERNAL_LINKS.SUPPORT) },
        { text: 'Email Support', onPress: () => Linking.openURL('mailto:support@starr.app') },
        { text: 'Careers', onPress: () => openExternalLink(EXTERNAL_LINKS.CAREERS) },
        { text: 'Cancel', style: 'cancel' },
      ],
      // Same as above: on Android 'Cancel' is the dropped fourth button.
      { cancelable: true }
    );
  };

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <ContentColumn style={{ flex: 1 }} maxWidth={isTabletWidth ? 980 : undefined}>
          {/* Header */}
          <View style={styles.header}>
            <TouchableOpacity onPress={() => router.back()} hitSlop={12} accessibilityLabel="Back">
              <Ionicons name="chevron-back" size={26} color={colors.text.primary} />
            </TouchableOpacity>
            <Text variant="headlineMedium" color={colors.text.primary}>
              Settings
            </Text>
          </View>

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Display Section */}
            <View style={styles.section}>
              <Text variant="labelMedium" color={colors.text.muted} style={styles.sectionLabel}>
              Display
              </Text>

              <SettingsItem
                icon="logo-bitcoin"
                title="Bitcoin Unit"
                subtitle={BITCOIN_UNITS.find(u => u.value === settings.bitcoinUnit)?.label ?? settings.bitcoinUnit}
                onPress={() => setShowBitcoinUnitModal(true)}
              />

              <SettingsItem
                icon="cash"
                title="Fiat Currency"
                subtitle={FIAT_CURRENCIES.find(c => c.value === settings.fiatCurrency)?.label ?? settings.fiatCurrency}
                onPress={() => setShowFiatCurrencyModal(true)}
              />

              <SettingsItem
                icon={isDark ? 'moon' : 'sunny'}
                title="Theme"
                subtitle={themeMode === 'system' ? 'System' : themeMode === 'dark' ? 'Dark' : 'Light'}
                onPress={() => setShowThemeModal(true)}
              />
            </View>

            <View style={styles.section}>
              <Text variant="labelMedium" color={colors.text.muted} style={styles.sectionLabel}>
              Send
              </Text>
              <SettingsItem
                icon="people"
                title="Contacts"
                subtitle={contactCount === 0 ? 'None saved' : contactCount === 1 ? '1 contact' : `${contactCount} contacts`}
                onPress={() => router.push('/contacts')}
              />
            </View>

            <View style={styles.section}>
              <Text variant="labelMedium" color={colors.text.muted} style={styles.sectionLabel}>
              Receive
              </Text>
              {!!BREEZ_CONFIG.LNURL_DOMAIN && (
                <SettingsItem
                  icon="at"
                  title="Lightning Address"
                  subtitle={
                    lightningAddress ? lightningAddress.address
                      : lightningAddress === null ? 'Not set'
                        : isLoadingLightningAddress ? 'Loading...' : 'Unavailable'
                  }
                  onPress={() => router.push('/lightning-address')}
                />
              )}
              <SettingsItem
                icon="storefront"
                title="Point of sale"
                subtitle={
                  !posEnabled ? 'Turn on to charge customers from the home screen'
                    : posSaleCount === 0 ? 'On. Open it from the home screen.'
                      : posSaleCount === 1 ? 'On · 1 sale' : `On · ${posSaleCount} sales`
                }
                trailing={
                  <Switch
                    value={posEnabled}
                    onValueChange={(value) => usePosStore.getState().setEnabled(value)}
                    trackColor={{ false: colors.background.elevated, true: colors.gold.pure }}
                    accessibilityLabel="Point of sale"
                  />
                }
                onPress={posEnabled ? () => router.push('/pos') : undefined}
              />
            </View>

            {/* Deposits / On-chain Section */}
            <View style={styles.section}>
              <Text variant="labelMedium" color={colors.text.muted} style={styles.sectionLabel}>
              Deposits
              </Text>
              <SettingsItem
                icon="cash-outline"
                title="Max fee for auto-claim"
                subtitle={getMaxDepositClaimFeeSubtitle(settings.maxDepositClaimFee)}
                onPress={() => setShowMaxDepositClaimFeeModal(true)}
              />
            </View>

            {/* Developer Section */}
            <View style={styles.section}>
              <Text variant="labelMedium" color={colors.text.muted} style={styles.sectionLabel}>
              Developer
              </Text>

            </View>

            {/* About Section */}
            <View style={styles.section}>
              <Text variant="labelMedium" color={colors.text.muted} style={styles.sectionLabel}>
              About
              </Text>

              <SettingsItem
                icon="information-circle"
                title="About Starr"
                subtitle={`Version ${APP_VERSION}`}
                onPress={handleAbout}
              />

              <SettingsItem
                icon="document-text"
                title="Terms of Service"
                onPress={() => openExternalLink(EXTERNAL_LINKS.TERMS)}
              />

              <SettingsItem
                icon="shield"
                title="Privacy Policy"
                onPress={() => openExternalLink(EXTERNAL_LINKS.PRIVACY)}
              />

              <SettingsItem
                icon="help-circle"
                title="Support"
                subtitle="Get help with Starr"
                onPress={handleSupport}
              />
            </View>

            {/* Danger Zone */}
            <View style={styles.section}>
              <Text variant="labelMedium" color={colors.status.error} style={styles.sectionLabel}>
              Danger zone
              </Text>

              <TouchableOpacity
                style={styles.dangerButton}
                onPress={() => router.push('/delete-wallet')}
              >
                <Ionicons name="trash" size={20} color={colors.status.error} />
                <Text variant="titleSmall" color={colors.status.error}>
                Delete Wallet
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </ContentColumn>
      </SafeAreaView>

      {/* Bitcoin Unit Selection Modal */}
      <Modal
        visible={showBitcoinUnitModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowBitcoinUnitModal(false)}
      >
        <View style={styles.modalContainer}>
          <SafeAreaView style={styles.modalSafeArea}>
            <View style={styles.modalHeader}>
              <Text variant="headlineSmall" color={colors.text.primary}>
                Bitcoin Unit
              </Text>
              <TouchableOpacity
                style={styles.modalCloseButton}
                onPress={() => setShowBitcoinUnitModal(false)}
              >
                <Ionicons name="close" size={24} color={colors.text.primary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false}>
              <View style={styles.modalSection}>
                {BITCOIN_UNITS.map((unit) => (
                  <TouchableOpacity
                    key={unit.value}
                    style={[
                      styles.currencyOption,
                      settings.bitcoinUnit === unit.value && styles.currencyOptionSelected,
                    ]}
                    onPress={() => handleBitcoinUnitSelect(unit.value as BitcoinUnit)}
                  >
                    <View style={styles.currencyInfo}>
                      <View style={styles.currencyHeader}>
                        <Text variant="titleMedium" color={colors.text.primary}>
                          {unit.label}
                        </Text>
                        <Text variant="titleSmall" color={colors.gold.pure}>
                          {unit.symbol}
                        </Text>
                      </View>
                      <Text variant="bodySmall" color={colors.text.muted}>
                        {unit.description}
                      </Text>
                    </View>
                    {settings.bitcoinUnit === unit.value && (
                      <Ionicons name="checkmark-circle" size={24} color={colors.gold.pure} />
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>

      {/* Fiat Currency Selection Modal */}
      <Modal
        visible={showFiatCurrencyModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowFiatCurrencyModal(false)}
      >
        <View style={styles.modalContainer}>
          <SafeAreaView style={styles.modalSafeArea}>
            <View style={styles.modalHeader}>
              <Text variant="headlineSmall" color={colors.text.primary}>
                Fiat Currency
              </Text>
              <TouchableOpacity
                style={styles.modalCloseButton}
                onPress={() => setShowFiatCurrencyModal(false)}
              >
                <Ionicons name="close" size={24} color={colors.text.primary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false}>
              <View style={styles.modalSection}>
                {FIAT_CURRENCIES.map((currency) => (
                  <TouchableOpacity
                    key={currency.value}
                    style={[
                      styles.currencyOption,
                      settings.fiatCurrency === currency.value && styles.currencyOptionSelected,
                    ]}
                    onPress={() => handleFiatCurrencySelect(currency.value as FiatCurrency)}
                  >
                    <View style={styles.currencyInfo}>
                      <View style={styles.currencyHeader}>
                        <Text variant="titleMedium" color={colors.text.primary}>
                          {currency.label}
                        </Text>
                        <Text variant="bodyMedium" color={colors.text.secondary}>
                          {currency.symbol} ({currency.value})
                        </Text>
                      </View>
                    </View>
                    {settings.fiatCurrency === currency.value && (
                      <Ionicons name="checkmark-circle" size={24} color={colors.accent.cyan} />
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>

      {/* Theme Selection Modal */}
      <Modal
        visible={showThemeModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowThemeModal(false)}
      >
        <View style={styles.modalContainer}>
          <SafeAreaView style={styles.modalSafeArea}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <Text variant="headlineSmall" color={colors.text.primary}>
                Select Theme
              </Text>
              <TouchableOpacity
                style={styles.modalCloseButton}
                onPress={() => setShowThemeModal(false)}
              >
                <Ionicons name="close" size={24} color={colors.text.primary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false}>
              {/* Theme Options */}
              <View style={styles.modalSection}>
                {[
                  { value: 'dark' as const, label: 'Dark', icon: 'moon' as const, description: 'Deep space dark theme' },
                  { value: 'light' as const, label: 'Light', icon: 'sunny' as const, description: 'Clean and bright theme' },
                  { value: 'system' as const, label: 'System', icon: 'phone-portrait' as const, description: 'Follow device settings' },
                ].map((option) => (
                  <TouchableOpacity
                    key={option.value}
                    style={[
                      styles.currencyOption,
                      themeMode === option.value && styles.currencyOptionSelected,
                    ]}
                    onPress={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      setThemeMode(option.value);
                      setShowThemeModal(false);
                    }}
                  >
                    <View style={styles.themeOptionIcon}>
                      <Ionicons
                        name={option.icon}
                        size={24}
                        color={themeMode === option.value ? colors.gold.pure : colors.text.secondary}
                      />
                    </View>
                    <View style={styles.currencyInfo}>
                      <Text variant="titleMedium" color={colors.text.primary}>
                        {option.label}
                      </Text>
                      <Text variant="bodySmall" color={colors.text.muted}>
                        {option.description}
                      </Text>
                    </View>
                    {themeMode === option.value && (
                      <Ionicons name="checkmark-circle" size={24} color={colors.gold.pure} />
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>

      {/* Max deposit claim fee Modal */}
      <Modal
        visible={showMaxDepositClaimFeeModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowMaxDepositClaimFeeModal(false)}
      >
        <View style={styles.modalContainer}>
          <SafeAreaView style={styles.modalSafeArea}>
            <View style={styles.modalHeader}>
              <Text variant="headlineSmall" color={colors.text.primary}>
                Max fee for auto-claim
              </Text>
              <TouchableOpacity
                style={styles.modalCloseButton}
                onPress={() => setShowMaxDepositClaimFeeModal(false)}
              >
                <Ionicons name="close" size={24} color={colors.text.primary} />
              </TouchableOpacity>
            </View>
            <Text variant="bodySmall" color={colors.text.muted} style={styles.modalHint}>
              Maximum fee the wallet will pay to automatically claim on-chain deposits. Takes effect after next unlock.
            </Text>
            <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false}>
              <View style={styles.modalSection}>
                {(
                  [
                    { type: 'conservative' as const, label: 'Conservative', description: '1 sats/vbyte (default)' },
                    { type: 'network_recommended' as const, label: 'Network recommended', description: 'Fastest fee + leeway' },
                    { type: 'rate' as const, label: 'Custom rate', description: 'Max sats per vbyte' },
                    { type: 'fixed' as const, label: 'Custom max sats', description: 'Max total fee in sats' },
                    { type: 'disabled' as const, label: 'Disabled', description: 'No automatic claiming' },
                  ] as const
                ).map(({ type, label, description }) => (
                  <TouchableOpacity
                    key={type}
                    style={[
                      styles.currencyOption,
                      settings.maxDepositClaimFee.type === type && styles.currencyOptionSelected,
                    ]}
                    onPress={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      const current = settings.maxDepositClaimFee;
                      if (type === 'network_recommended') {
                        updateSettings({
                          maxDepositClaimFee: {
                            type: 'network_recommended',
                            leewaySatPerVbyte: current.type === 'network_recommended' ? current.leewaySatPerVbyte ?? 1 : 1,
                          },
                        });
                      } else if (type === 'rate') {
                        updateSettings({
                          maxDepositClaimFee: {
                            type: 'rate',
                            satPerVbyte: current.type === 'rate' ? current.satPerVbyte ?? 10 : 10,
                          },
                        });
                      } else if (type === 'fixed') {
                        updateSettings({
                          maxDepositClaimFee: {
                            type: 'fixed',
                            amountSats: current.type === 'fixed' ? current.amountSats ?? 1000 : 1000,
                          },
                        });
                      } else {
                        updateSettings({ maxDepositClaimFee: { type } });
                      }
                    }}
                  >
                    <View style={styles.currencyInfo}>
                      <Text variant="titleMedium" color={colors.text.primary}>
                        {label}
                      </Text>
                      <Text variant="bodySmall" color={colors.text.muted}>
                        {description}
                      </Text>
                    </View>
                    {settings.maxDepositClaimFee.type === type && (
                      <Ionicons name="checkmark-circle" size={24} color={colors.gold.pure} />
                    )}
                  </TouchableOpacity>
                ))}
              </View>
              {settings.maxDepositClaimFee.type === 'network_recommended' && (
                <View style={styles.modalSection}>
                  <Text variant="labelMedium" color={colors.gold.pure} style={styles.modalSectionLabel}>
                    Leeway (sats/vbyte)
                  </Text>
                  <View style={styles.leewayRow}>
                    {[0, 1, 2].map((leeway) => (
                      <TouchableOpacity
                        key={leeway}
                        style={[
                          styles.leewayChip,
                          (settings.maxDepositClaimFee.leewaySatPerVbyte ?? 1) === leeway && styles.leewayChipSelected,
                        ]}
                        onPress={() => {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          updateSettings({
                            maxDepositClaimFee: {
                              type: 'network_recommended',
                              leewaySatPerVbyte: leeway,
                            },
                          });
                        }}
                      >
                        <Text
                          variant="bodyMedium"
                          color={(settings.maxDepositClaimFee.leewaySatPerVbyte ?? 1) === leeway ? colors.gold.pure : colors.text.secondary}
                        >
                          {leeway}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}
              {settings.maxDepositClaimFee.type === 'rate' && (
                <View style={styles.modalSection}>
                  <Input
                    label="Sats per vbyte"
                    keyboardType="number-pad"
                    value={String(settings.maxDepositClaimFee.satPerVbyte ?? 10)}
                    onChangeText={(t) => {
                      const n = parseInt(t.replace(/\D/g, ''), 10);
                      if (!Number.isNaN(n) && n >= 1 && n <= 1000) {
                        updateSettings({
                          maxDepositClaimFee: { type: 'rate', satPerVbyte: n },
                        });
                      } else if (t === '') {
                        updateSettings({
                          maxDepositClaimFee: { type: 'rate', satPerVbyte: 1 },
                        });
                      }
                    }}
                    containerStyle={styles.modalInput}
                  />
                </View>
              )}
              {settings.maxDepositClaimFee.type === 'fixed' && (
                <View style={styles.modalSection}>
                  <Input
                    label="Max fee (sats)"
                    keyboardType="number-pad"
                    value={String(settings.maxDepositClaimFee.amountSats ?? 1000)}
                    onChangeText={(t) => {
                      const n = parseInt(t.replace(/\D/g, ''), 10);
                      if (!Number.isNaN(n) && n >= 1 && n <= 1000000) {
                        updateSettings({
                          maxDepositClaimFee: { type: 'fixed', amountSats: n },
                        });
                      } else if (t === '') {
                        updateSettings({
                          maxDepositClaimFee: { type: 'fixed', amountSats: 1 },
                        });
                      }
                    }}
                    containerStyle={styles.modalInput}
                  />
                </View>
              )}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
    </View>
  );
}

// Settings item component
interface SettingsItemProps {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  trailing?: React.ReactNode;
  onPress?: () => void;
}

const SettingsItem: React.FC<SettingsItemProps> = ({
  icon,
  title,
  subtitle,
  trailing,
  onPress,
}) => {
  const colors = useColors();
  const styles = useMemo(() => createSettingsItemStyles(colors), [colors]);

  const content = (
    <View style={styles.itemContainer}>
      <View style={styles.itemIcon}>
        <Ionicons name={icon} size={20} color={colors.gold.pure} />
      </View>
      <View style={styles.itemContent}>
        <Text variant="titleSmall" color={colors.text.primary}>
          {title}
        </Text>
        {subtitle && (
          <Text variant="bodySmall" color={colors.text.muted}>
            {subtitle}
          </Text>
        )}
      </View>
      {trailing || (onPress && (
        <Ionicons name="chevron-forward" size={20} color={colors.text.muted} />
      ))}
    </View>
  );

  if (onPress) {
    return (
      <TouchableOpacity onPress={onPress}>
        {content}
      </TouchableOpacity>
    );
  }

  return content;
};

const createSettingsStyles = (colors: ColorTheme) => StyleSheet.create({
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
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: spacing.xl,
  },
  section: {
    marginBottom: spacing.xl,
  },
  sectionLabel: {
    marginBottom: spacing.sm,
    marginLeft: spacing.sm,
  },
  itemContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    backgroundColor: colors.background.secondary,
    borderRadius: layout.radius.lg,
    marginBottom: spacing.sm,
    gap: spacing.md,
  },
  itemIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.background.tertiary,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemContent: {
    flex: 1,
  },
  dangerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.md,
    backgroundColor: colors.status.error + '15',
    borderRadius: layout.radius.lg,
    borderWidth: 1,
    borderColor: colors.status.error + '30',
    gap: spacing.sm,
  },
  // Modal styles
  modalContainer: {
    flex: 1,
    backgroundColor: colors.background.primary,
  },
  modalSafeArea: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  modalCloseButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.overlay.light,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalScroll: {
    flex: 1,
    padding: spacing.lg,
  },
  modalHint: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  modalSection: {
    marginBottom: spacing.xl,
  },
  modalSectionLabel: {
    marginBottom: spacing.md,
  },
  fiatHint: {
    marginBottom: spacing.md,
    marginTop: -spacing.sm,
  },
  leewayRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  leewayChip: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: layout.radius.md,
    backgroundColor: colors.background.secondary,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  leewayChipSelected: {
    borderColor: colors.gold.pure,
    backgroundColor: colors.gold.glow,
  },
  modalInput: {
    marginTop: spacing.sm,
  },
  currencyOption: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    backgroundColor: colors.background.secondary,
    borderRadius: layout.radius.lg,
    marginBottom: spacing.sm,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  currencyOptionSelected: {
    borderColor: colors.gold.pure,
    backgroundColor: colors.gold.glow,
  },
  currencyInfo: {
    flex: 1,
  },
  currencyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  themeOptionIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.background.tertiary,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
});

const createSettingsItemStyles = (colors: ColorTheme) => StyleSheet.create({
  itemContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    backgroundColor: colors.background.secondary,
    borderRadius: layout.radius.lg,
    marginBottom: spacing.sm,
    gap: spacing.md,
  },
  itemIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.background.tertiary,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemContent: {
    flex: 1,
  },
});
