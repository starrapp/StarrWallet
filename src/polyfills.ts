/**
 * Polyfills for React Native
 * Import this at the top of _layout.tsx
 */

import { Buffer } from 'buffer';
import * as ExpoCrypto from 'expo-crypto';

// The Nostr chat code draws random bytes through the Web Crypto name.
const g = globalThis as { crypto?: { getRandomValues?: unknown } };
if (typeof g.crypto?.getRandomValues !== 'function') {
  g.crypto = { ...(g.crypto ?? {}), getRandomValues: ExpoCrypto.getRandomValues };
}

// Make Buffer available globally
if (typeof global.Buffer === 'undefined') {
  global.Buffer = Buffer;
}
