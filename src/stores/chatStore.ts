/**
 * Chat Store
 *
 * Private messages over Nostr. The chat key comes from the wallet's recovery
 * phrase and is held in memory only. Messages are not written to the device:
 * each start reads them again from the relays, which keep them encrypted.
 * What is stored here is small and not secret: when each chat was last read,
 * the names seen for people, the names given to them here, and the chat IDs
 * attached to contacts.
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ChatService } from '@/services/nostr/ChatService';
import {
  addMessage,
  deriveChatKey,
  shortNpub,
  unreadCount,
  type ChatMessage,
  type Conversation,
} from '@/services/nostr/core';
import { useContactsStore } from './contactsStore';

type ChatStatus = 'off' | 'connecting' | 'ready';

interface ChatState {
  status: ChatStatus;
  pubkey: string | null;
  conversations: Record<string, Conversation>;
  // Stored on the device:
  lastRead: Record<string, number>; // peer -> seconds
  names: Record<string, string>; // peer -> name from their Nostr profile
  nicknames: Record<string, string>; // peer -> name the user gave them on this device
  contactChatIds: Record<string, string>; // contact's Lightning address (lowercase) -> peer

  start: (mnemonic: string) => Promise<void>;
  stop: () => void;
  send: (peer: string, text: string) => Promise<void>;
  markRead: (peer: string) => void;
  setContactChatId: (address: string, peer: string | null) => void;
  /** An empty name removes it. */
  setNickname: (peer: string, name: string) => void;
  loadNames: (peers: string[]) => Promise<void>;
  clear: () => void;
}

const stored = { lastRead: {}, names: {}, nicknames: {}, contactChatIds: {} };

let unsubscribe: (() => void) | null = null;
let generation = 0;

export const useChatStore = create<ChatState>()(
  persist(
    (set, get) => ({
      status: 'off',
      pubkey: null,
      conversations: {},
      ...stored,

      start: async (mnemonic) => {
        get().stop();
        const run = ++generation;
        const key = deriveChatKey(mnemonic);
        set({ status: 'connecting', pubkey: key.pubkey, conversations: {} });

        const pending: ChatMessage[] = [];
        let timer: ReturnType<typeof setTimeout> | null = null;
        const flush = () => {
          timer = null;
          if (run !== generation) return;
          const batch = pending.splice(0);
          let conversations = get().conversations;
          for (const message of batch) conversations = addMessage(conversations, message);
          if (conversations !== get().conversations) set({ conversations });
          get().loadNames([...new Set(batch.map((m) => m.peer))]).catch(() => undefined);
        };
        // History arrives as a burst: add it in batches so the list renders once.
        unsubscribe = ChatService.onMessage((message) => {
          pending.push(message);
          timer ??= setTimeout(flush, 150);
        });

        try {
          await ChatService.start(key);
        } catch (err) {
          console.error('[Chat] Failed to start:', err);
        }
        if (run === generation) set({ status: 'ready' });
      },

      stop: () => {
        generation++;
        unsubscribe?.();
        unsubscribe = null;
        ChatService.stop();
        set({ status: 'off', pubkey: null, conversations: {} });
      },

      send: async (peer, text) => {
        const message = await ChatService.send(peer, text);
        set((s) => ({
          conversations: addMessage(s.conversations, message),
          lastRead: { ...s.lastRead, [peer]: Math.max(s.lastRead[peer] ?? 0, message.createdAt) },
        }));
      },

      markRead: (peer) => {
        const conversation = get().conversations[peer];
        if (!conversation || (get().lastRead[peer] ?? 0) >= conversation.lastMessageAt) return;
        set((s) => ({ lastRead: { ...s.lastRead, [peer]: conversation.lastMessageAt } }));
      },

      setContactChatId: (address, peer) =>
        set((s) => {
          const next = { ...s.contactChatIds };
          const key = address.trim().toLowerCase();
          if (peer) next[key] = peer;
          else delete next[key];
          return { contactChatIds: next };
        }),

      setNickname: (peer, name) =>
        set((s) => {
          const next = { ...s.nicknames };
          if (name.trim()) next[peer] = name.trim();
          else delete next[peer];
          return { nicknames: next };
        }),

      loadNames: async (peers) => {
        const missing = peers.filter((p) => !(p in get().names));
        if (missing.length === 0) return;
        const found = await ChatService.fetchNames(missing);
        if (Object.keys(found).length > 0) set((s) => ({ names: { ...s.names, ...found } }));
      },

      clear: () => {
        get().stop();
        set({ ...stored });
      },
    }),
    {
      name: 'starr-wallet-chat',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        lastRead: state.lastRead,
        names: state.names,
        nicknames: state.nicknames,
        contactChatIds: state.contactChatIds,
      }),
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<ChatState>;
        const record = <T,>(value: unknown, fallback: Record<string, T>) =>
          value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, T>) : fallback;
        return {
          ...current,
          lastRead: record(saved.lastRead, current.lastRead),
          names: record(saved.names, current.names),
          nicknames: record(saved.nicknames, current.nicknames),
          contactChatIds: record(saved.contactChatIds, current.contactChatIds),
        };
      },
    }
  )
);

/** The name to show for a person: the one given here, else a saved contact's name, else their Nostr name, else a short chat ID. */
export function useChatName(peer: string): string {
  const contactAddress = useChatStore((s) =>
    Object.keys(s.contactChatIds).find((address) => s.contactChatIds[address] === peer)
  );
  const contactName = useContactsStore((s) =>
    contactAddress ? s.contacts.find((c) => c.address.trim().toLowerCase() === contactAddress)?.name : undefined
  );
  const nickname = useChatStore((s) => s.nicknames[peer]);
  const nostrName = useChatStore((s) => s.names[peer]);
  return nickname ?? contactName ?? nostrName ?? shortNpub(peer);
}

/** Messages from others that arrived after each chat was last opened. */
export function useUnreadTotal(): number {
  return useChatStore((s) =>
    Object.values(s.conversations).reduce((sum, c) => sum + unreadCount(c, s.lastRead[c.peer]), 0)
  );
}
