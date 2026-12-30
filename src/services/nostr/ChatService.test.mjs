// ChatService end to end, against relays that live in this process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// Lets Node load the app's TypeScript, whose relative imports have no extension.
register(
  'data:text/javascript,' +
    encodeURIComponent(`
      export async function resolve(specifier, context, next) {
        if (/^\\.\\.?\\//.test(specifier) && !/\\.[a-z]+$/.test(specifier)) {
          try { return await next(specifier + '.ts', context); } catch {}
        }
        return next(specifier, context);
      }`)
);

const { useWebSocketImplementation: setWebSocket } = await import('nostr-tools/pool');
const { matchFilters } = await import('nostr-tools/filter');
const { verifyEvent, generateSecretKey, getPublicKey } = await import('nostr-tools/pure');
const { ChatService, DEFAULT_RELAYS } = await import('./ChatService.ts');
const { KIND_DM_RELAYS, KIND_GIFT_WRAP, npubOf } = await import('./core.ts');

// --- A minimal relay per URL: stores events, serves REQ, pushes live matches.
const relays = new Map();
const relayOf = (url) => {
  const key = url.replace(/\/+$/, '');
  if (!relays.has(key)) relays.set(key, { events: [], sockets: new Set(), down: false });
  return relays.get(key);
};

class FakeWebSocket {
  static OPEN = 1;
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.subs = new Map();
    this.relay = relayOf(url);
    queueMicrotask(() => {
      if (this.relay.down) {
        this.readyState = 3;
        this.onerror?.({ message: 'down' });
        this.onclose?.({});
        return;
      }
      this.readyState = 1;
      this.relay.sockets.add(this);
      this.onopen?.({});
    });
  }
  emit(message) {
    queueMicrotask(() => this.readyState === 1 && this.onmessage?.({ data: JSON.stringify(message) }));
  }
  send(text) {
    const [type, ...rest] = JSON.parse(text);
    if (type === 'EVENT') {
      const [event] = rest;
      const ok = verifyEvent(event);
      if (ok && !this.relay.events.some((e) => e.id === event.id)) {
        // Replaceable events (10000-19999): keep the newest per author and kind.
        if (event.kind >= 10000 && event.kind < 20000) {
          this.relay.events = this.relay.events.filter((e) => !(e.kind === event.kind && e.pubkey === event.pubkey));
        }
        this.relay.events.push(event);
        for (const socket of this.relay.sockets) {
          for (const [id, filters] of socket.subs) if (matchFilters(filters, event)) socket.emit(['EVENT', id, event]);
        }
      }
      this.emit(['OK', event.id, ok, ok ? '' : 'invalid: bad signature']);
    } else if (type === 'REQ') {
      const [id, ...filters] = rest;
      this.subs.set(id, filters);
      for (const event of this.relay.events) if (matchFilters(filters, event)) this.emit(['EVENT', id, event]);
      this.emit(['EOSE', id]);
    } else if (type === 'CLOSE') {
      this.subs.delete(rest[0]);
    }
  }
  close() {
    this.readyState = 3;
    this.relay.sockets.delete(this);
    queueMicrotask(() => this.onclose?.({}));
  }
}
setWebSocket(FakeWebSocket);

const Service = ChatService.constructor;
const keyOf = (secretKey) => ({ secretKey, pubkey: getPublicKey(secretKey) });
const settle = (ms = 50) => new Promise((r) => setTimeout(r, ms));
const reset = () => relays.clear();
const client = async (relayList) => {
  const key = keyOf(generateSecretKey());
  const service = new Service();
  const inbox = [];
  service.onMessage((m) => inbox.push(m));
  await service.start(key, relayList);
  return { key, service, inbox };
};

test('two wallets exchange messages, and each sees its own sent copy elsewhere', async () => {
  reset();
  const alice = await client();
  const bob = await client();

  // Each announced where it reads messages.
  const announced = relayOf(DEFAULT_RELAYS[0]).events.filter((e) => e.kind === KIND_DM_RELAYS);
  assert.deepEqual(announced.map((e) => e.pubkey).sort(), [alice.key.pubkey, bob.key.pubkey].sort());

  const sent = await alice.service.send(bob.key.pubkey, 'hello bob');
  await bob.service.send(alice.key.pubkey, 'hello alice');
  await settle();

  assert.deepEqual(bob.inbox.map((m) => [m.fromMe, m.peer, m.text]), [[false, alice.key.pubkey, 'hello bob']]);
  assert.equal(bob.inbox[0].id, sent.id);
  assert.deepEqual(alice.inbox.map((m) => [m.fromMe, m.text]), [[false, 'hello alice']]);

  // The relay holds only gift wraps, never the text.
  const stored = relayOf(DEFAULT_RELAYS[0]).events.filter((e) => e.kind === KIND_GIFT_WRAP);
  assert.equal(stored.length, 4);
  assert.ok(!JSON.stringify(stored).includes('hello'));

  // A second device with Alice's key gets the whole conversation, including what she sent.
  const second = new Service();
  const history = [];
  second.onMessage((m) => history.push(m));
  await second.start(alice.key);
  await settle();
  assert.deepEqual(history.map((m) => [m.fromMe, m.text]).sort(), [[false, 'hello alice'], [true, 'hello bob']]);

  for (const s of [alice.service, bob.service, second]) s.stop();
});

test('delivers to the relays the recipient announced, not the default ones', async () => {
  reset();
  const custom = ['wss://inbox.example'];
  const alice = await client();
  const bob = await client(DEFAULT_RELAYS);
  bob.service.stop();

  // Bob moves: he now announces and reads a relay of his own.
  relayOf(DEFAULT_RELAYS[0]).events = relayOf(DEFAULT_RELAYS[0]).events.filter((e) => e.pubkey !== bob.key.pubkey);
  for (const url of DEFAULT_RELAYS.slice(1)) relayOf(url).events = relayOf(url).events.filter((e) => e.pubkey !== bob.key.pubkey);
  const { finalizeEvent } = await import('nostr-tools/pure');
  const list = finalizeEvent({ kind: KIND_DM_RELAYS, created_at: 2_000_000_000, tags: [['relay', custom[0]]], content: '' }, bob.key.secretKey);
  relayOf(DEFAULT_RELAYS[0]).events.push(list);

  const inbox = [];
  bob.service.onMessage((m) => inbox.push(m));
  await bob.service.start(bob.key);
  await alice.service.send(bob.key.pubkey, 'to your own relay');
  await settle();

  assert.equal(relayOf(custom[0]).events.filter((e) => e.kind === KIND_GIFT_WRAP).length, 1);
  assert.deepEqual(inbox.map((m) => m.text), ['to your own relay']);
  alice.service.stop();
  bob.service.stop();
});

test('sending fails clearly when no relay accepts the message', async () => {
  reset();
  const alice = await client();
  const bob = keyOf(generateSecretKey());
  for (const url of DEFAULT_RELAYS) relayOf(url).down = true;
  for (const socket of [...relayOf(DEFAULT_RELAYS[0]).sockets]) socket.close();
  alice.service.stop();
  const offline = new Service();
  await offline.start(alice.key);
  await assert.rejects(() => offline.send(bob.pubkey, 'hi'), /No relay accepted|not connected/);
  offline.stop();
});

test('resolves chat IDs, names and follow lists', async () => {
  reset();
  const alice = await client();
  const bob = keyOf(generateSecretKey());
  assert.deepEqual(await alice.service.resolveChatId(npubOf(bob.pubkey)), { pubkey: bob.pubkey, relays: [] });
  await assert.rejects(() => alice.service.resolveChatId('not an id'), /chat ID/);

  const { finalizeEvent } = await import('nostr-tools/pure');
  const relay = relayOf(DEFAULT_RELAYS[0]);
  relay.events.push(finalizeEvent({ kind: 0, created_at: 5, tags: [], content: JSON.stringify({ name: 'old' }) }, bob.secretKey));
  relay.events.push(finalizeEvent({ kind: 0, created_at: 9, tags: [], content: JSON.stringify({ display_name: 'Bob' }) }, bob.secretKey));
  relay.events.push(finalizeEvent({ kind: 3, created_at: 9, tags: [['p', alice.key.pubkey]], content: '' }, bob.secretKey));
  assert.deepEqual(await alice.service.fetchNames([bob.pubkey, alice.key.pubkey]), { [bob.pubkey]: 'Bob' });
  assert.deepEqual(await alice.service.fetchFollows(bob.pubkey), [alice.key.pubkey]);
  alice.service.stop();
});

test('a wallet shares its Lightning address as its chat name', async () => {
  reset();
  const alice = await client();
  const bob = await client();
  assert.deepEqual(await bob.service.fetchNames([alice.key.pubkey]), {});

  await alice.service.publishName('alice@starr.tips');
  assert.deepEqual(await bob.service.fetchNames([alice.key.pubkey]), { [alice.key.pubkey]: 'alice@starr.tips' });

  // Publishing the same address again sends nothing new.
  const profiles = () => relayOf(DEFAULT_RELAYS[0]).events.filter((e) => e.kind === 0 && e.pubkey === alice.key.pubkey);
  await alice.service.publishName('alice@starr.tips');
  assert.equal(profiles().length, 1);

  // A name chosen in another Nostr app is left alone.
  const { finalizeEvent } = await import('nostr-tools/pure');
  const own = finalizeEvent({ kind: 0, created_at: 5, tags: [], content: JSON.stringify({ name: 'Bob' }) }, bob.key.secretKey);
  relayOf(DEFAULT_RELAYS[0]).events.push(own);
  await bob.service.publishName('bob@starr.tips');
  assert.deepEqual(await alice.service.fetchNames([bob.key.pubkey]), { [bob.key.pubkey]: 'Bob' });

  alice.service.stop();
  bob.service.stop();
});

test('wallet data saved on one device is read on another, newest first', async () => {
  reset();
  const phone = await client();
  const tablet = new Service();
  await tablet.start(phone.key);
  const other = await client();

  assert.equal(await tablet.loadAppData('pos-items'), null);
  await phone.service.saveAppData('pos-items', 'first', 1_000_000);
  await phone.service.saveAppData('pos-items', 'second', 2_000_000);
  await phone.service.saveAppData('something-else', 'unrelated', 3_000_000);
  assert.deepEqual(await tablet.loadAppData('pos-items'), { text: 'second', updatedAt: 2000 });
  // Another wallet sees nothing of it.
  assert.equal(await other.service.loadAppData('pos-items'), null);

  phone.service.stop();
  tablet.stop();
  other.service.stop();
});
