/**
 * Nostr private messages (NIP-17), without any network or React Native code,
 * so `npm test` runs it in Node.
 *
 * A message is a kind 14 "rumor" (unsigned), sealed to the recipient (kind 13,
 * NIP-44 encrypted, signed by the sender) and gift-wrapped (kind 1059, signed
 * by a throwaway key). Relays see only the recipient and a randomised time.
 */

import { privateKeyFromSeedWords } from 'nostr-tools/nip06';
import { finalizeEvent, getPublicKey, verifyEvent, getEventHash, type NostrEvent } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import * as nip44 from 'nostr-tools/nip44';
import * as nip59 from 'nostr-tools/nip59';

export const KIND_PROFILE = 0;
export const KIND_FOLLOWS = 3;
export const KIND_CHAT_MESSAGE = 14;
export const KIND_GIFT_WRAP = 1059;
export const KIND_DM_RELAYS = 10050;
export const KIND_APP_DATA = 30078;

/** Relays hide a gift wrap's real time by up to two days, so subscriptions look back this far. */
export const WRAP_TIME_WINDOW_SECS = 2 * 24 * 60 * 60;

export const MAX_MESSAGE_LENGTH = 4000;

export interface ChatKey {
  secretKey: Uint8Array;
  pubkey: string; // hex
}

export interface ChatMessage {
  id: string; // id of the rumor: the same for the sender's and the recipient's copy
  peer: string; // hex pubkey of the other person
  fromMe: boolean;
  text: string;
  createdAt: number; // seconds
}

/** The wallet's chat identity: the NIP-06 key of its recovery phrase (m/44'/1237'/0'/0/0). */
export function deriveChatKey(mnemonic: string): ChatKey {
  const secretKey = privateKeyFromSeedWords(mnemonic.trim().split(/\s+/).join(' '));
  return { secretKey, pubkey: getPublicKey(secretKey) };
}

export function npubOf(pubkey: string): string {
  return nip19.npubEncode(pubkey);
}

export function shortNpub(pubkey: string): string {
  const npub = npubOf(pubkey);
  return `${npub.slice(0, 10)}…${npub.slice(-6)}`;
}

export type ParsedChatId =
  | { type: 'pubkey'; pubkey: string; relays: string[] }
  | { type: 'nip05'; address: string };

const HEX_KEY = /^[0-9a-f]{64}$/;
const NIP05 = /^[a-z0-9._-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** Reads what a user scans or pastes to start a chat. Never accepts a secret key. */
export function parseChatId(input: string): ParsedChatId | null {
  const text = input.trim().replace(/^nostr:/i, '');
  if (!text) return null;
  const lower = text.toLowerCase();
  if (HEX_KEY.test(lower)) return { type: 'pubkey', pubkey: lower, relays: [] };
  if (lower.startsWith('npub1') || lower.startsWith('nprofile1')) {
    try {
      const decoded = nip19.decode(lower);
      if (decoded.type === 'npub') return { type: 'pubkey', pubkey: decoded.data, relays: [] };
      if (decoded.type === 'nprofile') {
        return { type: 'pubkey', pubkey: decoded.data.pubkey, relays: (decoded.data.relays ?? []).filter(isRelayUrl) };
      }
    } catch {
      // not a valid bech32 string
    }
    return null;
  }
  if (NIP05.test(lower)) return { type: 'nip05', address: lower };
  return null;
}

export function isRelayUrl(url: unknown): url is string {
  return typeof url === 'string' && /^wss:\/\/[a-z0-9.-]+(:[0-9]+)?(\/[^\s]*)?$/i.test(url);
}

export interface OutgoingMessage {
  message: ChatMessage;
  /** One gift wrap for the recipient and one for the sender, so the sender's other devices see it. */
  wraps: { to: string; event: NostrEvent }[];
}

export function createMessage(key: ChatKey, recipient: string, text: string, now = Date.now()): OutgoingMessage {
  const body = text.trim();
  if (!body) throw new Error('Write a message first');
  if (body.length > MAX_MESSAGE_LENGTH) throw new Error('This message is too long');
  if (!HEX_KEY.test(recipient)) throw new Error('This chat ID is not valid');
  if (recipient === key.pubkey) throw new Error('This is your own chat ID');

  // One rumor, sealed and wrapped once per reader, so both copies carry the
  // same message and the same id. (The library's helper tags the sender's own
  // copy with the sender, which makes it a different message.)
  const rumor = nip59.createRumor(
    { kind: KIND_CHAT_MESSAGE, content: body, tags: [['p', recipient]], created_at: Math.floor(now / 1000) },
    key.secretKey
  );
  const wrapFor = (to: string) => ({ to, event: nip59.createWrap(nip59.createSeal(rumor, key.secretKey, to), to) });
  const theirs = wrapFor(recipient);
  const own = wrapFor(key.pubkey);
  const message = openWrap(key, own.event);
  if (!message) throw new Error('Could not prepare this message');
  return { message, wraps: [theirs, own] };
}

/**
 * Opens a gift wrap addressed to this key. Returns null for anything that is
 * not a valid one-to-one text message, including a message whose inner author
 * differs from the key that signed the seal (an impersonation attempt).
 */
export function openWrap(key: ChatKey, wrap: NostrEvent): ChatMessage | null {
  try {
    if (wrap.kind !== KIND_GIFT_WRAP || !verifyEvent(wrap)) return null;
    const seal = JSON.parse(
      nip44.decrypt(wrap.content, nip44.getConversationKey(key.secretKey, wrap.pubkey))
    ) as NostrEvent;
    if (seal.kind !== 13 || !verifyEvent(seal)) return null;
    const rumor = JSON.parse(
      nip44.decrypt(seal.content, nip44.getConversationKey(key.secretKey, seal.pubkey))
    ) as { id?: string; pubkey: string; kind: number; content: unknown; created_at: number; tags: string[][] };

    if (rumor.kind !== KIND_CHAT_MESSAGE || rumor.pubkey !== seal.pubkey) return null;
    if (typeof rumor.content !== 'string' || !rumor.content.trim()) return null;
    if (!Number.isFinite(rumor.created_at) || !Array.isArray(rumor.tags)) return null;

    const recipients = [...new Set(rumor.tags.filter((t) => t[0] === 'p' && HEX_KEY.test(t[1] ?? '')).map((t) => t[1]))];
    // Group chats are not supported: exactly one other person.
    if (recipients.length !== 1) return null;
    const fromMe = rumor.pubkey === key.pubkey;
    const peer = fromMe ? recipients[0] : rumor.pubkey;
    if (!fromMe && recipients[0] !== key.pubkey) return null;
    if (peer === key.pubkey) return null;

    // The id is computed here, never trusted from the sender.
    const id = getEventHash({
      pubkey: rumor.pubkey,
      kind: rumor.kind,
      content: rumor.content,
      created_at: rumor.created_at,
      tags: rumor.tags,
    });
    return {
      id,
      peer,
      fromMe,
      text: rumor.content.slice(0, MAX_MESSAGE_LENGTH),
      createdAt: Math.floor(rumor.created_at),
    };
  } catch {
    return null;
  }
}

export interface Conversation {
  peer: string;
  messages: ChatMessage[]; // oldest first
  lastMessageAt: number;
}

/** Adds a message to its conversation. Returns the same object when the message is already there. */
export function addMessage(
  conversations: Record<string, Conversation>,
  message: ChatMessage
): Record<string, Conversation> {
  const existing = conversations[message.peer];
  if (existing?.messages.some((m) => m.id === message.id)) return conversations;
  const messages = [...(existing?.messages ?? []), message].sort(
    (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)
  );
  return {
    ...conversations,
    [message.peer]: { peer: message.peer, messages, lastMessageAt: messages[messages.length - 1].createdAt },
  };
}

export function unreadCount(conversation: Conversation, lastReadAt: number | undefined): number {
  const since = lastReadAt ?? 0;
  return conversation.messages.filter((m) => !m.fromMe && m.createdAt > since).length;
}

/** The relays listed in a kind 10050 event. */
export function dmRelaysOf(event: { tags: string[][] } | undefined): string[] {
  if (!event) return [];
  return [...new Set(event.tags.filter((t) => t[0] === 'relay' && isRelayUrl(t[1])).map((t) => t[1].replace(/\/+$/, '')))].slice(0, 5);
}

/** Name to show for a kind 0 profile event. */
export function profileNameOf(event: { content: string } | undefined): string | undefined {
  if (!event) return undefined;
  try {
    const data = JSON.parse(event.content) as Record<string, unknown>;
    for (const field of ['display_name', 'name']) {
      const value = data[field];
      if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 40);
    }
  } catch {
    // not JSON
  }
  return undefined;
}

/**
 * The kind 0 profile content that shows a Lightning address as this key's name,
 * or null when nothing should be published. `address` null takes the name off.
 * A name the person chose in another Nostr app is never replaced: only an
 * empty profile, or one whose name is its own Lightning address (set here).
 */
export function profileWithAddress(existing: { content: string } | undefined, address: string | null): string | null {
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = existing ? JSON.parse(existing.content) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch {
    // not JSON: treated as an empty profile
  }
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const name = text(data.name);
  if (text(data.display_name) || (name && name !== text(data.lud16))) return null;
  if (address ? name === address : !name) return null;
  const { name: _name, lud16: _lud16, ...rest } = data;
  return JSON.stringify(address ? { ...rest, name: address, lud16: address } : rest);
}

/**
 * A named piece of this wallet's own data as a Nostr event (NIP-78). The text
 * is encrypted to the wallet's own key, so relays store it but cannot read it,
 * and a newer event with the same name replaces the older one.
 */
export function sealAppData(key: ChatKey, name: string, text: string, now = Date.now()): NostrEvent {
  const content = nip44.encrypt(text, nip44.getConversationKey(key.secretKey, key.pubkey));
  return finalizeEvent(
    { kind: KIND_APP_DATA, created_at: Math.floor(now / 1000), tags: [['d', name]], content },
    key.secretKey
  );
}

/** The text of an event made by `sealAppData`, or null when it is not this key's or cannot be read. */
export function openAppData(key: ChatKey, name: string, event: NostrEvent): string | null {
  try {
    if (event.kind !== KIND_APP_DATA || event.pubkey !== key.pubkey || !verifyEvent(event)) return null;
    if (!event.tags.some((t) => t[0] === 'd' && t[1] === name)) return null;
    return nip44.decrypt(event.content, nip44.getConversationKey(key.secretKey, key.pubkey));
  } catch {
    return null;
  }
}

/** The pubkeys a kind 3 follow list names. */
export function followsOf(event: { tags: string[][] } | undefined): string[] {
  if (!event) return [];
  return [...new Set(event.tags.filter((t) => t[0] === 'p' && HEX_KEY.test(t[1] ?? '')).map((t) => t[1]))];
}
