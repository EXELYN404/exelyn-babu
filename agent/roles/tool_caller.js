'use strict';

require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env'), quiet: true });

const fs           = require('fs');
const path         = require('path');
const provider     = require('../../provider/router');
const { loadPlugins } = require('../../tools/plugin_loader');
const { buildSystemPrompt } = require('../system_prompt');

const TOOLS = [
  {
    name       : 'baca_sms',
    description: 'Read incoming SMS from the phone. Use when the user asks to view, read, or check SMS or incoming messages.',
    params     : 'count (number, default 5), filter (all/unread)',
  },
  {
    name       : 'kirim_notifikasi',
    description: 'Send a notification to the phone. Use when the user asks for a notification or reminder.',
    params     : 'title, body',
  },
  {
    name       : 'cek_baterai',
    description: 'Check the phone battery status.',
    params     : 'none',
  },
  {
    name       : 'cek_lokasi',
    description: 'Get the current GPS location.',
    params     : 'none',
  },
  {
    name       : 'ambil_foto',
    description: 'Take a photo with the phone camera.',
    params     : 'camera (front/back)',
  },
  {
    name       : 'tts',
    description: 'Read text aloud with text-to-speech.',
    params     : 'text to read aloud',
  },
  {
    name       : 'cek_clipboard',
    description: 'Read the phone clipboard.',
    params     : 'none',
  },
  {
    name       : 'cek_wifi',
    description: 'Check WiFi and device information.',
    params     : 'none',
  },
];

async function decide(input) {
  const plugins = Object.values(loadPlugins()).map((plugin) => ({
    name: plugin.name,
    description: plugin.description,
    params: 'input string',
  }));
  const toolList = [...TOOLS, ...plugins].map(t =>
    `- ${t.name}: ${t.description} (params: ${t.params})`
  ).join('\n');

  const prompt = `You decide whether the user's input needs a tool.

USER INPUT: "${input}"

AVAILABLE TOOLS:
${toolList}

Your job:
1. Decide whether the input needs one of the tools above.
2. If it does, choose the tool and its parameters.
3. If it does not, answer NONE.

Examples:
- 'check location now' -> {"tool": "cek_lokasi", "params": {}}
- 'read hello world aloud' -> {"tool": "tts", "params": {"teks": "hello world"}}
- 'read sms' -> {"tool": "baca_sms", "params": {"jumlah": 5}}
- 'send a test notification' -> {"tool": "kirim_notifikasi", "params": {"judul": "Exelyn Babu", "isi": "test"}}
- 'front camera photo' -> {"tool": "ambil_foto", "params": {"kamera": "depan"}}
- 'weather today' -> {"tool": "NONE"}

Reply with ONLY this JSON format, no markdown:
{"tool": "tool_name", "params": {"key": "value"}}

Or when no tool is needed:
{"tool": "NONE"}`;

  try {
    const raw = await provider.call(prompt, {
      maxTokens: 150,
      temperature: 0.1,
      systemPrompt: buildSystemPrompt({ role: 'tool_caller' }),
    });
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return { tool: 'NONE' };
    return JSON.parse(match[0]);
  } catch {
    return { tool: 'NONE' };
  }
}

async function execute(toolName, params = {}) {
  if (typeof params === 'string') params = { input: params };
  params = params || {};
  const plugins = loadPlugins();
  const plugin = plugins[toolName];
  if (plugin) {
    const input = params.input || params.query || params.text || params.ekspresi || params.format || '';
    const output = await plugin.run(input);
    return output == null ? null : String(output);
  }

  const api = require('../../tools/termux_api');

  switch (toolName) {
    case 'baca_sms': {
      const limit    = parseInt(params.jumlah) || 5;
      const unread   = params.filter === 'belum_dibaca';
      const sms      = api.getSMS({ limit, type: 'inbox' });
      if (!sms || sms.length === 0) return 'No incoming SMS.';
      const filtered = unread ? sms.filter(s => s.read === false) : sms;
      if (filtered.length === 0) return 'No unread SMS.';
      return filtered.map((s, i) =>
        `[${i+1}] from: ${s.address}\nWaktu: ${s.received}\nIsi: ${s.body}`
      ).join('\n\n');
    }

    case 'kirim_notifikasi': {
      const ok = api.notify(params.judul || 'Exelyn Agent', params.isi || '', { sound: true });
      return ok ? 'Notification sent.' : 'failed to send notification.';
    }

    case 'cek_baterai': {
      const b = api.getBattery();
      if (!b) return 'failed to read the battery.';
      return `battery ${b.percentage}%, status: ${b.status}`;
    }

    case 'cek_lokasi': {
      const loc = await api.getLocation();
      if (!loc) return 'failed to read location. Make sure GPS is enabled.';
      return `Lokasi: ${loc.latitude}, ${loc.longitude} (akurasi ${loc.accuracy}m)`;
    }

    case 'ambil_foto': {
      const depan  = params.kamera === 'depan';
      const outputDir = path.resolve(__dirname, '../../output');
      fs.mkdirSync(outputDir, { recursive: true });
      const output = path.join(outputDir, `foto_${Date.now()}.jpg`);
      const ok     = api.takePicture(output, depan ? 1 : 0);
      return ok ? `Photo saved at: ${output}` : 'failed to take the photo.';
    }

    case 'tts': {
      const ok = api.speak(params.teks || '', { lang: 'id' });
      return ok ? `Read aloud: "${params.teks}"` : 'TTS failed.';
    }

    case 'cek_clipboard': {
      const content = api.getClipboard();
      return content ? `Fill clipboard: ${content}` : 'Clipboard is empty.';
    }

    case 'cek_wifi': {
      const info = api.getDeviceInfo();
      const wifi = info.wifi ? `WiFi: ${info.wifi.ssid}` : 'Not connected to WiFi';
      const bat  = info.battery ? `, battery: ${info.battery.percentage}%` : '';
      return wifi + bat;
    }

    default:
      return null;
  }
}

module.exports = { decide, execute, TOOLS };
