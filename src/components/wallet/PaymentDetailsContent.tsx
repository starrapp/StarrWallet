import React, { useMemo, useState } from 'react';
import { View, ScrollView, StyleSheet, TouchableOpacity, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { format } from 'date-fns';
import { useRouter } from 'expo-router';
import { Button, Card, FiatAmount, Text } from '@/components/ui';
import { useContactFor } from '@/stores/contactsStore';
import { useWalletStore } from '@/stores/walletStore';
import { BreezService, formatSdkError } from '@/services/breez';
import { useColors } from '@/contexts';
import { spacing } from '@/theme';
import { formatSignedAmountStr, formatAmountStr } from '@/utils/format';
import type { BitcoinUnit, LightningPayment } from '@/types/wallet';

interface PaymentDetailsContentProps {
  payment: LightningPayment;
  bitcoinUnit: BitcoinUnit;
  contentContainerStyle?: object;
}

export function PaymentDetailsContent({
  payment,
  bitcoinUnit,
  contentContainerStyle,
}: PaymentDetailsContentProps) {
  const colors = useColors();
  const router = useRouter();
  const contact = useContactFor(payment.recipient);
  const successUrl = payment.successAction?.url;

  // A sent Lightning payment that stays pending: ask the network what happened to it.
  const canCheckStatus = payment.type === 'send' && payment.status === 'pending' && !!payment.invoice;
  const [isChecking, setIsChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<string | null>(null);
  const checkStatus = async () => {
    if (isChecking || !payment.invoice) return;
    setIsChecking(true);
    setCheckResult(null);
    try {
      const status = await BreezService.checkLightningSendStatus(payment.invoice);
      setCheckResult(
        {
          completed: 'The payment arrived. Your history updates in a moment.',
          pending: 'The payment is still on its way. Nothing more is needed from you.',
          failed: 'The payment failed. The amount returns to your balance.',
          not_found: 'The network has no record of this payment.',
        }[status]
      );
      if (status !== 'pending') await useWalletStore.getState().syncNode();
    } catch (err) {
      setCheckResult(formatSdkError(err));
    } finally {
      setIsChecking(false);
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        scroll: { flex: 1 },
        scrollContent: { padding: spacing.lg, gap: spacing.lg },
        iconLarge: {
          width: 80,
          height: 80,
          borderRadius: 40,
          alignItems: 'center',
          justifyContent: 'center',
        },
        card: { padding: spacing.md, gap: spacing.sm },
        row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
        label: { marginBottom: spacing.xxs },
        mono: { fontFamily: 'monospace', fontSize: 12 },
      }),
    []
  );

  const isReceive = payment.type === 'receive';
  const statusColor =
    payment.status === 'failed'
      ? colors.status.error
      : payment.status === 'pending'
        ? colors.status.warning
        : isReceive
          ? colors.status.success
          : colors.text.primary;
  const formattedAmount = formatSignedAmountStr(payment.amountSats, isReceive ? '+' : '-', bitcoinUnit);
  const formattedFee = payment.feeSats != null ? formatAmountStr(payment.feeSats, bitcoinUnit) : null;

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.scrollContent, contentContainerStyle]}
      showsVerticalScrollIndicator={false}
    >
      <Card variant="default" style={styles.card}>
        <View style={[styles.iconLarge, { backgroundColor: statusColor + '20' }]}>
          <Ionicons
            name={isReceive ? 'arrow-down' : 'arrow-up'}
            size={40}
            color={statusColor}
          />
        </View>
        <Text variant="headlineMedium" color={colors.text.primary}>
          {formattedAmount}
        </Text>
        <FiatAmount sats={payment.amountSats} style={{ textAlign: 'center' }} />
        <Text variant="bodyMedium" color={colors.text.secondary}>
          {payment.description ?? (isReceive ? 'Received' : 'Sent')}
        </Text>
        <View style={[styles.row, { marginTop: spacing.sm }]}>
          <Text variant="labelMedium" color={colors.text.muted}>
            Status
          </Text>
          <Text variant="labelMedium" color={statusColor} style={{ textTransform: 'capitalize' }}>
            {payment.status}
          </Text>
        </View>
      </Card>

      <Card variant="outlined" style={styles.card}>
        <Text variant="labelMedium" color={colors.text.muted} style={styles.label}>
          Date
        </Text>
        <Text variant="bodyMedium" color={colors.text.primary}>
          {format(new Date(payment.timestamp), 'PPp')}
        </Text>
        {payment.completedAt && (
          <>
            <Text variant="labelMedium" color={colors.text.muted} style={[styles.label, { marginTop: spacing.sm }]}>
              Completed
            </Text>
            <Text variant="bodyMedium" color={colors.text.primary}>
              {format(new Date(payment.completedAt), 'PPp')}
            </Text>
          </>
        )}
        {payment.stablecoinAddress && (
          <>
            <Text variant="labelMedium" color={colors.text.muted} style={[styles.label, { marginTop: spacing.sm }]}>
              To
            </Text>
            <Text variant="bodyMedium" color={colors.text.primary}>
              {payment.stablecoinAddress}
            </Text>
          </>
        )}
        {payment.recipient && (
          <>
            <Text variant="labelMedium" color={colors.text.muted} style={[styles.label, { marginTop: spacing.sm }]}>
              To
            </Text>
            {contact && (
              <Text variant="bodyMedium" color={colors.text.primary}>
                {contact.name}
              </Text>
            )}
            <Text variant="bodyMedium" color={contact ? colors.text.secondary : colors.text.primary}>
              {payment.recipient}
            </Text>
            {!contact && (
              <Button
                title="Save as contact"
                variant="ghost"
                size="sm"
                icon={<Ionicons name="person-add" size={16} color={colors.gold.pure} />}
                onPress={() => router.push({ pathname: '/contact-edit', params: { address: payment.recipient! } })}
                style={{ alignSelf: 'flex-start' }}
              />
            )}
          </>
        )}
        {payment.comment && (
          <>
            <Text variant="labelMedium" color={colors.text.muted} style={[styles.label, { marginTop: spacing.sm }]}>
              Comment
            </Text>
            <Text variant="bodyMedium" color={colors.text.primary}>
              {payment.comment}
            </Text>
          </>
        )}
        {payment.successAction && (
          <>
            <Text variant="labelMedium" color={colors.text.muted} style={[styles.label, { marginTop: spacing.sm }]}>
              Message from recipient
            </Text>
            <Text variant="bodyMedium" color={colors.text.primary}>
              {payment.successAction.text}
            </Text>
            {successUrl && (
              <TouchableOpacity
                onPress={() => {
                  Linking.openURL(successUrl).catch((err) => {
                    console.error('[PaymentDetails] Failed to open success action URL:', err);
                  });
                }}
              >
                <Text variant="bodyMedium" color={colors.gold.pure}>
                  {successUrl}
                </Text>
              </TouchableOpacity>
            )}
          </>
        )}
        {payment.feeSats != null && payment.feeSats > 0n && (
          <>
            <Text variant="labelMedium" color={colors.text.muted} style={[styles.label, { marginTop: spacing.sm }]}>
              Fee
            </Text>
            <Text variant="bodyMedium" color={colors.text.primary}>
              {formattedFee}
            </Text>
            <FiatAmount sats={payment.feeSats} />
          </>
        )}
        {canCheckStatus && (
          <>
            <Button
              title={isChecking ? 'Checking...' : 'Check status'}
              variant="secondary"
              size="sm"
              icon={<Ionicons name="refresh" size={16} color={colors.gold.pure} />}
              onPress={checkStatus}
              loading={isChecking}
              disabled={isChecking}
              style={{ alignSelf: 'flex-start', marginTop: spacing.sm }}
            />
            {checkResult && (
              <Text variant="bodySmall" color={colors.text.secondary}>
                {checkResult}
              </Text>
            )}
          </>
        )}
        <Text variant="labelMedium" color={colors.text.muted} style={[styles.label, { marginTop: spacing.sm }]}>
          Payment hash
        </Text>
        <Text variant="bodySmall" color={colors.text.secondary} style={styles.mono} numberOfLines={1}>
          {payment.paymentHash || '—'}
        </Text>
        {payment.invoice && (
          <>
            <Text variant="labelMedium" color={colors.text.muted} style={[styles.label, { marginTop: spacing.sm }]}>
              Invoice
            </Text>
            <Text variant="bodySmall" color={colors.text.secondary} style={styles.mono} numberOfLines={2}>
              {payment.invoice}
            </Text>
          </>
        )}
      </Card>
    </ScrollView>
  );
}

