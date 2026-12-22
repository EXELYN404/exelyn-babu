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
  const profile = require('./utils/memory_engine').getUserProfile();
  if (profile.name) USER_NAME = profile.name;
} catch {}

function getGreeting() {
  let online = false;
  try {
    online = require('./provider/router').hasAnyProvider();
  } catch {}
  if (!online) {
    return 'No provider key is set. Run setup for the wizard, then start exelyn-babu again.';
  }
  return 'Exelyn Babu is ready. Type a task, or /help for commands.';
}

async function startAmbient(workspace = process.cwd()) {
  try {
    const ambient = require('./core/ambient_engine');
    if (!ambient.enabled()) return;
    await ambient.start({ workspace, daemon: process.env.EXELYN_AMBIENT_DAEMON !== '0' });
  } catch (error) {
    if (debugEnabled()) console.warn('[ambient] ' + redactSecrets(error.message));
  }
}

function ambientLine() {
  try { return require('./core/ambient_engine').statusLine(); } catch { return '[Ambient Engine: Inactive]'; }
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
${c.bold}  Mode     :${c.reset} Plain CLI (TUI available in an interactive terminal)
${c.bold}  Provider :${c.reset} ${provider}
${c.bold}  Setup    :${c.reset} ${online ? `${c.green}READY${c.reset}` : `${c.yellow}exelyn-babu --plain${c.reset} then type ${c.cyan}setup${c.reset}`}
${c.bold}  Memory   :${c.reset} ${c.green}ACTIVE${c.reset}
${c.bold}  Ambient  :${c.reset} ${c.cyan}${ambientLine()}${c.reset}
${c.dim}----------------------------------------
  Tips:
  • Type anything to start
  • Type "help" to see commands
  • Type "exit" to quit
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
      `\r${c.dim}${frames[loaderIdx++ % frames.length]} ${AGENT_NAME} is thinking...${c.reset}`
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
  if (cmd === '/kernel' || cmd.startsWith('/kernel ')) {
    const kernel = require('./agent/kernel_bridge');
    const sub = cmd.split(/\s+/)[1] || 'status';
    if (sub === 'start') {
      const ok = await kernel.start();
      agentSay(ok ? 'Kernel started.' : 'Kernel unavailable.');
      return true;
    }
    if (sub === 'stop') {
      await kernel.stop();
      agentSay('Kernel stopped.');
      return true;
    }
    if (sub === 'verify') {
      agentSay(JSON.stringify(await kernel.verifyLedger()));
      return true;
    }
    if (sub === 'mission') {
      const goal = input.trim().split(/\s+/).slice(2).join(' ');
      if (!goal) {
        agentSay('Usage: /kernel mission <goal>');
        return true;
      }
      const queued = await kernel.enqueueMission({ kind: 'cli', goal, workspace: process.cwd() });
      agentSay(queued && queued.ok ? `Mission queued: ${queued.data.id}` : `Enqueue failed: ${(queued && (queued.error || queued.reason)) || 'unknown'}`);
      return true;
    }
    agentSay(JSON.stringify(await kernel.status(), null, 2));
    return true;
  }
  if (cmd === '/mode coding') {
    process.env.ENABLE_TRADING_AGENT = 'false';
    try { require('./extensions/trading_agent').unload(); } catch {}
    agentSay('Mode CODING active.');
    return true;
  }
  if (cmd === '/mode trading' || cmd === '/trading' || cmd.startsWith('/trading ')) {
    agentSay('The trading feature has been removed from Exelyn.');
    return true;
  }
  if (cmd === 'help') {
    console.log(`\n${c.bold}Commands:${c.reset}
  help      — show this message
  setup     — open the provider/API key wizard
  status    — task & memory status
  clear     — clear the screen
  exit/quit — quit
  update    — check for and install updates
  learn <file> — add a document to RAG
  task      — view the task queue
  daemon start|stop|status — control the daemon
  stats     — agent statistics

${c.dim}Tip: run without --plain in an interactive terminal to open the full TUI.${c.reset}
`);
    return true;
  }
  if (cmd === 'setup' || cmd === '/setup') {
    const { spawnSync } = require('child_process');
    const result = spawnSync(process.execPath, [require('path').join(__dirname, 'setup.js')], {
      stdio: 'inherit',
      cwd: __dirname,
    });
    console.log(`${c.green}Setup complete. Start exelyn-babu again.${c.reset}`);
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
            `ok, I read "${result.source}" — ${result.chunks} sections stored. You can now ask about that file!`
          );
        } else {
          agentSay(`failed to read file: ${result.error}`);
        }
      })
      .catch((e) => agentSay(`error: ${e.message}`));
    return true;
  }
  if (cmd === 'task' || cmd === 'tasks') {
    const queue = require('./utils/task_queue');
    const tasks = queue.load();
    if (tasks.length === 0) {
      agentSay('No task in queue.');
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
        if (err) agentSay('failed start daemon: ' + err.message);
        else
          agentSay(
            'Daemon started! Exelyn Babu is now running in the background.\nCheck progress by typing "task"'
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
        agentSay('Daemon is not running.');
      }
    } else {
      agentSay('Daemon is not running.');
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
        agentSay(`Daemon active (PID: ${pid})`);
      } catch {
        agentSay('Daemon is not running.');
      }
    } else {
      agentSay('Daemon is not running.');
    }
    return true;
  }

  if (cmd === 'stats') {
    const logger = require('./utils/logger');
    const s = logger.getStats();
    agentSay(
      `Stats:\n  uptime     : ${s.uptime}\n  Requests   : ${s.requests}\n  Chat       : ${s.chatCount || 0}\n  Build      : ${s.buildCount || 0}\n  Research   : ${s.reactCount || 0}\n  Errors     : ${s.errors}\n  log file   : ${logger.LOG_FILE}`
    );
    return true;
  }

  if (cmd === 'status') {
    try {
      const state = require('./utils/state').getCurrent();
      const mem = require('./utils/memory_engine').loadMemory();
      console.log(`\n${c.bold}── status ───────────────${c.reset}
Task   : ${state?.status || 'none'} | ${state?.type || 'none'}
Memory : short:${mem.short.length} long:${mem.long.length} skills:${mem.skills.length}
Tone   : ${mem.profile?.tone || 'santai'}
Ambient: ${ambientLine()}\n`);
    } catch {
      agentSay('status is not available yet.');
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
      console.log(`${c.yellow}║  update available                             ║${c.reset}`);
      console.log(`${c.yellow}║  local : ${result.local.padEnd(36)}║${c.reset}`);
      console.log(`${c.yellow}║  remote: ${result.remote.padEnd(36)}║${c.reset}`);
      console.log(`${c.yellow}╚══════════════════════════════════════════════╝${c.reset}`);
      console.log(`${c.dim}  Type "update" for automatic updates${c.reset}\n`);
    }
  } catch {}
}

async function plainMain() {
  await startAmbient(process.cwd());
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
    console.warn(`${c.yellow}${requiredKey} is not set in .env${c.reset}\n`);
  }

  if (process.env.TELEGRAM_GATEWAY === 'true' && process.env.TELEGRAM_BOT_TOKEN) {
    try {
      require('./gateway/telegram');
    } catch (err) {
      console.warn('[gateway] Telegram failed to start: ' + redactSecrets(err.message));
    }
  }
  if (process.env.WA_GATEWAY === 'true') {
    try {
      require('./gateway/whatsapp');
    } catch (err) {
      console.warn('[gateway] WhatsApp failed to start: ' + redactSecrets(err.message));
    }
  }

  try {
    const auto = require('./agent/autonomy/kernel').start({ workspace: process.cwd() });
    if (auto.ok && auto.features?.length) {
      console.log(`${c.green}[autonomy] active: ${auto.features.join(', ')}${c.reset}`);
    }
  } catch (err) {
    console.warn('[autonomy] failed to start: ' + redactSecrets(err.message));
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
          else agentSay('File not found: ' + fname);
        }
        prompt();
        return;
      }

      let result;
      try {
        if (input.trim().toLowerCase() === 'update') {
          console.log(`${c.yellow}[update] Mengecek update...${c.reset}`);
          const updater = require('./core/babu_update');
          const check = updater.checkForUpdates();
          if (!check.updateAvailable) {
            console.log(`${c.green}Exelyn Babu is already up to date!${c.reset}\n`);
          } else {
            console.log(`${c.yellow}[update] update found, mengunduh...${c.reset}`);
            const updateResult = updater.applyUpdate();
            if (updateResult.success) {
              console.log(`${c.green}update succeeded to ${updateResult.version}!${c.reset}`);
              console.log(`${c.dim}Restart Exelyn Babu to use the new version.${c.reset}\n`);
            } else {
              console.log(`${c.red}update failed: ${updateResult.error}${c.reset}\n`);
            }
          }
          prompt();
          return;
        }

        startLoader();
        result = await orchestrator.run(input, { tradingMode: false });
      } catch (err) {
        stopLoader();
        agentSay(`agent error: ${redactSecrets(err.message)}`);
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
        agentSay(`Agent error: ${redactSecrets(result.error || 'Task failed to run.')}`);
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
          agentSay('agent produced no answer.');
        } else {
          printOutput(cleaned);
        }
        if (Array.isArray(result.savedFiles) && result.savedFiles.length) {
          agentSay(`File saved:\n${result.savedFiles.map((file) => `  ${file}`).join('\n')}`);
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
  node main.js              Open the TUI (default in an interactive terminal)
  node main.js run "task"    Headless mode (CI/automation), NDJSON with --json
  node main.js acp           Run the agent as an ACP server (stdio)
  node main.js acp --lyn     Run the ACP server compiled from Lyn (needs core_lyn/build.sh)
  node main.js acp --print-config [zed|json]  Print an editor config for the ACP server
  node main.js acp --install [--shortcut]  Register the ACP agent in the editor
  node main.js acp --uninstall  Remove the registered ACP agent
  node main.js serve         Run the remote server (HTTP + NDJSON stream)
  node main.js share <id>    Print the session trace share URL
  node main.js trace [list|show <id>]  View agent traces
  node main.js eval <id>    Summarize trace quality
  node main.js eval --from-trace <id>   Create a regression case from a trace
  node main.js eval --run <id>          Run the regression case
  node main.js attach <id> [--url URL]  Attach to a daemon session
  node main.js approval <id> approve|reject  Resolve a remote approval
  node main.js replay <id>  Replay trace events
  node main.js capabilities [stats|search <q>|profile <name>]
  node main.js toolsearch <q>  Search the capability catalog for a tool
  node main.js --mode coding   Return to pure Agentic Coding
  node main.js --plain      Simple CLI mode (legacy)
  node main.js --setup      Open setup in the TUI (default)
  node main.js --project <id>  Use a specific multi-folder project
  node main.js --resume      Resume the last TUI session (default: new session)
  node main.js --check      Check that all modules load
  node main.js --version    Show the version
  node main.js --help       Show this help

TUI:
  Ctrl+K palette · Ctrl+L clear · Ctrl+T chat/crew · Ctrl+C exit
  /help for all commands, /crew for the multi-agent team.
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
  require('./core/ambient_engine');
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
      console.error(state.error || 'session not found.');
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
  try { require('./agent/autonomic/core').start({ workspace: process.cwd() }); } catch {}
  try { require('./agent/hyper_autonomy/core').start({ workspace: process.cwd() }); } catch {}
  try {
    if (!/^(0|false|no|off)$/i.test(String(process.env.EXELYN_KERNEL || ''))) {
      const kernel = require('./agent/kernel_bridge');
      kernel.start({ silent: true }).catch(() => {});
      process.once('exit', () => { try { kernel.stop(); } catch {} });
    }
  } catch {}
  const agentArg = (() => {
    const index = args.findIndex((arg) => arg === '--agent' || arg === '--mode');
    return index >= 0 ? String(args[index + 1] || '').toLowerCase() : '';
  })();
  if (args.includes('--trading') || args.includes('--enable-trading') || agentArg === 'trading') {
    console.log('The trading feature has been removed from Exelyn.');
    process.exit(0);
  }
  if (agentArg === 'coding') process.env.ENABLE_TRADING_AGENT = 'false';
  if (args[0] === 'run') {
    const code = await require('./agent/run_headless').run(args.slice(1));
    process.exit(code);
  }
  if (args[0] === 'kernel-worker') {
    const kernel = require('./agent/kernel_bridge');
    if (!(await kernel.start())) {
      console.error('[kernel-worker] kernel unavailable');
      process.exit(1);
    }
    const worker = require('./agent/kernel_worker').start({
      workspace: process.cwd(),
      onResult: (result) => { if (!result.idle) console.log(`[kernel-worker] ${JSON.stringify(result)}`); },
      onError: (error) => console.error(`[kernel-worker] ${error.message}`),
    });
    console.log(`[kernel-worker] ${worker.worker} polling`);
    process.once('exit', () => { worker.stop(); try { kernel.stop(); } catch {} });
    await new Promise(() => {});
  }
  if (args[0] === 'acp') {
    if (args.includes('--print-config')) {
      const requested = args[args.indexOf('--print-config') + 1];
      const client = requested && !requested.startsWith('--') ? requested : 'zed';
      require('./agent/acp_lyn').printConfig(client, () => process.exit(0));
      return;
    }
    if (args.includes('--install') || args.includes('--uninstall')) {
      const install = require('./agent/acp_install');
      const removing = args.includes('--uninstall');
      let result;
      try {
        result = removing ? install.uninstallZed() : install.installZed();
      } catch (err) {
        console.error(`acp: ${err.message}`);
        process.exit(1);
        return;
      }
      const label = { added: 'registered', updated: 'updated', unchanged: 'already registered', removed: 'removed', 'not-installed': 'not registered', 'no-settings': 'no settings file yet' }[result.status] || result.status;
      console.log(`${label}: ${result.file}`);
      if (result.backup) console.log(`  previous file saved as ${result.backup}`);
      if (!removing && args.includes('--shortcut')) {
        console.log(`  launcher: ${install.writeShortcut().file}`);
      }
      if (removing) {
        process.exit(0);
        return;
      }
      if (args.includes('--shortcut')) console.log('  double-click the launcher to repeat the setup');
      const probe = await install.verify();
      if (!probe.ok) {
        console.error(`  handshake failed: ${probe.reason || 'unknown reason'}`);
        process.exit(1);
        return;
      }
      console.log(`  handshake: ACP v${probe.protocolVersion}`);
      console.log('Open Zed and pick "Exelyn" from the new-thread menu.');
      process.exit(0);
      return;
    }
    const impl = args.includes('--js')
      ? 'js'
      : args.includes('--lyn')
        ? 'lyn'
        : String(process.env.EXELYN_ACP_IMPL || 'js').toLowerCase();
    if (impl === 'lyn') {
      const lyn = require('./agent/acp_lyn');
      if (lyn.available()) {
        await startAmbient(process.cwd());
        process.exit(await lyn.serve({ cwd: process.cwd() }));
      }
      console.error(`[acp] Lyn binary not found at ${lyn.binaryPath()}; run core_lyn/build.sh. Using the Node server.`);
    }
    await startAmbient(process.cwd());
    await require('./agent/acp_server').serve();
    return;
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
    await startAmbient(process.cwd());
    await require('./server/remote').start({ port, host });
    return;
  }
  if (args[0] === 'ambient') {
    const { spawnSync } = require('child_process');
    const result = spawnSync(process.execPath, [require('path').join(__dirname, 'core/ambient_engine/cli.js'), ...args.slice(1)], { stdio: 'inherit', cwd: process.cwd() });
    process.exit(result.status == null ? 1 : result.status);
  }
  if (args[0] === 'trace') {
    const trace = require('./agent/trace');
    if (args[1] === 'list' || !args[1]) {
      const rows = trace.list(50);
      console.log(rows.length ? rows.map((row) => `${row.id} · ${(row.size / 1024).toFixed(1)}KB · ${new Date(row.updatedAt).toISOString()}`).join('\n') : 'No trace.');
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
    console.log('The trading feature has been removed from Exelyn.');
    return;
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

  const uiMode = String(process.env.EXELYN_UI_MODE || '').toLowerCase();
  if (uiMode === 'cli' && !args.includes('--tui') && !args.includes('--plain')) {
    await plainMain();
    return;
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
    await startAmbient(process.cwd());
    const app = await require('./tui').launch({ resume });
    if (!app) await plainMain();
  } catch (err) {
    console.error(`${c.red}[TUI] failed to start: ${redactSecrets(err.message)}${c.reset}`);
    await plainMain();
  }
}

bootstrap().catch((err) => {
  console.error(`${c.red}[FATAL] ${redactSecrets(err.message)}${c.reset}`);
  process.exit(1);
});
