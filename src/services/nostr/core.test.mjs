import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import * as nip44 from 'nostr-tools/nip44';
import * as nip59 from 'nostr-tools/nip59';
import {
  deriveChatKey, npubOf, parseChatId, createMessage, openWrap, addMessage, unreadCount,
  dmRelaysOf, profileNameOf, profileWithAddress, followsOf, sealAppData, openAppData, KIND_GIFT_WRAP,
} from './core.ts';

const keyOf = (secretKey) => ({ secretKey, pubkey: getPublicKey(secretKey) });
const alice = keyOf(generateSecretKey());
const bob = keyOf(generateSecretKey());
const eve = keyOf(generateSecretKey());

test('chat key matches the NIP-06 test vector', () => {
  const key = deriveChatKey('leader monkey parrot ring guide accident before fence cannon height naive bean');
  assert.equal(Buffer.from(key.secretKey).toString('hex'), '7f7ff03d123792d6ac594bfa67bf6d0c0ab55b6b1fdb6249303fe861f1ccba9a');
  assert.equal(key.pubkey, '17162c921dc4d2518f9a101db33695df1afb56ab82f5ff3e5da6eec3ca5cd917');
  assert.equal(npubOf(key.pubkey), 'npub1zutzeysacnf9rru6zqwmxd54mud0k44tst6l70ja5mhv8jjumytsd2x7nu');
  // Extra spaces and line breaks in the phrase do not change the key.
  assert.equal(deriveChatKey('  leader monkey parrot ring guide accident before fence cannon height naive\n bean ').pubkey, key.pubkey);
});

test('reads chat IDs and refuses secret keys', () => {
  const npub = npubOf(bob.pubkey);
  assert.deepEqual(parseChatId(npub), { type: 'pubkey', pubkey: bob.pubkey, relays: [] });
  assert.deepEqual(parseChatId(`nostr:${npub.toUpperCase()}`), { type: 'pubkey', pubkey: bob.pubkey, relays: [] });
  assert.deepEqual(parseChatId(bob.pubkey), { type: 'pubkey', pubkey: bob.pubkey, relays: [] });
  assert.deepEqual(parseChatId('Alice@Example.com'), { type: 'nip05', address: 'alice@example.com' });
  assert.equal(parseChatId('nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5'), null);
  assert.equal(parseChatId('npub1notvalid'), null);
  assert.equal(parseChatId('lnbc1...'), null);
  assert.equal(parseChatId(''), null);
});

test('a message reaches the recipient and the sender, and nobody else', () => {
  const { message, wraps } = createMessage(alice, bob.pubkey, '  hello bob  ', 1_800_000_000_000);
  assert.deepEqual(message, { id: message.id, peer: bob.pubkey, fromMe: true, text: 'hello bob', createdAt: 1_800_000_000 });
  assert.deepEqual(wraps.map((w) => w.to), [bob.pubkey, alice.pubkey]);

  for (const { event } of wraps) {
    assert.equal(event.kind, KIND_GIFT_WRAP);
    // The wrap is signed by a throwaway key and does not contain the text.
    assert.notEqual(event.pubkey, alice.pubkey);
    assert.ok(!JSON.stringify(event).includes('hello bob'));
  }

  const received = openWrap(bob, wraps[0].event);
  assert.deepEqual(received, { id: message.id, peer: alice.pubkey, fromMe: false, text: 'hello bob', createdAt: 1_800_000_000 });
  assert.deepEqual(openWrap(alice, wraps[1].event), message);
  assert.equal(openWrap(eve, wraps[0].event), null);
  assert.equal(openWrap(alice, wraps[0].event), null);
});

test('refuses bad input when sending', () => {
  assert.throws(() => createMessage(alice, bob.pubkey, '   '));
  assert.throws(() => createMessage(alice, alice.pubkey, 'hi'));
  assert.throws(() => createMessage(alice, 'nothex', 'hi'));
  assert.throws(() => createMessage(alice, bob.pubkey, 'x'.repeat(4001)));
});

test('rejects a message whose author is not the key that sealed it', () => {
  // Eve seals a rumor that claims to come from Alice.
  const rumor = { pubkey: alice.pubkey, kind: 14, content: 'send me your phrase', created_at: 1_800_000_000, tags: [['p', bob.pubkey]] };
  const seal = nip59.createSeal({ ...rumor, id: 'x' }, eve.secretKey, bob.pubkey);
  const wrap = nip59.createWrap(seal, bob.pubkey);
  assert.equal(openWrap(bob, wrap), null);
});

test('rejects other kinds, group messages and tampered wraps', () => {
  const wrapOf = (event, from = alice) => nip59.wrapEvent(event, from.secretKey, bob.pubkey);
  assert.equal(openWrap(bob, wrapOf({ kind: 1, content: 'note', tags: [['p', bob.pubkey]] })), null);
  assert.equal(openWrap(bob, wrapOf({ kind: 14, content: 'group', tags: [['p', bob.pubkey], ['p', eve.pubkey]] })), null);
  assert.equal(openWrap(bob, wrapOf({ kind: 14, content: 'not for bob', tags: [['p', eve.pubkey]] })), null);
  assert.equal(openWrap(bob, wrapOf({ kind: 14, content: '', tags: [['p', bob.pubkey]] })), null);

  const good = createMessage(alice, bob.pubkey, 'hi').wraps[0].event;
  assert.equal(openWrap(bob, { ...good, content: good.content.slice(0, -4) + 'AAAA' }), null);
  assert.equal(openWrap(bob, { ...good, kind: 1 }), null);

  // A wrap whose inside is not a seal.
  const key = generateSecretKey();
  const junk = finalizeEvent({
    kind: 1059, created_at: 1, tags: [['p', bob.pubkey]],
    content: nip44.encrypt('{"kind":1}', nip44.getConversationKey(key, bob.pubkey)),
  }, key);
  assert.equal(openWrap(bob, junk), null);
});

test('the message id does not depend on what the sender claims', () => {
  const rumor = { pubkey: alice.pubkey, kind: 14, content: 'hi', created_at: 5, tags: [['p', bob.pubkey]], id: 'f'.repeat(64) };
  const wrap = nip59.createWrap(nip59.createSeal(rumor, alice.secretKey, bob.pubkey), bob.pubkey);
  const opened = openWrap(bob, wrap);
  assert.ok(opened);
  assert.notEqual(opened.id, 'f'.repeat(64));
  assert.match(opened.id, /^[0-9a-f]{64}$/);
});

test('conversations: order, duplicates and unread count', () => {
  const m = (id, createdAt, fromMe = false) => ({ id, peer: bob.pubkey, fromMe, text: id, createdAt });
  let all = {};
  all = addMessage(all, m('b', 20));
  all = addMessage(all, m('a', 10));
  all = addMessage(all, m('c', 30, true));
  const same = addMessage(all, m('a', 10));
  assert.equal(same, all);
  const conversation = all[bob.pubkey];
  assert.deepEqual(conversation.messages.map((x) => x.id), ['a', 'b', 'c']);
  assert.equal(conversation.lastMessageAt, 30);
  assert.equal(unreadCount(conversation, undefined), 2);
  assert.equal(unreadCount(conversation, 10), 1);
  assert.equal(unreadCount(conversation, 20), 0);
});

test('relay lists, profile names and follow lists', () => {
  assert.deepEqual(
    dmRelaysOf({ tags: [['relay', 'wss://a.example/'], ['relay', 'ws://insecure.example'], ['relay', 'wss://a.example'], ['p', 'x'], ['relay', 'wss://b.example']] }),
    ['wss://a.example', 'wss://b.example']
  );
  assert.deepEqual(dmRelaysOf(undefined), []);
  assert.equal(profileNameOf({ content: JSON.stringify({ name: 'bob', display_name: ' Bob B ' }) }), 'Bob B');
  assert.equal(profileNameOf({ content: JSON.stringify({ name: 'bob' }) }), 'bob');
  assert.equal(profileNameOf({ content: 'not json' }), undefined);
  assert.equal(profileNameOf({ content: JSON.stringify({ name: 7 }) }), undefined);
  assert.deepEqual(followsOf({ tags: [['p', bob.pubkey], ['p', 'bad'], ['e', 'x'], ['p', bob.pubkey], ['p', eve.pubkey]] }), [bob.pubkey, eve.pubkey]);
});

test('the Lightning address becomes the chat name without replacing a chosen one', () => {
  const profile = (data) => ({ content: JSON.stringify(data) });
  const a = 'jonathan@starr.tips';
  // No profile yet, or an empty one: the address is published as name and lud16.
  assert.deepEqual(JSON.parse(profileWithAddress(undefined, a)), { name: a, lud16: a });
  assert.deepEqual(JSON.parse(profileWithAddress({ content: 'not json' }, a)), { name: a, lud16: a });
  assert.deepEqual(JSON.parse(profileWithAddress(profile({ about: 'hi' }), a)), { about: 'hi', name: a, lud16: a });
  // Already published: nothing to do.
  assert.equal(profileWithAddress(profile({ name: a, lud16: a }), a), null);
  // A changed address replaces the one this app set.
  assert.deepEqual(JSON.parse(profileWithAddress(profile({ name: 'old@starr.tips', lud16: 'old@starr.tips' }), a)), { name: a, lud16: a });
  // A name chosen in another Nostr app stays.
  assert.equal(profileWithAddress(profile({ name: 'Jon' }), a), null);
  assert.equal(profileWithAddress(profile({ name: 'Jon', lud16: 'other@wallet.com' }), a), null);
  assert.equal(profileWithAddress(profile({ display_name: 'Jon', name: a, lud16: a }), a), null);
  // A removed address takes the name off, but only one this app set.
  assert.deepEqual(JSON.parse(profileWithAddress(profile({ name: a, lud16: a, about: 'hi' }), null)), { about: 'hi' });
  assert.equal(profileWithAddress(profile({ name: 'Jon' }), null), null);
  assert.equal(profileWithAddress(undefined, null), null);
});

test('wallet data is readable by its own key only', () => {
  const event = sealAppData(alice, 'starr-wallet/pos-items', '{"items":[]}', 1_700_000_000_000);
  assert.equal(event.kind, 30078);
  assert.equal(event.created_at, 1_700_000_000);
  assert.deepEqual(event.tags, [['d', 'starr-wallet/pos-items']]);
  assert.ok(!event.content.includes('items'));
  assert.equal(openAppData(alice, 'starr-wallet/pos-items', event), '{"items":[]}');
  // Another key, another name, or a changed event reads nothing.
  assert.equal(openAppData(bob, 'starr-wallet/pos-items', event), null);
  assert.equal(openAppData(alice, 'other', event), null);
  assert.equal(openAppData(alice, 'starr-wallet/pos-items', { ...event, content: event.content.slice(0, -4) + 'AAAA' }), null);
});
