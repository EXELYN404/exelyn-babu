'use strict';

require('dotenv').config();

const WA_MODE    = process.env.WA_MODE || 'wwebjs';

const c = {
  reset : '\x1b[0m',
  green : '\x1b[32m',
  yellow: '\x1b[33m',
  red   : '\x1b[31m',
  cyan  : '\x1b[36m',
  dim   : '\x1b[2m',
};

function log(msg)  { console.log(`[WhatsApp] ${msg}`); }

// ─── Mode: whatsapp-web.js ────────────────────────────────────────
async function startWWebJS() {
  let Client, LocalAuth, qrcode;

  try {
    const wwebjs = require('whatsapp-web.js');
    Client    = wwebjs.Client;
    LocalAuth = wwebjs.LocalAuth;
    qrcode    = require('qrcode-terminal');
  } catch {
    console.error(`${c.red}❌ WhatsApp-web.js not yet terinstall.${c.reset}`);
    console.error(`${c.dim}Run: npm install WhatsApp-web.js qrcode-terminal${c.reset}`);
    process.exit(1);
  }

  const orchestrator = require('../orchestrator');

  const client = new Client({
    authStrategy: new LocalAuth({ dataPath: './memory/wa_session' }),
    puppeteer   : {
      headless: true,
      args    : [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--no-first-run',
        '--no-zygote',
        '--single-process',
        '--disable-gpu',
      ],
    },
  });

  // QR Code
  client.on('qr', (qr) => {
    console.log(`\n${c.cyan}scan QR Code this in WhatsApp lo:${c.reset}\n`);
    qrcode.generate(qr, { small: true });
    console.log(`\n${c.dim}WhatsApp → Linked Devices → link a device${c.reset}\n`);
  });

  // Ready
  client.on('ready', () => {
    console.log(`${c.green}✅ WhatsApp gateway active!${c.reset}`);
    console.log(`${c.dim}   Mode: WhatsApp-web.js${c.reset}`);
  });

  // Auth success
  client.on('authenticated', () => {
    log('Authenticated ✓');
  });

  // Auth failure
  client.on('auth_failure', (msg) => {
    console.error(`${c.red}❌ Auth failed: ${msg}${c.reset}`);
  });

  // Disconnected
  client.on('disconnected', (reason) => {
    console.warn(`${c.yellow}⚠️  Disconnected: ${reason}${c.reset}`);
    setTimeout(() => client.initialize(), 5000);
  });

  // Handle incoming messages
  client.on('message', async (msg) => {
    // Skip grup, status, media
    if (msg.isGroupMsg)                 return;
    if (msg.type !== 'chat')            return;
    if (msg.from === 'status@broadcast') return;

    const input = msg.body.trim();
    if (!input) return;

    log(`[${msg.from}] ${input.slice(0, 60)}`);

    try {
      // Typing indicator
      const chat = await msg.getChat();
      await chat.sendStateTyping();

      const result = await orchestrator.run(input);

      await chat.clearState();

      if (!result.success) {
        await msg.reply(result.clarification || result.error || 'Ada error, try more ya 😅');
        return;
      }

      const output     = result.output || '';
      const savedFiles = result.savedFiles || [];

      if (savedFiles.length > 0) {
        await msg.reply(`✅ Done! File saved:\n${savedFiles.map(f => `• ${f}`).join('\n')}`);
      } else if (output.trim()) {
        // Split when too long (WA max ~65000 chars, but under 4000 is safer)
        if (output.length > 4000) {
          const chunks = [];
          let text = output;
          while (text.length > 0) { chunks.push(text.slice(0, 4000)); text = text.slice(4000); }
          for (const chunk of chunks) await msg.reply(chunk);
        } else {
          await msg.reply(output);
        }
      } else {
        await msg.reply('✅ completed!');
      }

    } catch (err) {
      log(`error: ${err.message}`);
      await msg.reply(`😅 Ada error: ${err.message.slice(0, 100)}`);
    }
  });

  client.initialize();
}

// ─── Mode: Twilio ─────────────────────────────────────────────────
async function startTwilio() {
  let express, twilio;

  try {
    express = require('express');
    twilio  = require('twilio');
  } catch {
    console.error(`${c.red}❌ express/twilio not yet terinstall.${c.reset}`);
    console.error(`${c.dim}Run: npm install express twilio${c.reset}`);
    process.exit(1);
  }

  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken  = process.env.TWILIO_AUTH_TOKEN;
  const waNumber   = process.env.TWILIO_WHATSAPP_NUMBER;
  const port       = process.env.WA_PORT || 3001;

  if (!accountSid || !authToken || !waNumber) {
    console.error(`${c.red}❌ TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_NUMBER not yet in-set${c.reset}`);
    process.exit(1);
  }

  const orchestrator = require('../orchestrator');
  const client       = twilio(accountSid, authToken);
  const app          = express();

  app.use(express.urlencoded({ extended: false }));
  app.use(express.json());

  app.post('/webhook', async (req, res) => {
    const input = (req.body.Body || '').trim();
    const from  = req.body.From || '';

    if (!input) return res.sendStatus(200);

    log(`[${from}] ${input.slice(0, 60)}`);

    try {
      const result = await orchestrator.run(input);
      const output = result.success
        ? (result.output || '✅ completed!')
        : (result.error  || 'Ada error 😅');

      await client.messages.create({
        from: `WhatsApp:${waNumber}`,
        to  : from,
        body: output.slice(0, 1500),
      });

    } catch (err) {
      log(`error: ${err.message}`);
    }

    res.sendStatus(200);
  });

  app.get('/health', (_, res) => res.json({ status: 'ok', gateway: 'whatsapp-twilio' }));

  app.listen(port, () => {
    console.log(`${c.green}✅ WhatsApp Twilio gateway active!${c.reset}`);
    console.log(`${c.cyan}   Webhook: http://your-server:${port}/webhook${c.reset}`);
    console.log(`${c.dim}   Set webhook in Twilio console → WhatsApp Sandbox${c.reset}`);
  });
}

// ─── Start berdasarkan mode ───────────────────────────────────────
if (WA_MODE === 'twilio') {
  startTwilio();
} else {
  startWWebJS();
}
