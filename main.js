#!/usr/bin/env node
'use strict';

require('./utils/runtime_paths').install();

const { debugEnabled } = require('./utils/debug');

process.env.DOTENV_CONFIG_QUIET = 'true';
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
require('dotenv').config();
try { require('./provider/vault').hydrate(); } catch {}

const readline = require('readline');
const { redactSecrets } = require('./utils/redact');
const { stripSystemPromptLeak } = require('./utils/prompt_leak');
const os = require('os');

const c = {
  reset: '\u001b[0m',
  bold: '\u001b[1m',
  dim: '\u001b[2m',
  cyan: '\u001b[38;5;80m',
  green: '\u001b[38;5;41m',
  yellow: '\u001b[38;5;208m',
  red: '\u001b[38;5;196m',
  magenta: '\u001b[38;5;221m',
};

const AGENT_NAME = process.env.AGENT_NAME || 'Exelyn Babu';
let USER_NAME = os.userInfo().username || 'user';
try {
  const mind = require('./core/babu_mind');
  const profile = mind.getUserProfile ? mind.getUserProfile() : {};
  if (profile.name) USER_NAME = profile.name;
} catch {}

function getGreeting() {
  let online = false;
  try {
    online = require('./provider/router').hasAnyProvider();
  } catch {}
  if (!online) {
    return 'Belum ada provider key. Ketik setup untuk wizard, lalu jalankan exelyn-babu lagi.';
  }
  return 'Exelyn Babu siap. Ketik task, atau /help untuk perintah.';
}

function printBanner() {
  const provider = process.env.AI_PROVIDER || 'nvidia';
  let banner;
  try {
    banner = require('./tui/banner').renderBanner(process.stdout.columns || 80, {
      version: require('./tui/features').readVersion(),
      provider,
    });
  } catch {
    banner = [`${c.cyan}${c.bold}EXELYN BABU${c.reset}`];
  }
  let online = false;
  try {
    online = require('./provider/router').hasAnyProvider();
  } catch {}
  console.log('');
  for (const line of banner) console.log(line);
  console.log(`
${c.bold}  Status   :${c.reset} ${online ? `${c.green}ONLINE${c.reset}` : `${c.yellow}OFFLINE${c.reset}`}
${c.bold}  Mode     :${c.reset} Plain CLI (TUI tersedia di terminal interaktif)
${c.bold}  Provider :${c.reset} ${provider}
${c.bold}  Setup    :${c.reset} ${online ? `${c.green}READY${c.reset}` : `${c.yellow}exelyn-babu --plain${c.reset} lalu ketik ${c.cyan}setup${c.reset}`}
${c.bold}  Memory   :${c.reset} ${c.green}ACTIVE${c.reset}
${c.dim}----------------------------------------
  Tips:
  • Ketik apa saja untuk mulai
  • Ketik "help" untuk lihat commands
  • Ketik "exit" untuk keluar
----------------------------------------${c.reset}
`);
}

function agentSay(msg) {
  console.log(`\n${c.magenta}${c.bold}${AGENT_NAME}>${c.reset} ${msg}\n`);
}

function cleanOutput(text) {
  if (!text) return text;
  if (
    /^(STATUS:|ISSUES:|SUMMARY:|Review Kode|STATUS: PASS|STATUS: FAIL)/m.test(
      text
    )
  ) {
    const expMatch = text.match(/EXPLANATION[:\s]+([\s\S]+)/i);
    if (expMatch) return expMatch[1].trim();
    return null;
  }

  return text
    .replace(/^#{1,4}\s+.+$/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function printOutput(text) {
  const clean = stripSystemPromptLeak(cleanOutput(text));
  if (!clean) return;

  const CHUNK = 800;
  if (clean.length <= CHUNK) {
    agentSay(clean);
    return;
  }

  let start = 0;
  let first = true;
  while (start < clean.length) {
    let end = start + CHUNK;
    if (end < clean.length) {
      const b = Math.max(
        clean.lastIndexOf(' ', end),
        clean.lastIndexOf('\n', end)
      );
      if (b > start) end = b + 1;
    }
    const chunk = clean.slice(start, end);
    if (first) {
      agentSay(chunk);
      first = false;
    } else console.log(`${' '.repeat(AGENT_NAME.length + 2)}${chunk}\n`);
    start = end;
  }
}

const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
let loaderInterval = null;
let loaderIdx = 0;

function startLoader() {
  process.stdout.write('\n');
  loaderInterval = setInterval(() => {
    process.stdout.write(
      `\r${c.dim}${frames[loaderIdx++ % frames.length]} ${AGENT_NAME} lagi mikir...${c.reset}`
    );
  }, 100);
}

function stopLoader() {
  if (!loaderInterval) return;
  clearInterval(loaderInterval);
  loaderInterval = null;
  process.stdout.write('\r' + ' '.repeat(48) + '\r');
}

async function handleCommand(input) {
  const cmd = input.toLowerCase().trim();
  if (cmd === '/mode coding' || cmd === '/mode trading') {
    const mode = cmd.endsWith('trading') ? 'trading' : 'coding';
    if (mode === 'trading') {
      process.env.ENABLE_TRADING_AGENT = 'true';
      require('./extensions/trading_agent').mode.enable();
      agentSay('Mode TRADING aktif. Tools MT5 dan SKILL.md dimuat.');
    } else {
      process.env.ENABLE_TRADING_AGENT = 'false';
      try { require('./extensions/trading_agent').unload(); } catch {}
      agentSay('Mode CODING aktif. Tool dan prompt trading dilepas.');
    }
    return true;
  }
  if (cmd === '/trading' || cmd.startsWith('/trading ')) {
    const result = await require('./extensions/trading_agent').command.handle(input.replace(/^\/trading\s*/i, '').trim(), {});
    agentSay(result.message);
    return true;
  }
  if (cmd === 'help') {
    console.log(`\n${c.bold}Commands:${c.reset}
  help      — tampilkan pesan ini
  setup     — buka wizard provider/API key
  status    — status task & memory
  clear     — bersihkan layar
  exit/quit — keluar
  update    — cek & pasang update
  pelajari <file> — masukkan dokumen ke RAG
  task      — lihat task queue
  daemon start|stop|status — kontrol daemon
  stats     — statistik agent

${c.dim}Tip: jalankan tanpa --plain di terminal interaktif untuk membuka TUI penuh.${c.reset}
`);
    return true;
  }
  if (cmd === 'setup' || cmd === '/setup') {
    const { spawnSync } = require('child_process');
    const result = spawnSync(process.execPath, [require('path').join(__dirname, 'setup.js')], {
      stdio: 'inherit',
      cwd: __dirname,
    });
    console.log(`${c.green}Setup selesai. Jalankan exelyn-babu lagi.${c.reset}`);
    process.exit(result.status == null ? 0 : result.status);
  }

  if (cmd === 'clear') {
    console.clear();
    printBanner();
    agentSay(getGreeting());
    return true;
  }

  if (cmd.startsWith('pelajari ') || cmd.startsWith('learn ')) {
    const filePath = input.replace(/^(pelajari|learn)\s+/i, '').trim();
    const rag = require('./tools/rag');
    rag
      .ingestDocument(filePath)
      .then((result) => {
        if (result.ok) {
          agentSay(
            `oke, gue udah baca "${result.source}" — ${result.chunks} bagian tersimpan. Sekarang lo bisa tanya soal isi file itu!`
          );
        } else {
          agentSay(`gagal baca file: ${result.error}`);
        }
      })
      .catch((e) => agentSay(`error: ${e.message}`));
    return true;
  }
  if (cmd === 'task' || cmd === 'tasks') {
    const queue = require('./utils/task_queue');
    const tasks = queue.load();
    if (tasks.length === 0) {
      agentSay('Tidak ada task di queue.');
    } else {
      const list = tasks
        .map(
          (t) =>
            `[${t.status.toUpperCase()}] ${t.input.slice(0, 50)} — ${t.progress}%`
        )
        .join('\n');
      agentSay('Task Queue:\n' + list);
    }
    return true;
  }

  if (cmd === 'daemon start') {
    const { exec } = require('child_process');
    exec(
      `nohup node ${require('path').resolve(__dirname, 'daemon.js')} > daemon.log 2>&1 &`,
      (err) => {
        if (err) agentSay('Gagal start daemon: ' + err.message);
        else
          agentSay(
            'Daemon started! Exelyn Babu sekarang jalan di background.\nCek progress dengan ketik "task"'
          );
      }
    );
    return true;
  }

  if (cmd === 'daemon stop') {
    const fs = require('fs');
    const path = require('path');
    const pidFile = path.resolve(__dirname, 'daemon.pid');
    if (fs.existsSync(pidFile)) {
      const pid = fs.readFileSync(pidFile, 'utf8').trim();
      try {
        process.kill(parseInt(pid), 'SIGTERM');
        fs.unlinkSync(pidFile);
        agentSay('Daemon stopped.');
      } catch {
        agentSay('Daemon tidak berjalan.');
      }
    } else {
      agentSay('Daemon tidak berjalan.');
    }
    return true;
  }

  if (cmd === 'daemon status') {
    const fs = require('fs');
    const path = require('path');
    const pidFile = path.resolve(__dirname, 'daemon.pid');
    if (fs.existsSync(pidFile)) {
      const pid = fs.readFileSync(pidFile, 'utf8').trim();
      try {
        process.kill(parseInt(pid), 0);
        agentSay(`Daemon aktif (PID: ${pid})`);
      } catch {
        agentSay('Daemon tidak berjalan.');
      }
    } else {
      agentSay('Daemon tidak berjalan.');
    }
    return true;
  }

  if (cmd === 'stats') {
    const logger = require('./utils/logger');
    const s = logger.getStats();
    agentSay(
      `Stats:\n  Uptime     : ${s.uptime}\n  Requests   : ${s.requests}\n  Chat       : ${s.chatCount || 0}\n  Build      : ${s.buildCount || 0}\n  Research   : ${s.reactCount || 0}\n  Errors     : ${s.errors}\n  Log file   : ${logger.LOG_FILE}`
    );
    return true;
  }

  if (cmd === 'status') {
    try {
      const state = require('./utils/state').getCurrent();
      const mem = require('./utils/memory_engine').loadMemory();
      console.log(`\n${c.bold}── Status ───────────────${c.reset}
Task   : ${state?.status || 'none'} | ${state?.type || 'none'}
Memory : short:${mem.short.length} long:${mem.long.length} skills:${mem.skills.length}
Tone   : ${mem.profile?.tone || 'santai'}\n`);
    } catch {
      agentSay('status belum tersedia.');
    }
    return true;
  }
  return false;
}

async function checkUpdateOnStartup() {
  try {
    const updater = require('./core/babu_update');
    const result = updater.checkForUpdates();
    if (result.updateAvailable) {
      console.log(`${c.yellow}╔══════════════════════════════════════════════╗${c.reset}`);
      console.log(`${c.yellow}║  UPDATE TERSEDIA                             ║${c.reset}`);
      console.log(`${c.yellow}║  Local : ${result.local.padEnd(36)}║${c.reset}`);
      console.log(`${c.yellow}║  Remote: ${result.remote.padEnd(36)}║${c.reset}`);
      console.log(`${c.yellow}╚══════════════════════════════════════════════╝${c.reset}`);
      console.log(`${c.dim}  Ketik "update" untuk update otomatis${c.reset}\n`);
    }
  } catch {}
}

async function plainMain() {
  printBanner();
  await checkUpdateOnStartup();

  const provider = process.env.AI_PROVIDER || 'nvidia';
  const keyMap = {
    gemini: 'GEMINI_API_KEY',
    nvidia: 'NVIDIA_API_KEY',
    groq: 'GROQ_API_KEY',
    openrouter: 'OPENROUTER_API_KEY',
    openai: 'OPENAI_API_KEY',
  };
  const requiredKey = keyMap[provider];
  if (requiredKey && !process.env[requiredKey]) {
    console.warn(`${c.yellow}${requiredKey} belum di-set di .env${c.reset}\n`);
  }

  if (process.env.TELEGRAM_GATEWAY === 'true' && process.env.TELEGRAM_BOT_TOKEN) {
    try {
      require('./gateway/telegram');
    } catch (err) {
      console.warn('[gateway] Telegram gagal start: ' + redactSecrets(err.message));
    }
  }
  if (process.env.WA_GATEWAY === 'true') {
    try {
      require('./gateway/whatsapp');
    } catch (err) {
      console.warn('[gateway] WhatsApp gagal start: ' + redactSecrets(err.message));
    }
  }

  try {
    const auto = require('./agent/autonomy').start();
    if (auto.ok && auto.features?.length) {
      console.log(`${c.green}[autonomy] aktif: ${auto.features.join(', ')}${c.reset}`);
    }
  } catch (err) {
    console.warn('[autonomy] gagal start: ' + redactSecrets(err.message));
  }

  let orchestrator;
  try {
    orchestrator = require('./orchestrator');
  } catch (err) {
    console.error(`${c.red}[FATAL] ${redactSecrets(err.message)}${c.reset}`);
    process.exit(1);
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  agentSay(getGreeting());

  function prompt() {
    rl.question(`${c.cyan}${USER_NAME}>${c.reset} `, async (raw) => {
      const input = raw.trim();
      if (!input) {
        prompt();
        return;
      }

      if (['exit', 'quit', 'bye'].includes(input.toLowerCase())) {
        agentSay('oke, sampai jumpa!');
        rl.close();
        process.exit(0);
      }

      if (await handleCommand(input)) {
        prompt();
        return;
      }

      const showMatch = input.match(
        /^(?:tampilkan|tampil|buka|lihat|baca|show)\s+([\w./-]+\.\w{1,5})(?:\s+dan\s+([\w./-]+\.\w{1,5}))?/i
      );
      if (showMatch) {
        const fileTool = require('./tools/file');
        const path = require('path');
        const files = [showMatch[1], showMatch[2]].filter(Boolean);
        for (const fname of files) {
          const projectDir = '/data/data/com.termux/files/home/project';
          let abs = path.resolve(projectDir, fname);
          if (!require('fs').existsSync(abs)) {
            const allFiles = require('fs').readdirSync(projectDir);
            const found = allFiles.find(
              (f) => f.toLowerCase() === fname.toLowerCase()
            );
            if (found) abs = path.resolve(projectDir, found);
          }
          const isi = await fileTool.read(abs);
          if (isi) agentSay('=== ' + fname + ' ===\n' + isi);
          else agentSay('File tidak ditemukan: ' + fname);
        }
        prompt();
        return;
      }

      let result;
      try {
        if (input.trim().toLowerCase() === 'update') {
          console.log(`${c.yellow}[UPDATE] Mengecek update...${c.reset}`);
          const updater = require('./core/babu_update');
          const check = updater.checkForUpdates();
          if (!check.updateAvailable) {
            console.log(`${c.green}Exelyn Babu sudah versi terbaru!${c.reset}\n`);
          } else {
            console.log(`${c.yellow}[UPDATE] Update ditemukan, mengunduh...${c.reset}`);
            const updateResult = updater.applyUpdate();
            if (updateResult.success) {
              console.log(`${c.green}Update berhasil ke ${updateResult.version}!${c.reset}`);
              console.log(`${c.dim}Restart Exelyn Babu untuk pakai versi terbaru.${c.reset}\n`);
            } else {
              console.log(`${c.red}Update gagal: ${updateResult.error}${c.reset}\n`);
            }
          }
          prompt();
          return;
        }

        startLoader();
        const tradingOn = /^(1|true|yes|on)$/i.test(String(process.env.ENABLE_TRADING_AGENT || ''));
        let tradingCtx = { tradingMode: false };
        if (tradingOn) {
          const trading = require('./extensions/trading_agent').mode;
          tradingCtx = { tradingMode: true, profile: 'trading', toolsets: trading.toolsetsFor({ tradingMode: true }) };
        }
        result = await orchestrator.run(input, tradingCtx);
      } catch (err) {
        stopLoader();
        agentSay(`Agent error: ${redactSecrets(err.message)}`);
        console.error('[main] EXCEPTION:', redactSecrets(err.stack));
        prompt();
        return;
      }
      stopLoader();

      if (debugEnabled())
        console.log(
          '[main] result:',
          JSON.stringify({
            success: result.success,
            ok: result.ok,
            hasOutput: !!result.output,
          })
        );
      if (!result.success) {
        agentSay(`Agent error: ${redactSecrets(result.error || 'Task gagal dijalankan.')}`);
        if (result.clarification) agentSay(result.clarification);
        if (debugEnabled()) console.log(`${c.dim}(${result.error})${c.reset}`);
      } else {
        if (debugEnabled() && result.steps?.length) {
          console.log(
            `${c.dim}  [${result.steps.map((s) => `${s.role}:${s.ok ? '✓' : '✗'}`).join('→')}]${c.reset}`
          );
        }
        if (debugEnabled()) console.log('[main] output:', result.output?.slice(0, 100));
        if (result._streamed) {
          prompt();
          return;
        }
        const cleaned = String(result.output || '').trim();
        if (!cleaned) {
          agentSay('Agent tidak menghasilkan jawaban.');
        } else {
          printOutput(cleaned);
        }
        if (Array.isArray(result.savedFiles) && result.savedFiles.length) {
          agentSay(`File tersimpan:\n${result.savedFiles.map((file) => `  ${file}`).join('\n')}`);
        }
      }

      prompt();
    });
  }

  prompt();
}

function printHelp() {
  console.log(`
EXELYN BABU — terminal intelligence

Usage:
  node main.js              Buka TUI (default di terminal interaktif)
  node main.js run "task"    Mode headless (CI/automation), NDJSON dengan --json
  node main.js serve         Jalankan server remote (HTTP + NDJSON stream)
  node main.js share <id>    Cetak URL share trace sesi
  node main.js trace [list|show <id>]  Lihat trace agent
  node main.js eval <id>    Ringkas kualitas trace
  node main.js eval --from-trace <id>   Buat regression case dari trace
  node main.js eval --run <id>          Jalankan regression case
  node main.js attach <id> [--url URL]  Attach ke session daemon
  node main.js approval <id> approve|reject  Selesaikan approval remote
  node main.js replay <id>  Replay event trace
  node main.js capabilities [stats|search <q>|profile <name>]
  node main.js toolsearch <q>  Cari tool dari katalog kapabilitas
  node main.js --agent trading  Jalankan Trading Agent MT5 untuk sesi ini
  node main.js --enable-trading  Alias --agent trading
  node main.js --mode coding   Kembali ke Agentic Coding murni
  node main.js --plain      Mode CLI sederhana (legacy)
  node main.js --setup      Buka setup di TUI (default)
  node main.js --setup-trading  Setup Trading AI/Local interaktif
  node main.js --project <id>  Pakai project multi-folder tertentu
  node main.js --resume      Lanjutkan sesi TUI terakhir (default: sesi baru)
  node main.js --check      Cek semua modul bisa dimuat
  node main.js --version    Tampilkan versi
  node main.js --help       Tampilkan bantuan ini

TUI:
  Ctrl+K palette · Ctrl+L clear · Ctrl+T chat/crew · Ctrl+C exit
  /help untuk semua perintah, /crew untuk tim multi-agent.
`);
}

function printVersion() {
  try {
    console.log(require('./tui/features').readVersion());
  } catch {
    console.log('dev');
  }
}

function runCheck() {
  require('./orchestrator');
  require('./tui');
  require('./agent/system_prompt');
  require('./agent/autonomy');
  require('./provider/router');
  require('./agent/repo_map');
  require('./agent/run_headless');
  require('./agent/trace');
  require('./server/remote');
  require('./agent/eval');
  require('./agent/capabilities');
  require('./agent/tool_router');
  console.log('ok');
  process.exit(0);
}

async function attachSession(args = []) {
  const urlFlag = args.indexOf('--url');
  const id = args.find((arg, index) => !arg.startsWith('-') && !(urlFlag >= 0 && index === urlFlag + 1));
  const base = (urlFlag >= 0 ? args[urlFlag + 1] : process.env.EXELYN_DAEMON_URL || 'http://127.0.0.1:4096').replace(/\/$/, '');
  const follow = args.includes('--follow') || args.includes('-f');
  if (!id) {
    console.error('Usage: exelyn attach <session-id> [--url URL] [--follow]');
    process.exit(2);
  }
  const headers = process.env.EXELYN_SERVER_TOKEN ? { Authorization: `Bearer ${process.env.EXELYN_SERVER_TOKEN}` } : {};
  let last = 0;
  let status;
  for (;;) {
    const response = await fetch(`${base}/api/daemon/sessions/${encodeURIComponent(id)}`, { headers });
    const state = await response.json();
    if (!response.ok) {
      console.error(state.error || 'Session tidak ditemukan.');
      process.exit(1);
    }
    status = state.status;
    for (const event of (state.events || []).filter((item) => Number(item.ts || 0) > last)) {
      last = Number(event.ts || last);
      console.log(`${new Date(event.ts).toISOString()} ${event.type} ${event.tool || ''} ${String(event.text || event.output || event.message || '').replace(/\s+/g, ' ').slice(0, 300)}`);
    }
    if (state.output) console.log(`\n${state.output}`);
    if (!follow || ['done', 'cancelled', 'error'].includes(status)) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return status;
}

async function bootstrap() {
  const args = process.argv.slice(2);
  const agentArg = (() => {
    const index = args.findIndex((arg) => arg === '--agent' || arg === '--mode');
    return index >= 0 ? String(args[index + 1] || '').toLowerCase() : '';
  })();
  const tradingFlag = args.includes('--trading') || args.includes('--enable-trading') || agentArg === 'trading';
  if (tradingFlag) {
    process.env.ENABLE_TRADING_AGENT = 'true';
    require('./extensions/trading_agent').mode.enable();
  } else if (agentArg === 'coding') {
    process.env.ENABLE_TRADING_AGENT = 'false';
  }
  if (args[0] === 'run') {
    const code = await require('./agent/run_headless').run(args.slice(1));
    process.exit(code);
  }
  if (args[0] === 'serve') {
    if (args.includes('--help') || args.includes('-h')) {
      console.log('Usage: exelyn serve [--port 4096] [--host 127.0.0.1]');
      return;
    }
    const portFlag = args.findIndex((arg) => arg === '--port' || arg.startsWith('--port='));
    const hostFlag = args.findIndex((arg) => arg === '--host' || arg.startsWith('--host='));
    const parsedPort = portFlag >= 0 ? Number(args[portFlag].includes('=') ? args[portFlag].split('=')[1] : args[portFlag + 1]) : 4096;
    const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 4096;
    const host = hostFlag >= 0 ? (args[hostFlag].includes('=') ? args[hostFlag].split('=')[1] : args[hostFlag + 1]) || '127.0.0.1' : '127.0.0.1';
    await require('./server/remote').start({ port, host });
    return;
  }
  if (args[0] === 'trace') {
    const trace = require('./agent/trace');
    if (args[1] === 'list' || !args[1]) {
      const rows = trace.list(50);
      console.log(rows.length ? rows.map((row) => `${row.id} · ${(row.size / 1024).toFixed(1)}KB · ${new Date(row.updatedAt).toISOString()}`).join('\n') : 'Belum ada trace.');
      return;
    }
    if (args[1] === 'show' && args[2]) {
      const events = trace.read(args[2], 5000);
      for (const event of events) console.log(`${new Date(event.ts).toISOString()} ${event.type} ${event.tool || ''} ${String(event.text || event.output || event.message || '').replace(/\s+/g, ' ').slice(0, 300)}`);
      return;
    }
    console.error('Usage: exelyn trace [list|show <id>]');
    process.exit(2);
  }
  if (args[0] === 'eval') {
    const suite = require('./agent/eval_suite');
    if (args[1] === '--from-trace' && args[2]) {
      const result = suite.fromTrace(args[2]);
      if (!result.ok) { console.error(result.error); process.exit(1); }
      console.log(`eval created: ${result.case.id}`);
      return;
    }
    if (args[1] === '--run' && args[2]) {
      const result = await suite.run(args[2]);
      console.log(suite.format(result));
      process.exit(result.ok && result.pass ? 0 : 1);
    }
    if (!args[1]) { console.error('Usage: exelyn eval <trace-id> | --from-trace <id> | --run <id>'); process.exit(2); }
    const result = require('./agent/eval').summarize(args[1]);
    console.log(require('./agent/eval').format(result));
    process.exit(result.ok ? 0 : 1);
  }
  if (args[0] === 'attach') {
    process.exit((await attachSession(args.slice(1))) === 'error' ? 1 : 0);
  }
  if (args[0] === 'approval') {
    const id = args[1];
    const decision = args[2] || 'approve';
    if (!id) { console.error('Usage: exelyn approval <id> approve|reject'); process.exit(2); }
    const result = require('./agent/remote_approval').resolve(id, decision, { by: 'cli' });
    if (!result.ok) { console.error(result.error); process.exit(1); }
    console.log(`approval ${id}: ${result.approval.status}`);
    return;
  }
  if (args[0] === 'replay') {
    if (!args[1]) { console.error('Usage: exelyn replay <trace-id>'); process.exit(2); }
    process.exit(require('./agent/eval').replay(args[1]));
  }
  if (args[0] === 'capabilities') {
    const caps = require('./agent/capabilities');
    if (args[1] === 'search' && args.slice(2).join(' ').trim()) {
      const entries = caps.search(args.slice(2).join(' '), { limit: 40 });
      for (const entry of entries) console.log(`${entry.kind.padEnd(5)} ${entry.name} [${entry.toolset}] ${entry.description}`);
      return;
    }
    if (args[1] === 'profile' && args[2]) {
      const result = caps.setProfile(args[2]);
      if (!result.ok) { console.error(result.error); process.exit(2); }
      console.log(`profile: ${result.profile}`);
      return;
    }
    const stats = caps.stats();
    console.log(`capabilities: ${stats.total}/${stats.target}`);
    for (const [kind, count] of Object.entries(stats.byKind)) console.log(`${kind}: ${count}`);
    console.log(`profile: ${caps.activeProfile()}`);
    console.log(`profiles: ${caps.profiles().map((item) => item.id).join(', ')}`);
    return;
  }
  if (args[0] === 'toolsearch') {
    const query = args.slice(1).join(' ').trim();
    if (!query) { console.error('Usage: exelyn toolsearch <query>'); process.exit(2); }
    const entries = require('./agent/capabilities').search(query, { limit: 30, kinds: ['tool', 'mcp'], includeSkills: false });
    for (const entry of entries) console.log(`${entry.name} [${entry.toolset}/${entry.risk}] ${entry.description}`);
    return;
  }
  if (args[0] === 'share') {
    const id = args[1];
    if (!id) { console.error('Usage: exelyn share <trace-id>'); process.exit(2); }
    const base = process.env.EXELYN_PUBLIC_URL || `http://127.0.0.1:${process.env.EXELYN_SERVER_PORT || 4096}`;
    console.log(`${base.replace(/\/$/, '')}/share/${id}`);
    return;
  }
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    process.exit(0);
  }
  if (args.includes('--version') || args.includes('-v')) {
    printVersion();
    process.exit(0);
  }
  if (args.includes('--check')) {
    runCheck();
    return;
  }
  if (args.includes('--setup-trading') || args.includes('--trading-setup')) {
    const { spawnSync } = require('child_process');
    const python = process.env.MT5_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    const forwarded = [];
    const valueFlags = new Set(['--setup-mode', '--data-path', '--metaeditor', '--env-file']);
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index];
      if (arg === '--setup-trading' || arg === '--trading-setup') continue;
      if (arg === '--yes' || arg === '--no-compile' || arg === '--dry-run') {
        forwarded.push(arg);
        continue;
      }
      if (valueFlags.has(arg) && args[index + 1] != null) {
        forwarded.push(arg, args[index + 1]);
        index += 1;
        continue;
      }
      if (arg === '--mode' && ['ai', 'local'].includes(String(args[index + 1] || '').toLowerCase())) {
        forwarded.push('--setup-mode', String(args[index + 1]).toLowerCase());
        index += 1;
        continue;
      }
      if ([...valueFlags].some((flag) => arg.startsWith(`${flag}=`))) forwarded.push(arg);
    }
    const result = spawnSync(python, [require('path').join(__dirname, 'main.py'), '--setup-trading', ...forwarded], {
      stdio: 'inherit',
      cwd: __dirname,
    });
    if (result.error) {
      console.error(`${c.red}Trading setup membutuhkan Python 3: ${result.error.message}${c.reset}`);
      process.exit(1);
    }
    process.exit(result.status == null ? 1 : result.status);
  }

  const resume = args.includes('--resume') || args.includes('-r');
  const projectFlag = args.findIndex((arg) => arg === '--project' || arg.startsWith('--project='));
  if (projectFlag >= 0) {
    const value = args[projectFlag].includes('=') ? args[projectFlag].split('=')[1] : args[projectFlag + 1];
    if (value) {
      process.env.EXELYN_PROJECT = value;
      const result = require('./utils/projects').use(value);
      if (!result.ok) console.error(`${c.yellow}[project] ${result.error}${c.reset}`);
    }
  }

  if (args.includes('--setup')) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      const { spawnSync } = require('child_process');
      const result = spawnSync(process.execPath, [require('path').join(__dirname, 'setup.js')], {
        stdio: 'inherit',
        cwd: __dirname,
      });
      process.exit(result.status == null ? 1 : result.status);
    }
    const app = await require('./tui').launch({ skipAutoSetup: true });
    if (app) {
      app.openSetup();
      return;
    }
  }

  const plain =
    args.includes('--plain') ||
    args.includes('--legacy') ||
    !process.stdin.isTTY ||
    !process.stdout.isTTY;

  if (plain) {
    await plainMain();
    return;
  }

  try {
    const app = await require('./tui').launch({ resume });
    if (!app) await plainMain();
  } catch (err) {
    console.error(`${c.red}[TUI] gagal start: ${redactSecrets(err.message)}${c.reset}`);
    await plainMain();
  }
}

bootstrap().catch((err) => {
  console.error(`${c.red}[FATAL] ${redactSecrets(err.message)}${c.reset}`);
  process.exit(1);
});
