'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const net = require('net');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exelyn-sync-'));
process.env.EXELYN_AUTONOMY_DIR = dir;
process.env.AI_PROVIDER = '__none__';

const store = require('../core/autonomous/store');
const { createPeer } = require('../core/autonomous/sync/peer');
const { createDiscovery, fingerprint } = require('../core/autonomous/sync/discovery');
const routing = require('../core/autonomous/sync/routing');
const { syncToken } = require('../core/autonomous/config');

const PORT_A = 44121;
function waitListening(peer) {
  return peer.whenReady();
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

test.before(async () => { await store.init(); });
test.after(() => store.close());

test('sync: discovery punya fingerprint token dan alamat broadcast', () => {
  assert.equal(fingerprint().length, 16);
  const discovery = createDiscovery({ id: 'x', port: 44110 });
  const addresses = discovery.broadcastAddresses();
  assert.ok(addresses.includes('255.255.255.255'));
  discovery.stop();
});

test('sync: dua perangkat bertukar pesan chat lewat WebSocket', async () => {
  const received = [];
  const portA = await freePort();
  const portB = await freePort();
  const a = createPeer({ id: 'device-a', port: portA, caps: ['cli'], onMessage: (message) => received.push(message) });
  const b = createPeer({ id: 'device-b', port: portB, caps: ['notifications'], onMessage: () => {} });
  try {
    a.start();
    b.start();
    await a.whenReady();
    await b.whenReady();
    b.connect({ id: 'device-a', host: '127.0.0.1', port: portA, platform: 'linux', caps: ['cli'] });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const sent = b.sendTo('device-a', 'chat', { id: 'msg_1', sender: 'USER', content: 'halo dari android' });
    assert.equal(sent, true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const chat = received.find((message) => message.type === 'chat');
    assert.ok(chat);
    assert.equal(chat.payload.content, 'halo dari android');
  } finally {
    await a.close();
    await b.close();
  }
});

test('sync: koneksi dengan token salah ditolak', async () => {
  const port = await freePort();
  const a = createPeer({ id: 'device-a2', port, caps: [] });
  a.start();
  await waitListening(a);
  const socket = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { 'x-exelyn-token': 'salah' } });
  const rejected = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 4000);
    const done = (value) => { clearTimeout(timer); resolve(value); };
    socket.on('error', () => done(true));
    socket.on('close', () => done(true));
    socket.on('open', () => done(false));
  });
  assert.equal(rejected, true);
  try { socket.terminate(); } catch {}
  await a.close();
});

test('sync: routing memilih perangkat dengan kapabilitas CLI', () => {
  const target = routing.chooseTarget('run_command', [
    { id: 'android', platform: 'android', caps: ['notifications'], lastSeen: Date.now() },
    { id: 'pc', platform: 'windows', caps: ['cli', 'files'], lastSeen: Date.now() },
  ]);
  assert.equal(target.id, 'pc');
  const notifyTarget = routing.chooseTarget('notify_user', [
    { id: 'android', platform: 'android', caps: ['notifications'], lastSeen: Date.now() },
    { id: 'pc', platform: 'windows', caps: ['cli', 'files'], lastSeen: Date.now() },
  ]);
  assert.equal(notifyTarget.id, 'android');
});
