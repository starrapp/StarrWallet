/**
 * Nostr private messages over public relays. There is no server of ours: relays
 * store the encrypted gift wraps and hand them to whoever asks for them.
 *
 * No React Native imports, so it also runs in Node.
 */

import { SimplePool } from 'nostr-tools/pool';
import { finalizeEvent, type NostrEvent, type EventTemplate } from 'nostr-tools/pure';
import { queryProfile } from 'nostr-tools/nip05';
import {
  createMessage,
  dmRelaysOf,
  followsOf,
  openWrap,
  parseChatId,
  profileNameOf,
  profileWithAddress,
  sealAppData,
  openAppData,
  KIND_APP_DATA,
  isRelayUrl,
  KIND_DM_RELAYS,
  KIND_FOLLOWS,
  KIND_GIFT_WRAP,
  KIND_PROFILE,
  type ChatKey,
  type ChatMessage,
} from './core';

export const DEFAULT_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'];

const QUERY_TIMEOUT_MS = 6000;
const PUBLISH_TIMEOUT_MS = 8000;

type Listener = (message: ChatMessage) => void;

class ChatServiceImpl {
  private pool: SimplePool | null = null;
  private key: ChatKey | null = null;
  private myRelays: string[] = DEFAULT_RELAYS;
  private subscription: { close: () => void } | null = null;
  private listeners = new Set<Listener>();
  private seenWraps = new Set<string>();
  private relayCache = new Map<string, { relays: string[]; at: number }>();

  get pubkey(): string | null {
    return this.key?.pubkey ?? null;
  }

  onMessage(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Connects, announces where this key reads messages, and starts receiving. */
  async start(key: ChatKey, relays: string[] = DEFAULT_RELAYS): Promise<void> {
    this.stop();
    const pool = new SimplePool({ enableReconnect: true, enablePing: true });
    this.pool = pool;
    this.key = key;
    this.myRelays = relays;

    // Open the subscription first so messages show while the rest is set up.
    this.subscribe();

    const announced = await pool
      .get(relays, { kinds: [KIND_DM_RELAYS], authors: [key.pubkey] }, { maxWait: QUERY_TIMEOUT_MS })
      .catch(() => null);
    if (this.pool !== pool) return;
    const announcedRelays = dmRelaysOf(announced ?? undefined);
    if (announcedRelays.length === 0) {
      // Senders look this list up to know where to deliver.
      const event = finalizeEvent(
        { kind: KIND_DM_RELAYS, created_at: now(), tags: relays.map((r) => ['relay', r]), content: '' },
        key.secretKey
      );
      await this.publish(relays, event).catch(() => undefined);
    } else if (announcedRelays.some((r) => !this.myRelays.includes(r))) {
      // The key already reads elsewhere (another app): listen there too.
      this.myRelays = [...new Set([...announcedRelays, ...relays])];
      if (this.pool === pool) this.subscribe();
    }
  }

  stop(): void {
    this.subscription?.close();
    this.subscription = null;
    this.pool?.destroy();
    this.pool = null;
    this.key = null;
    this.seenWraps.clear();
    this.relayCache.clear();
  }

  private subscribe(): void {
    const { pool, key } = this;
    if (!pool || !key) return;
    this.subscription?.close();
    this.subscription = pool.subscribe(
      this.myRelays,
      { kinds: [KIND_GIFT_WRAP], '#p': [key.pubkey], limit: 1000 },
      {
        onevent: (event) => this.receive(event),
        onauth: (template) => this.sign(template),
      }
    );
  }

  private receive(event: NostrEvent): void {
    const key = this.key;
    if (!key || this.seenWraps.has(event.id)) return;
    this.seenWraps.add(event.id);
    const message = openWrap(key, event);
    if (!message) return;
    for (const listener of this.listeners) listener(message);
  }

  private async sign(template: EventTemplate) {
    if (!this.key) throw new Error('Chat is not running');
    return finalizeEvent(template, this.key.secretKey);
  }

  /** Sends a message. Resolves once at least one of the recipient's relays accepts it. */
  async send(recipient: string, text: string, relayHints: string[] = []): Promise<ChatMessage> {
    const { key } = this;
    if (!key || !this.pool) throw new Error('Chat is not connected yet');
    const { message, wraps } = createMessage(key, recipient, text);
    const [theirs, own] = wraps;

    const theirRelays = await this.relaysOf(recipient, relayHints);
    await this.publish(theirRelays, theirs.event);
    // The sender's copy lets other devices of this wallet show the message.
    this.seenWraps.add(own.event.id);
    this.publish(this.myRelays, own.event).catch(() => undefined);
    return message;
  }

  /** Where a person reads private messages: their kind 10050 list, else the common relays. */
  private async relaysOf(pubkey: string, hints: string[]): Promise<string[]> {
    const cached = this.relayCache.get(pubkey);
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.relays;
    const lookIn = [...new Set([...hints.filter(isRelayUrl), ...DEFAULT_RELAYS])];
    const event = await this.pool!
      .get(lookIn, { kinds: [KIND_DM_RELAYS], authors: [pubkey] }, { maxWait: QUERY_TIMEOUT_MS })
      .catch(() => null);
    const listed = dmRelaysOf(event ?? undefined);
    const relays = listed.length > 0 ? listed : lookIn;
    this.relayCache.set(pubkey, { relays, at: Date.now() });
    return relays;
  }

  private async publish(relays: string[], event: NostrEvent): Promise<void> {
    if (!this.pool) throw new Error('Chat is not connected yet');
    const attempts = this.pool.publish(relays, event, { onauth: (t) => this.sign(t), maxWait: PUBLISH_TIMEOUT_MS });
    const results = await Promise.allSettled(attempts);
    if (!results.some((r) => r.status === 'fulfilled')) {
      throw new Error('No relay accepted the message. Check your connection and try again.');
    }
  }

  /** Turns what the user typed or scanned into a public key. */
  async resolveChatId(input: string): Promise<{ pubkey: string; relays: string[] }> {
    const parsed = parseChatId(input);
    if (!parsed) throw new Error('Enter a chat ID (npub…) or a Nostr address (name@domain).');
    if (parsed.type === 'pubkey') return { pubkey: parsed.pubkey, relays: parsed.relays };
    const profile = await queryProfile(parsed.address).catch(() => null);
    if (!profile) throw new Error(`No chat ID was found for ${parsed.address}.`);
    return { pubkey: profile.pubkey, relays: (profile.relays ?? []).filter(isRelayUrl) };
  }

  /**
   * Publishes the wallet's Lightning address as this key's Nostr name, so the
   * people it chats with see that and not a chat ID. Null takes the name off.
   */
  async publishName(address: string | null): Promise<void> {
    const { pool, key } = this;
    if (!pool || !key) return;
    const relays = [...new Set([...this.myRelays, ...DEFAULT_RELAYS])];
    const events = await pool.querySync(relays, { kinds: [KIND_PROFILE], authors: [key.pubkey] }, { maxWait: QUERY_TIMEOUT_MS });
    if (this.pool !== pool) return;
    const existing = events.sort((a, b) => b.created_at - a.created_at)[0];
    const content = profileWithAddress(existing, address);
    if (content === null) return;
    await this.publish(relays, finalizeEvent({ kind: KIND_PROFILE, created_at: now(), tags: [], content }, key.secretKey));
  }

  /**
   * Keeps a named piece of this wallet's data on the relays, encrypted so only
   * this wallet can read it. It comes back on any device that has the wallet.
   */
  async saveAppData(name: string, text: string, now = Date.now()): Promise<void> {
    if (!this.key) throw new Error('Chat is not connected yet');
    await this.publish(this.appDataRelays(), sealAppData(this.key, name, text, now));
  }

  /** The newest copy saved under a name, with when it was saved (seconds). Null when there is none. */
  async loadAppData(name: string): Promise<{ text: string; updatedAt: number } | null> {
    const { pool, key } = this;
    if (!pool || !key) throw new Error('Chat is not connected yet');
    const events = await pool.querySync(
      this.appDataRelays(),
      { kinds: [KIND_APP_DATA], authors: [key.pubkey], '#d': [name] },
      { maxWait: QUERY_TIMEOUT_MS }
    );
    for (const event of events.sort((a, b) => b.created_at - a.created_at)) {
      const text = openAppData(key, name, event);
      if (text !== null) return { text, updatedAt: event.created_at };
    }
    return null;
  }

  private appDataRelays(): string[] {
    return [...new Set([...this.myRelays, ...DEFAULT_RELAYS])];
  }

  /** Display names from Nostr profiles. Missing ones are left out. */
  async fetchNames(pubkeys: string[]): Promise<Record<string, string>> {
    if (!this.pool || pubkeys.length === 0) return {};
    const events = await this.pool
      .querySync(DEFAULT_RELAYS, { kinds: [KIND_PROFILE], authors: pubkeys.slice(0, 250) }, { maxWait: QUERY_TIMEOUT_MS })
      .catch(() => [] as NostrEvent[]);
    const newest = new Map<string, NostrEvent>();
    for (const event of events) {
      const current = newest.get(event.pubkey);
      if (!current || event.created_at > current.created_at) newest.set(event.pubkey, event);
    }
    const names: Record<string, string> = {};
    for (const [pubkey, event] of newest) {
      const name = profileNameOf(event);
      if (name) names[pubkey] = name;
    }
    return names;
  }

  /** The people a Nostr account follows. */
  async fetchFollows(pubkey: string): Promise<string[]> {
    if (!this.pool) throw new Error('Chat is not connected yet');
    const events = await this.pool
      .querySync(DEFAULT_RELAYS, { kinds: [KIND_FOLLOWS], authors: [pubkey] }, { maxWait: QUERY_TIMEOUT_MS })
      .catch(() => [] as NostrEvent[]);
    const latest = events.sort((a, b) => b.created_at - a.created_at)[0];
    return followsOf(latest);
  }
}

const now = () => Math.floor(Date.now() / 1000);

export const ChatService = new ChatServiceImpl();
export type { ChatServiceImpl };
