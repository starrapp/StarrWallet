/**
 * Contacts Store
 *
 * Saved payment recipients: a name and a Lightning address. The Breez SDK
 * stores them and syncs them between the devices that use this wallet, so
 * there is no server of ours. This store is the in-memory copy the UI reads.
 */

import { create } from 'zustand';
import { BreezService } from '@/services/breez';
import type { Contact } from '@/types/wallet';

export type { Contact };

/** Lightning addresses ignore case. */
export function contactKey(address: string): string {
  return address.trim().toLowerCase();
}

interface ContactsState {
  contacts: Contact[];
  /** Reads the contacts from the SDK. Needs an initialized wallet. */
  load: () => Promise<void>;
  /** Rejects when the address already belongs to another contact. */
  addContact: (name: string, address: string) => Promise<void>;
  updateContact: (id: string, name: string, address: string) => Promise<void>;
  removeContact: (id: string) => Promise<void>;
  /** Forgets the in-memory copy, for a locked or removed wallet. */
  clear: () => void;
}

function assertFree(contacts: Contact[], address: string, exceptId?: string) {
  const key = contactKey(address);
  const other = contacts.find((c) => c.id !== exceptId && contactKey(c.address) === key);
  if (other) throw new Error(`This address is already saved as ${other.name}`);
}

const byName = (a: Contact, b: Contact) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

// A load that started before a clear must not bring the old wallet's contacts back.
let generation = 0;

export const useContactsStore = create<ContactsState>()((set, get) => ({
  contacts: [],

  load: async () => {
    const current = generation;
    const contacts = await BreezService.listContacts();
    if (current === generation) set({ contacts: contacts.sort(byName) });
  },

  addContact: async (name, address) => {
    assertFree(get().contacts, address);
    const contact = await BreezService.addContact(name.trim(), address.trim());
    set({ contacts: [...get().contacts.filter((c) => c.id !== contact.id), contact].sort(byName) });
  },

  updateContact: async (id, name, address) => {
    assertFree(get().contacts, address, id);
    const contact = await BreezService.updateContact(id, name.trim(), address.trim());
    set({ contacts: get().contacts.map((c) => (c.id === id ? contact : c)).sort(byName) });
  },

  removeContact: async (id) => {
    await BreezService.deleteContact(id);
    set({ contacts: get().contacts.filter((c) => c.id !== id) });
  },

  clear: () => {
    generation += 1;
    set({ contacts: [] });
  },
}));

// A sync can bring contacts added on another device.
BreezService.on('sync', () => {
  useContactsStore.getState().load().catch((err) => {
    console.error('[Contacts] Failed to load contacts:', err);
  });
});

/** The saved contact for an address, if there is one. */
export function useContactFor(address: string | undefined): Contact | undefined {
  return useContactsStore((s) => {
    if (!address) return undefined;
    const key = contactKey(address);
    return s.contacts.find((c) => contactKey(c.address) === key);
  });
}
