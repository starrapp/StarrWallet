/**
 * Keychain Service
 *
 * Secure key management using platform-native secure storage.
 * - iOS: Keychain Services with Secure Enclave
 * - Android: Keystore with hardware-backed security
 *
 * The mnemonic is stored with `requireAuthentication: true` — every read
 * triggers a native OS biometric / device-passcode prompt.
 *
 * Every call that opens such a prompt runs inside `runOsPrompt`, so AuthGate
 * does not read the prompt as the user leaving the app. Wrapping happens here
 * and not in the callers, so every caller is covered.
 *
 * CRITICAL SECURITY NOTES:
 * - The mnemonic is the ONLY way to recover funds
 * - Never log, transmit, or store mnemonics in plain text
 */

import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as bip39 from 'bip39';
import { runOsPrompt } from '@/utils/osPrompt';

// Storage keys
const KEYS = {
  MNEMONIC: 'starr_mnemonic',
  WALLET_CREATED: 'starr_wallet_created',
} as const;

// Base options for non-sensitive flags.
const BASE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

/**
 * TEST ONLY. Cloud simulators have no Face ID or fingerprint enrolled and no
 * way to enrol one, so the wallet could not be created there at all. With this
 * on, the phrase is stored without the biometric guard and no prompt is shown.
 *
 * Two conditions, both required: the build sets the flag (only the `simulator`
 * profile in eas.json does), and the app is running on a simulator or
 * emulator. On a real phone it is always off, whatever the build says.
 */
export const BIOMETRICS_BYPASSED_FOR_TESTING =
  process.env.EXPO_PUBLIC_TEST_NO_BIOMETRICS === '1' && Device.isDevice === false;

// Auth-guarded options — native biometric / device-passcode on every read.
const AUTH_OPTIONS: SecureStore.SecureStoreOptions = BIOMETRICS_BYPASSED_FOR_TESTING
  ? BASE_OPTIONS
  : {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    requireAuthentication: true,
    authenticationPrompt: 'Authenticate to access your wallet',
  };

/** No wallet has ever been created on this device. Onboarding is the answer. */
export class NoWalletError extends Error {
  constructor() {
    super('No wallet on this device');
    this.name = 'NoWalletError';
  }
}

/**
 * A wallet exists but its key can no longer be read.
 *
 * `requireAuthentication` puts the entry under `.biometryCurrentSet` on iOS, so
 * re-enrolling Face ID destroys it. The seed phrase is the only way back.
 */
export class WalletKeyLostError extends Error {
  constructor() {
    super('The stored key can no longer be read. Restore your wallet from its seed phrase.');
    this.name = 'WalletKeyLostError';
  }
}

/** Convert SecureStore / auth errors into user-friendly Error. */
function humanizeSecureStoreError(err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('No biometrics are currently enrolled')) {
    return new Error('Please set up biometrics (fingerprint or face) in your device settings to secure your wallet.');
  }
  if (msg.includes('No hardware available')) {
    return new Error('This device does not support biometric authentication.');
  }
  if (msg.includes('permanently invalidated')) {
    // Re-adding biometrics does not bring the entry back: it is stored under
    // `.biometryCurrentSet`, so re-enrolling destroyed it. Only the seed can.
    return new Error('Your biometric data has changed, so the stored key can no longer be read. Restore your wallet from its seed phrase.');
  }
  if (msg.includes('Authenticate') || msg.includes('authentication')) {
    return new Error('Authentication failed. Please try again.');
  }
  return err instanceof Error ? err : new Error(msg);
}

class KeychainServiceImpl {
  /**
   * Check if biometric/device authentication is available and enrolled.
   * Throws a user-friendly error if not.
   */
  async requireAuthentication(): Promise<void> {
    if (BIOMETRICS_BYPASSED_FOR_TESTING) return;
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    if (!hasHardware) {
      throw new Error('This device does not support biometric authentication.');
    }
    const isEnrolled = await LocalAuthentication.isEnrolledAsync();
    if (!isEnrolled) {
      throw new Error('Please set up biometrics (fingerprint or face) in your device settings to secure your wallet.');
    }
  }

  /**
   * Check if wallet has been initialized.
   */
  async isWalletCreated(): Promise<boolean> {
    const value = await SecureStore.getItemAsync(KEYS.WALLET_CREATED, BASE_OPTIONS);
    return value === 'true';
  }

  /**
   * Generate a new BIP39 mnemonic.
   * Uses 256 bits of entropy for 24 words.
   */
  async generateMnemonic(): Promise<string> {
    const entropy = await Crypto.getRandomBytesAsync(32);
    return bip39.entropyToMnemonic(Buffer.from(entropy));
  }

  /**
   * Validate a BIP39 mnemonic.
   */
  validateMnemonic(mnemonic: string): boolean {
    return bip39.validateMnemonic(mnemonic);
  }

  /**
   * Store the mnemonic securely.
   * The key is stored with `requireAuthentication` — on iOS auth is only
   * required on read; on Android it is required on both read and write.
   *
   * CRITICAL: This is the most sensitive operation in the wallet.
   */
  async storeMnemonic(mnemonic: string): Promise<void> {
    if (!this.validateMnemonic(mnemonic)) {
      throw new Error('Invalid mnemonic');
    }

    await this.requireAuthentication();

    try {
      await runOsPrompt(() =>
        SecureStore.setItemAsync(KEYS.MNEMONIC, mnemonic, AUTH_OPTIONS)
      );
    } catch (err) {
      throw humanizeSecureStoreError(err);
    }
    await SecureStore.setItemAsync(KEYS.WALLET_CREATED, 'true', BASE_OPTIONS);

    console.log('[KeychainService] Mnemonic stored securely');
  }

  /**
   * Retrieve the mnemonic. Triggers native biometric / device-passcode prompt.
   */
  async getMnemonic(promptMessage?: string): Promise<string> {
    const options: SecureStore.SecureStoreOptions = promptMessage
      ? { ...AUTH_OPTIONS, authenticationPrompt: promptMessage }
      : AUTH_OPTIONS;

    let mnemonic: string | null;
    try {
      mnemonic = await runOsPrompt(() =>
        SecureStore.getItemAsync(KEYS.MNEMONIC, options)
      );
    } catch (err) {
      throw humanizeSecureStoreError(err);
    }
    if (!mnemonic) {
      // getItemAsync answers null both for a key that never existed and for one
      // the OS invalidated, so WALLET_CREATED is what tells them apart. Reading
      // the second as "no wallet" would open a running wallet unauthorised.
      throw (await this.isWalletCreated())
        ? new WalletKeyLostError()
        : new NoWalletError();
    }
    return mnemonic;
  }

  /**
   * Authenticate user via biometric or device passcode.
   */
  async authenticateUser(promptMessage?: string): Promise<boolean> {
    if (BIOMETRICS_BYPASSED_FOR_TESTING) return true;
    const result = await runOsPrompt(() =>
      LocalAuthentication.authenticateAsync({
        promptMessage: promptMessage || 'Authenticate to continue',
        cancelLabel: 'Cancel',
        disableDeviceFallback: false,
      })
    );

    return result.success;
  }

  /**
   * Clear all wallet data.
   * DANGER: This will delete the mnemonic and all wallet data.
   */
  async clearAllData(): Promise<void> {
    await Promise.all([
      SecureStore.deleteItemAsync(KEYS.MNEMONIC, AUTH_OPTIONS),
      SecureStore.deleteItemAsync(KEYS.WALLET_CREATED, BASE_OPTIONS),
    ]);

    console.log('[KeychainService] All wallet data cleared');
  }
}

// Singleton instance
export const KeychainService = new KeychainServiceImpl();
