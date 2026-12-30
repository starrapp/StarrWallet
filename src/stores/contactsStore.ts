/**
 * Contacts Store
 *
 * Saved payment recipients. They are kept on this device only, in
 * AsyncStorage: there is no account and no server, so they are not part of the
 * recovery phrase and do not come back after a reinstall.
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';

export interface Contact {
  id: string;
  name: string;
  /** A Lightning address, a Bitcoin address or a Spark address. */
  address: string;
  createdAt: number;
}

/**
 * The form of an address that two spellings of the same destination share.
 * Lightning addresses and bech32 addresses ignore case; base58 does not.
 */
export function contactKey(address: string): string {
  const trimmed = address.trim();
  if (trimmed.includes('@') || /^(bc1|tb1|bcrt1|sp1|spark1|sprt1|sparkrt1)/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return trimmed;
}

interface ContactsState {
  contacts: Contact[];
  /** Throws when the address already belongs to another contact. */
  addContact: (name: string, address: string) => Contact;
  updateContact: (id: string, name: string, address: string) => void;
  removeContact: (id: string) => void;
  clear: () => void;
}

function assertFree(contacts: Contact[], address: string, exceptId?: string) {
  const key = contactKey(address);
  const other = contacts.find((c) => c.id !== exceptId && contactKey(c.address) === key);
  if (other) throw new Error(`This address is already saved as ${other.name}`);
}

const byName = (a: Contact, b: Contact) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

export const useContactsStore = create<ContactsState>()(persist(
  (set, get) => ({
    contacts: [],

    addContact: (name, address) => {
      assertFree(get().contacts, address);
      const contact: Contact = {
        id: Crypto.randomUUID(),
        name: name.trim(),
        address: address.trim(),
        createdAt: Date.now(),
      };
      set({ contacts: [...get().contacts, contact].sort(byName) });
      return contact;
    },

    updateContact: (id, name, address) => {
      assertFree(get().contacts, address, id);
      set({
        contacts: get().contacts
          .map((c) => (c.id === id ? { ...c, name: name.trim(), address: address.trim() } : c))
          .sort(byName),
      });
    },

    removeContact: (id) => set({ contacts: get().contacts.filter((c) => c.id !== id) }),

    clear: () => set({ contacts: [] }),
  }),
  {
    name: 'starr-contacts',
    storage: createJSONStorage(() => AsyncStorage),
  },
));

/** The saved contact for an address, if there is one. */
export function useContactFor(address: string | undefined): Contact | undefined {
  return useContactsStore((s) => {
    if (!address) return undefined;
    const key = contactKey(address);
    return s.contacts.find((c) => contactKey(c.address) === key);
  });
}
