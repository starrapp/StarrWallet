/**
 * Add or Edit Contact Screen
 *
 * Params: `id` to edit a saved contact, or `address` to start a new one from a
 * payment.
 */

import React, { useState, useMemo } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Ionicons } from '@expo/vector-icons';
import { ContentColumn } from '@/components';
import { Button, Text, Input } from '@/components/ui';
import { BreezService } from '@/services/breez';
import { useWalletStore } from '@/stores/walletStore';
import { useContactsStore } from '@/stores/contactsStore';
import { useColors } from '@/contexts';
import { spacing } from '@/theme';
import { useResponsive } from '@/hooks';

const MAX_NAME_LENGTH = 40;

/** The address to store, or an error. A contact is a reusable destination, not a one-time invoice. */
async function checkAddress(input: string): Promise<{ address: string } | { error: string }> {
  let parsed;
  try {
    parsed = await BreezService.parse(input);
  } catch {
    return { error: 'Could not check this address. Check it and your connection, then try again.' };
  }
  switch (parsed.type) {
    case 'lnurl_pay':
      if (parsed.address) return { address: parsed.address };
      break;
    case 'bitcoin_address':
    case 'spark_address':
      return { address: parsed.address };
    case 'bolt11_invoice':
    case 'spark_invoice':
      return { error: 'An invoice works only once. Enter a Lightning, Bitcoin or Spark address.' };
  }
  return { error: 'Enter a Lightning address (name@domain), a Bitcoin address or a Spark address.' };
}

export default function ContactEditScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string; address?: string }>();
  const colors = useColors();
  const { isTabletWidth } = useResponsive();
  const isInitialized = useWalletStore((s) => s.isInitialized);
  const existing = useContactsStore((s) => s.contacts.find((c) => c.id === params.id));
  const { addContact, updateContact, removeContact } = useContactsStore.getState();

  const [name, setName] = useState(existing?.name ?? '');
  const [address, setAddress] = useState(existing?.address ?? params.address ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = async () => {
    if (isSaving) return;
    const trimmedName = name.trim();
    const trimmedAddress = address.trim();
    setNameError(trimmedName ? null : 'Enter a name');
    setAddressError(trimmedAddress ? null : 'Enter an address');
    if (!trimmedName || !trimmedAddress) return;

    setIsSaving(true);
    try {
      // An unchanged address was checked when it was saved.
      const checked = existing && existing.address === trimmedAddress
        ? { address: trimmedAddress }
        : await checkAddress(trimmedAddress);
      if ('error' in checked) {
        setAddressError(checked.error);
        return;
      }
      if (existing) updateContact(existing.id, trimmedName, checked.address);
      else addContact(trimmedName, checked.address);
      router.back();
    } catch (err) {
      setAddressError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = () => {
    if (!existing) return;
    Alert.alert('Delete contact', `Delete ${existing.name}? Your payment history is not changed.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          removeContact(existing.id);
          router.back();
        },
      },
    ]);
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
        note: { textAlign: 'center' },
      }),
    [colors]
  );

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={styles.headerSide}>
            <Button title="Cancel" variant="ghost" size="sm" onPress={() => router.back()} />
          </View>
          <Text variant="titleLarge" color={colors.text.primary} style={styles.headerTitle} numberOfLines={1}>
            {existing ? 'Edit contact' : 'New contact'}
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
              label="Name"
              placeholder="Who is this?"
              value={name}
              onChangeText={(text) => {
                setName(text);
                setNameError(null);
              }}
              maxLength={MAX_NAME_LENGTH}
              autoCapitalize="words"
              leftIcon={<Ionicons name="person" size={20} color={colors.text.muted} />}
              error={nameError || undefined}
            />
            <Input
              label="Address"
              placeholder="name@domain, Bitcoin or Spark address"
              value={address}
              onChangeText={(text) => {
                setAddress(text);
                setAddressError(null);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              multiline
              leftIcon={<Ionicons name="flash" size={20} color={colors.text.muted} />}
              error={addressError || undefined}
            />
            <Button
              title={isSaving ? 'Checking...' : 'Save'}
              variant="primary"
              size="lg"
              onPress={handleSave}
              loading={isSaving}
              disabled={isSaving || !isInitialized}
            />
            {existing && (
              <Button title="Delete contact" variant="danger" size="md" onPress={handleDelete} disabled={isSaving} />
            )}
            <Text variant="bodySmall" color={colors.text.muted} style={styles.note}>
              Contacts are saved on this device only. They are not part of your recovery phrase.
            </Text>
          </KeyboardAwareScrollView>
        </ContentColumn>
      </SafeAreaView>
    </View>
  );
}
