'use strict';

const dgram = require('dgram');
const os = require('os');
const crypto = require('crypto');
const { state, syncToken } = require('../config');

function fingerprint() {
  return crypto.createHash('sha256').update(syncToken()).digest('hex').slice(0, 16);
}

function broadcastAddresses() {
  const out = new Set(['255.255.255.255']);
  const interfaces = os.networkInterfaces();
  for (const list of Object.values(interfaces)) {
    for (const item of list || []) {
      if (item.internal || item.family !== 'IPv4' || !item.netmask) continue;
      const ip = item.address.split('.').map(Number);
      const mask = item.netmask.split('.').map(Number);
      out.add(ip.map((part, index) => (part & mask[index]) | (~mask[index] & 255)).join('.'));
    }
  }
  return [...out];
}

function createDiscovery(options = {}) {
  const port = options.port || state.discoveryPort;
  const onPeer = typeof options.onPeer === 'function' ? options.onPeer : () => {};
  let socket = null;
  let timer = null;

  function announce() {
    if (!socket) return;
    const payload = Buffer.from(JSON.stringify({
      v: 1,
      id: options.id,
      name: state.deviceName,
      platform: state.platform,
      port: options.peerPort || state.syncPort,
      caps: options.caps || [],
      fp: fingerprint(),
    }));
    for (const address of broadcastAddresses()) {
      try { socket.send(payload, 0, payload.length, port, address); } catch {}
    }
  }

  function start() {
    if (socket) return socket;
    socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    socket.on('error', () => { try { socket.close(); } catch {} socket = null; });
    socket.on('message', (data, rinfo) => {
      try {
        const peer = JSON.parse(data.toString());
        if (!peer || peer.v !== 1 || !peer.id || peer.id === options.id) return;
        if (peer.fp !== fingerprint()) return;
        onPeer({ ...peer, host: rinfo.address });
      } catch {}
    });
    socket.bind(port, () => {
      try { socket.setBroadcast(true); } catch {}
      announce();
      timer = setInterval(announce, Math.max(2000, options.intervalMs || 6000));
      if (timer.unref) timer.unref();
    });
    return socket;
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    if (socket) { try { socket.close(); } catch {} socket = null; }
  }

  return { start, stop, announce: announce, fingerprint, broadcastAddresses };
}

module.exports = { createDiscovery, fingerprint, broadcastAddresses };
