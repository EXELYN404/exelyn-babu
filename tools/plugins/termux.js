'use strict';

const fs = require('fs');
const path = require('path');
const api = require('../termux_api');

const name        = 'termux';
const description = 'Akses fitur HP via Termux:API';

async function run(input) {
  const cmd = String(input).toLowerCase().trim();

  // SMS — check FIRST before other patterns
  if (/\b(sms|pesan masuk|pesan yang belum|inbox)\b/.test(cmd) ||
      /\b(baca|lihat|cek|tampil)\b.*\b(sms|pesan|notifikasi sms)\b/.test(cmd)) {
    const limit  = parseInt(cmd.match(/\d+/)?.[0] || '5');
    const unread = /belum dibaca|unread/.test(cmd);
    const sms    = api.getSMS({ limit, type: 'inbox' });
    if (!sms || sms.length === 0) return '📱 No SMS incoming';
    const filtered = unread ? sms.filter(s => s.read === false) : sms;
    if (filtered.length === 0) return '📱 No SMS that not yet read';
    const list = filtered.map((s, i) => {
      return `[${i+1}] from: ${s.address}\nWaktu: ${s.received}\nIsi: ${s.body}`;
    }).join('\n\n');
    return `📱 ${filtered.length} SMS:\n\n${list}`;
  }

  // TTS — read text, not SMS
  if (/^\s*(bacain|ucapkan|speak|tts)\s+.+/i.test(input)) {
    const text = input.replace(/^\s*(bacain|ucapkan|speak|tts)\s+/i, '').trim();
    if (!text) return '❌ No text to read';
    const ok = api.speak(text, { lang: 'id' });
    return ok ? `🔊 Dibacain: "${text}"` : '❌ failed TTS';
  }

  // Notifikasi
  if (/\b(kasih|kirim|tampil|buat)\s*(notif|notifikasi)\b/.test(cmd)) {
    const text = input.replace(/.*?(kasih|kirim|tampil|buat)\s*(notif|notifikasi)\s*/i, '').trim() || 'message from Exelyn agent';
    const ok   = api.notify('Exelyn agent', text, { sound: true });
    return ok ? `✅ notification terkirim: "${text}"` : '❌ failed send notification';
  }

  // Baterai
  if (/\b(cek|lihat|info)\s*(baterai|battery|daya)\b/.test(cmd)) {
    const b = api.getBattery();
    if (!b) return '❌ failed read battery';
    return `🔋 battery: ${b.percentage}% — ${b.status}`;
  }

  // Lokasi
  if (/\b(cek|lihat|kirim|ambil)\s*(lokasi|location|gps)\b/.test(cmd) ||
      /\b(dimana|di mana)\s*(aku|gue|saya|lo)\b/.test(cmd)) {
    const loc = await api.getLocation();
    if (!loc) return '❌ failed read lokasi. Pastiin GPS active.';
    return `📍 Lokasi: ${loc.latitude}, ${loc.longitude}\nAkurasi: ${loc.accuracy}m`;
  }

  // Clipboard
  if (/\b(cek|baca|lihat)\s*(clipboard|papan klip)\b/.test(cmd)) {
    const content = api.getClipboard();
    return content ? `📋 Clipboard: ${content}` : '📋 Clipboard is empty';
  }

  // Foto kamera
  if (/\b(ambil|foto|kamera|potret)\b/.test(cmd)) {
    const depan   = /depan|front|selfie/.test(cmd);
    const camera  = depan ? 1 : 0;
    const outputDir = path.resolve(__dirname, '../../output');
    fs.mkdirSync(outputDir, { recursive: true });
    const outPath = path.join(outputDir, `foto_${Date.now()}.jpg`);
    const ok      = api.takePicture(outPath, camera);
    return ok ? `📸 Foto saved: ${outPath}` : '❌ failed fetch foto';
  }

  // Device info
  if (/\b(cek|lihat|info)\s*(device|hp|wifi)\b/.test(cmd)) {
    const info = api.getDeviceInfo();
    const wifi = info.wifi ? `WiFi: ${info.wifi.ssid}` : 'WiFi: not connected';
    const bat  = info.battery ? `battery: ${info.battery.percentage}%` : '';
    return `📱 ${wifi}\n${bat}`;
  }

  // Getar
  if (/\bgetar\b/.test(cmd)) {
    api.vibrate(500);
    return '📳 Getar!';
  }

  // Toast
  if (/\btoast\b/.test(cmd)) {
    const text = input.replace(/.*?toast\s*/i, '').trim() || 'Halo from Exelyn agent!';
    api.toast(text);
    return `✅ Toast: "${text}"`;
  }

  return null;
}

module.exports = { name, description, run };
