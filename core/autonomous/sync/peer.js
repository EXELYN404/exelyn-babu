'use strict';

const WebSocket = require('ws');
const store = require('../store');
const { state, syncToken } = require('../config');

function authorized(request) {
  const header = request.headers['x-exelyn-token'];
  const url = new URL(request.url, 'http://localhost');
  const token = header || url.searchParams.get('token');
  return token === syncToken();
}

function createPeer(options = {}) {
  const port = options.port || state.syncPort;
  const onMessage = typeof options.onMessage === 'function' ? options.onMessage : () => {};
  const onPeer = typeof options.onPeer === 'function' ? options.onPeer : () => {};
  const clients = new Map();
  let server = null;
  let readyResolve;
  const ready = new Promise((resolve) => { readyResolve = resolve; });

  function handle(socket, peer) {
    socket.on('message', (raw) => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch { return; }
      if (!message || !message.type) return;
      if (message.type === 'ping') { socket.send(JSON.stringify({ type: 'pong', at: Date.now() })); return; }
      if (message.type === 'pong') return;
      try { onMessage(message, peer); } catch {}
    });
    socket.on('close', () => { clients.delete(peer.id); });
    socket.on('error', () => {});
  }

  function start() {
    if (server) return server;
    server = new WebSocket.Server({
      port,
      verifyClient: (info, done) => done(authorized(info.req), 401, 'unauthorized'),
    });
    server.on('connection', (socket, request) => {
      const peer = { id: null, host: request.socket.remoteAddress, platform: 'unknown' };
      socket.send(JSON.stringify({ type: 'hello', id: options.id, name: state.deviceName, platform: state.platform, caps: options.caps || [] }));
      socket.once('message', (raw) => {
        try {
          const hello = JSON.parse(raw.toString());
          if (hello.type !== 'hello' || !hello.id) return;
          peer.id = hello.id;
          peer.name = hello.name;
          peer.platform = hello.platform;
          peer.caps = hello.caps || [];
          clients.set(peer.id, socket);
          store.upsertDevice({ ...peer, port: request.socket.remotePort, paired: true });
          onPeer(peer);
          socket.send(JSON.stringify({ type: 'hello', id: options.id, name: state.deviceName, platform: state.platform, caps: options.caps || [] }));
          if (typeof options.onConnect === 'function') options.onConnect(peer);
        } catch {}
      });
      handle(socket, peer);
    });
    server.on('listening', () => readyResolve(server));
    server.on('error', () => {});
    return server;
  }

  function sendTo(deviceId, type, payload) {
    const socket = clients.get(deviceId);
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ type, payload, id: store.newId('net'), at: Date.now() }));
    return true;
  }

  function broadcast(type, payload) {
    let sent = 0;
    for (const [deviceId] of clients) if (sendTo(deviceId, type, payload)) sent += 1;
    return sent;
  }

  function connect(peer) {
    if (clients.has(peer.id)) return clients.get(peer.id);
    const socket = new WebSocket(`ws://${peer.host}:${peer.port}`, { headers: { 'x-exelyn-token': syncToken() }, handshakeTimeout: 5000 });
    socket.on('open', () => {
      socket.send(JSON.stringify({ type: 'hello', id: options.id, name: state.deviceName, platform: state.platform, caps: options.caps || [] }));
      clients.set(peer.id, socket);
      store.upsertDevice({ ...peer, paired: true });
      if (typeof options.onConnect === 'function') options.onConnect(peer);
    });
    socket.on('message', (raw) => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch { return; }
      if (message.type === 'hello') return;
      try { onMessage(message, peer); } catch {}
    });
    socket.on('close', () => clients.delete(peer.id));
    socket.on('error', () => { clients.delete(peer.id); });
    handle(socket, peer);
    return socket;
  }

  async function close() {
    for (const [, socket] of clients) { try { socket.terminate(); } catch {} }
    clients.clear();
    if (server) {
      const current = server;
      server = null;
      for (const socket of current.clients || []) { try { socket.terminate(); } catch {} }
      await new Promise((resolve) => current.close(resolve));
    }
  }

  return { start, connect, sendTo, broadcast, close, clients, whenReady: () => ready, get server() { return server; } };
}

module.exports = { createPeer, authorized };
