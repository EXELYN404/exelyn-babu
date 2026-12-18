#!/usr/bin/env node
'use strict';

const readline = require('readline');
const fs       = require('fs');
const path     = require('path');
const https    = require('https');
const http     = require('http');
const { execSync } = require('child_process');
const { redactSecrets } = require('./utils/redact');
const catalog = require('./provider/catalog');
const vault = require('./provider/vault');
const registry = require('./provider/registry');
const nvidiaEndpoint = require('./provider/nvidia_endpoint');

const ENV_FILE  = path.resolve(__dirname, '.env');
const ROOT      = __dirname;

const c = {
  reset  : '\x1b[0m',  bold   : '\x1b[1m',
  dim    : '\x1b[2m',  red    : '\x1b[31m',
  green  : '\x1b[32m', yellow : '\x1b[33m',
  cyan   : '\x1b[36m', magenta: '\x1b[35m',
  white  : '\x1b[37m',
};

const rl  = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise(resolve => rl.question(q, a => resolve(a.trim())));

// Arrow-key picker for interactive terminals. Non-TTY runs keep the numeric
// fallback so scripts and CI can still drive the wizard.
async function select(label, items, options = {}) {
  const defaultIndex = Math.max(0, Math.min(Number(options.defaultIndex) || 0, items.length - 1));
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    log(label);
    items.forEach((item, index) => log(`  ${c.bold}${index + 1}.${c.reset} ${item.label}${item.hint ? ` ${c.dim}${item.hint}${c.reset}` : ''}`));
    const input = await ask(`  Select [1-${items.length}]${options.defaultLabel ? ` or press Enter for ${options.defaultLabel}` : ''}: `);
    const picked = Number.parseInt(input, 10) - 1;
    return Number.isInteger(picked) && picked >= 0 && picked < items.length ? picked : defaultIndex;
  }

  return new Promise((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    const wasRaw = stdin.isRaw;
    let index = defaultIndex;
    rl.pause();
    stdin.setRawMode(true);
    stdin.resume();

    const width = Math.max(24, Math.min(110, (stdout.columns || 80) - 2));
    const fit = (text) => {
      const plain = String(text);
      return plain.length > width ? `${plain.slice(0, width - 1)}…` : plain;
    };
    const rows = items.length + 2;
    const draw = (first = false) => {
      if (!first) stdout.write(`\x1b[${rows}A`);
      stdout.write(`${fit(label)}\x1b[K\n`);
      items.forEach((item, itemIndex) => {
        const mark = itemIndex === index ? `${c.cyan}›${c.reset}` : ' ';
        stdout.write(`${mark} ${fit(item.label)}${item.hint ? `  ${c.dim}${fit(item.hint)}${c.reset}` : ''}\x1b[K\n`);
      });
      stdout.write(`${c.dim}↑↓ select · Enter confirm · Esc cancel${c.reset}\x1b[K\n`);
    };
    const cleanup = () => {
      stdin.removeListener('data', onData);
      if (stdin.isTTY) stdin.setRawMode(Boolean(wasRaw));
      rl.resume();
    };
    const finish = (value) => {
      cleanup();
      stdout.write('\n');
      resolve(value);
    };
    const onData = (buffer) => {
      const key = buffer.toString();
      if (key === '\u0003') {
        cleanup();
        stdout.write('\n');
        process.exit(130);
      }
      if (key === '\r' || key === '\n') return finish(index);
      if (key === '\u001b') return finish(-1);
      if (key === '\u001b[A' || key === 'k') index = Math.max(0, index - 1);
      else if (key === '\u001b[B' || key === 'j') index = Math.min(items.length - 1, index + 1);
      else if (key === '\u001b[5~') index = Math.max(0, index - 10);
      else if (key === '\u001b[6~') index = Math.min(items.length - 1, index + 10);
      else return;
      draw();
    };
    draw(true);
    stdin.on('data', onData);
  });
}

function clear()   { process.stdout.write('\x1bc'); }
function nl()      { console.log(); }
function log(msg)  { console.log(`  ${msg}`); }
function ok(msg)   { console.log(`  ${c.green}✓${c.reset}  ${msg}`); }
function bad(msg)  { console.log(`  ${c.red}✗${c.reset}  ${redactSecrets(msg)}`); }
function warn(msg) { console.log(`  ${c.yellow}⚠${c.reset}  ${redactSecrets(msg)}`); }
function dim(msg)  { console.log(`  ${c.dim}${msg}${c.reset}`); }
function divider() { console.log(`  ${c.dim}${'─'.repeat(52)}${c.reset}`); }

function header(step, total, title) {
  console.log(`\n  ${c.cyan}${c.bold}[${step}/${total}] ${title}${c.reset}`);
  divider();
}

function banner() {
  console.log(`${c.cyan}${c.bold}`);
  console.log('  ╔══════════════════════════════════════════════════════╗');
  console.log('  ║                                                      ║');
  console.log('  ║         EXELYN BABU — SETUP WIZARD v2.1              ║');
  console.log('  ║                                                      ║');
  console.log('  ║   Terminal intelligence multi-provider · Termux      ║');
  console.log('  ║                                                      ║');
  console.log('  ╚══════════════════════════════════════════════════════╝');
  console.log(`${c.reset}`);
  log(`${c.dim}Type your answer and press Enter. Leave empty to skip or use the default.${c.reset}`);
  nl();
}

// ─── Load / Save .env ─────────────────────────────────────────────
function loadEnv() {
  const env = {};
  if (!fs.existsSync(ENV_FILE)) return env;
  fs.readFileSync(ENV_FILE, 'utf8').split('\n').forEach(line => {
    const m = line.match(/^([^#=\s][^=]*)=(.*)$/);
    if (m) env[m[1].trim()] = m[2].trim();
  });
  return env;
}

function saveEnv(envObj) {
  const secretKeys = new Set(registry.list().map((provider) => provider.keyEnv).filter(Boolean));
  const lines = Object.entries(envObj)
    .filter(([k, v]) => v !== undefined && v !== null && !secretKeys.has(k))
    .map(([k, v]) => `${k}=${v}`);
  fs.writeFileSync(ENV_FILE, lines.join('\n') + '\n');
}

// ─── Test provider ────────────────────────────────────────────────
async function testProvider(id, apiKey, model) {
  return new Promise((resolve) => {
    let hostname, pathname, useHttp = false, port;
    const headers = { 'Content-Type': 'application/json' };
    let bodyObj = { model, messages: [{ role: 'user', content: 'hi' }], max_tokens: 5 };

    if (id === 'nvidia')      { const target = nvidiaEndpoint.chat(); hostname = target.hostname; pathname = target.path; useHttp = target.protocol === 'http:'; port = target.port; if (apiKey) headers.Authorization = `Bearer ${apiKey}`; }
    else if (id === 'groq')   { hostname = 'api.groq.com'; pathname = '/openai/v1/chat/completions'; headers.Authorization = `Bearer ${apiKey}`; }
    else if (id === 'openrouter') { hostname = 'openrouter.ai'; pathname = '/api/v1/chat/completions'; headers.Authorization = `Bearer ${apiKey}`; headers['HTTP-Referer'] = 'https://github.com/exelyn-babu'; headers['X-Title'] = 'Exelyn Babu'; }
    else if (id === 'gemini') { hostname = 'generativelanguage.googleapis.com'; pathname = `/v1beta/models/${model}:generateContent?key=${apiKey}`; bodyObj = { contents: [{ parts: [{ text: 'hi' }] }], generationConfig: { maxOutputTokens: 5 } }; }
    else if (id === 'github') { hostname = 'models.github.ai'; pathname = '/inference/chat/completions'; headers.Authorization = `Bearer ${apiKey}`; headers.Accept = 'application/vnd.github+json'; }
    else if (id === 'mistral') { hostname = 'api.mistral.ai'; pathname = '/v1/chat/completions'; headers.Authorization = `Bearer ${apiKey}`; }
    else if (id === 'cerebras') { hostname = 'api.cerebras.ai'; pathname = '/v1/chat/completions'; headers.Authorization = `Bearer ${apiKey}`; }
    else if (id === 'huggingface') { hostname = 'router.huggingface.co'; pathname = '/v1/chat/completions'; headers.Authorization = `Bearer ${apiKey}`; }
    else if (id === 'openai') { hostname = 'api.openai.com'; pathname = '/v1/chat/completions'; headers.Authorization = `Bearer ${apiKey}`; }
    else if (id === 'ollama') { hostname = apiKey || 'localhost'; pathname = '/api/chat'; useHttp = true; port = 11434; bodyObj = { model, messages: [{ role: 'user', content: 'hi' }], stream: false }; }
    else return resolve({ ok: false, error: 'unknown provider' });

    const body = JSON.stringify(bodyObj);
    headers['Content-Length'] = Buffer.byteLength(body);
    const lib = useHttp ? http : https;

    const req = lib.request({ hostname, path: pathname, method: 'POST', headers, port }, (res) => {
      let data = '';
      res.on('data', ch => { data += ch; });
      res.on('end', () => {
        try {
          const j = JSON.parse(data);
          const t = j.choices?.[0]?.message?.content || j.candidates?.[0]?.content?.parts?.[0]?.text || j.message?.content;
          if (t) resolve({ ok: true });
          else resolve({ ok: false, error: j.error?.message || 'empty response' });
        } catch { resolve({ ok: false, error: data.slice(0, 60) }); }
      });
    });
    req.on('error', e => resolve({ ok: false, error: e.message }));
    req.setTimeout(12000, () => { req.destroy(); resolve({ ok: false, error: 'Timeout' }); });
    req.write(body);
    req.end();
  });
}

// ─── Provider list ────────────────────────────────────────────────
const PROVIDERS = [
  { id: 'groq',       name: 'Groq',          free: true,  keyName: 'GROQ_API_KEY',       hint: 'console.groq.com → API Keys',           defaultModel: 'llama-3.3-70b-versatile',              models: ['llama-3.3-70b-versatile','llama-3.1-8b-instant','mixtral-8x7b-32768','deepseek-r1-distill-llama-70b'] },
  { id: 'nvidia',     name: 'NVIDIA NIM',    free: true,  keyName: 'NVIDIA_API_KEY',     hint: 'build.nvidia.com → Get API Key',        defaultModel: 'nvidia/nemotron-3.5-lightning-30b-a3b', testModel: 'nvidia/nemotron-3.5-bolt-e4b', models: ['nvidia/nemotron-3.5-lightning-30b-a3b','nvidia/nemotron-3.5-bolt-e4b','nvidia/nemotron-3.5-super-vl-120b-a12b','nvidia/nemotron-3-ultra-550b-a55b'] },
  { id: 'openrouter', name: 'OpenRouter',    free: true,  keyName: 'OPENROUTER_API_KEY', hint: 'openrouter.ai → Keys',                  defaultModel: 'nvidia/nemotron-3-ultra-550b-a55b:free', models: ['nvidia/nemotron-3-ultra-550b-a55b:free','meta/muse-ember-1.1:free','scaledown/toolcall:free','nvidia/nemotron-3.5-lightning:free','google/gemma-4-31b-it:free','openrouter/free'] },
  { id: 'gemini',     name: 'Google Gemini', free: true,  keyName: 'GEMINI_API_KEY',     hint: 'aistudio.google.com → Get API Key',     defaultModel: 'gemini-2.5-flash',                     models: ['gemini-2.5-flash','gemini-2.0-flash','gemini-1.5-pro'] },
  { id: 'github',     name: 'GitHub Models', free: true,  keyName: 'GITHUB_TOKEN',       hint: 'github.com/settings/tokens → models:read', defaultModel: 'openai/gpt-4o-mini',                 models: ['openai/gpt-4o-mini','openai/gpt-4o','meta/llama-3.3-70b-instruct'] },
  { id: 'mistral',    name: 'Mistral AI',    free: true,  keyName: 'MISTRAL_API_KEY',    hint: 'console.mistral.ai → API Keys',         defaultModel: 'mistral-small-latest',                 models: ['mistral-small-latest','mistral-large-latest','codestral-latest'] },
  { id: 'cerebras',   name: 'Cerebras',      free: true,  keyName: 'CEREBRAS_API_KEY',   hint: 'cloud.cerebras.ai → API Keys',          defaultModel: 'llama3.1-8b',                           models: ['llama3.1-8b','llama-3.3-70b'] },
  { id: 'huggingface',name: 'Hugging Face',  free: true,  keyName: 'HF_TOKEN',           hint: 'huggingface.co/settings/tokens',        defaultModel: 'meta-llama/Llama-3.1-8B-Instruct',      models: ['meta-llama/Llama-3.1-8B-Instruct','Qwen/Qwen2.5-7B-Instruct'] },
  { id: 'openai',     name: 'OpenAI',        free: false, keyName: 'OPENAI_API_KEY',     hint: 'platform.openai.com → API Keys',        defaultModel: 'gpt-4o-mini',                          models: ['gpt-4o-mini','gpt-4o','gpt-4-turbo'] },
  { id: 'ollama',     name: 'Ollama (local)',free: true,  keyName: null,                 hint: 'ollama.ai — run: ollama pull llama3.2', defaultModel: 'llama3.2',                         models: ['llama3.2','llama3.1','mistral','codellama','deepseek-r1'] },
];

const CREW_AGENTS = [
  { key: 'CREW_MODEL_PM',         name: 'PM (Project Manager)',  desc: 'Planning & koordinasi' },
  { key: 'CREW_MODEL_ARCHITECT',  name: 'Architect',             desc: 'design teknis' },
  { key: 'CREW_MODEL_BUILDER',    name: 'Builder',               desc: 'Nulis code' },
  { key: 'CREW_MODEL_QA',         name: 'QA',                    desc: 'review code' },
  { key: 'CREW_MODEL_RESEARCHER', name: 'Researcher',            desc: 'research & reference' },
];

// ─── Install dependencies ──────────────────────────────────────────
async function installDeps() {
  header(1, 8, 'install Dependencies');
  nl();

  // Cek node version
  const nodeVer = process.version;
  const major   = parseInt(nodeVer.slice(1));
  if (major < 18) { bad(`Node.js ${nodeVer} terlalu old. Requires v18+`); process.exit(1); }
  ok(`Node.js ${nodeVer}`);

  // Cek sqlite3
  try {
    execSync('sqlite3 --version', { stdio: 'ignore' });
    ok('sqlite3 available');
  } catch {
    warn('sqlite3 not found — install: pkg install sqlite');
  }

  // npm install
  log(`\n  ${c.dim}Menginstall npm dependencies...${c.reset}`);
  const nmExists = fs.existsSync(path.join(ROOT, 'node_modules'));
  if (nmExists) {
    ok('node_modules already exists; skipping install');
  } else {
    try {
      execSync('npm install', { cwd: ROOT, stdio: 'inherit' });
      ok('npm dependencies terinstall');
    } catch (e) {
      bad('npm install failed: ' + e.message);
      process.exit(1);
    }
  }

  // Create the required folders
  for (const dir of ['memory', 'logs', 'output']) {
    const full = path.join(ROOT, dir);
    if (!fs.existsSync(full)) { fs.mkdirSync(full, { recursive: true }); }
  }
  ok('folder memory/, logs/, output/ siap');
}

// ─── Identitas ────────────────────────────────────────────────────
async function setupIdentity(env) {
  header(2, 8, 'Identitas');
  nl();

  const agentName = await ask(`  ${c.cyan}name agent${c.reset} ${c.dim}(default: Exelyn Babu)${c.reset}: `);
  env.AGENT_NAME  = agentName || env.AGENT_NAME || 'Exelyn Babu';
  ok(`name agent: ${c.cyan}${env.AGENT_NAME}${c.reset}`);

  const userName = await ask(`  ${c.cyan}Your name${c.reset} ${c.dim}(so the agent can address you by name)${c.reset}: `);
  if (userName) {
    // Simpan ke SQLite
    try {
      const mind = require('./core/babu_mind');
      if (mind.saveUserProfile) {
        mind.saveUserProfile({ name: userName, setupAt: new Date().toISOString() });
        ok(`name user "${userName}" saved to SQLite`);
      }
    } catch {
      env.USER_NAME = userName;
      ok(`name user "${userName}" saved to .env`);
    }
  }
}

// ─── Pilih model utama ───────────────────────────────────────────
function modelBadge(model) {
  const free = model.free ? `${c.green}GRATIS${c.reset}` : `${c.yellow}PAID${c.reset}`;
  const tools = model.tools === false ? `${c.red}NO-TOOLS${c.reset}` : `${c.cyan}TOOLS${c.reset}`;
  const context = model.context ? `${c.dim}${Math.round(model.context / 1000)}k ctx${c.reset}` : '';
  return `${free} ${tools}${context ? ` ${context}` : ''}`;
}

async function chooseMainModel(primary, apiKey, env) {
  let models = [];
  try {
    models = await catalog.fetchModels(primary.id, apiKey, { host: env.OLLAMA_HOST });
  } catch (err) {
    warn(`failed fetch list model ${primary.name}: ${err.message}`);
  }
  if (!models.length) {
    models = (primary.models || [primary.defaultModel]).map((id) => ({
      id,
      free: primary.free,
      tools: true,
      context: 0,
    }));
  }
  models = catalog.sortModels(models);
  if (!models.some((model) => model.id === primary.defaultModel)) {
    models.unshift({ id: primary.defaultModel, free: primary.free, tools: true, context: 0 });
  }
  const defaultModelIndex = Math.max(0, models.findIndex((model) => model.id === primary.defaultModel));
  const chosenIndex = await select(
    `${c.bold}model ${primary.name}${c.reset} ${c.dim}(${models.length} available, gratis in top)${c.reset}`,
    models.map((model) => ({
      label: `${c.cyan}${model.id}${c.reset}`,
      hint: modelBadge(model).replace(/\x1b\[[0-9;]*m/g, ''),
    })),
    { defaultIndex: defaultModelIndex, defaultLabel: `default ${primary.defaultModel}` }
  );
  const chosen = models[chosenIndex] || models.find((model) => model.id === primary.defaultModel) || models[0];
  if (chosen.tools === false) {
    warn('This model does not report tool support. The agent may use the more fragile JSON protocol.');
  }
  primary.defaultModel = chosen.id;
  primary.models = models.map((model) => model.id);
  env.EXELYN_MODEL = chosen.id;
  ok(`model utama: ${c.cyan}${chosen.id}${c.reset}`);
  return chosen;
}

// ─── Provider setup ───────────────────────────────────────────────
async function setupProvider(env) {
  header(3, 8, 'AI provider');
  nl();

  const providerIndex = await select(
    `${c.bold}Select provider utama${c.reset}`,
    PROVIDERS.map((provider) => {
      const badge = provider.free ? `${c.green}GRATIS${c.reset}` : `${c.yellow}BAYAR${c.reset}`;
      const hasKey = provider.keyName ? Boolean(env[provider.keyName]) : true;
      return {
        label: `${hasKey ? `${c.green}✓${c.reset}` : `${c.dim}○${c.reset}`} ${c.cyan}${provider.name}${c.reset}`,
        hint: `[${badge}] ${provider.id === 'groq' ? '⚡ Rekomendasi' : provider.id}`,
      };
    }),
    { defaultIndex: Math.max(0, PROVIDERS.findIndex((provider) => provider.id === (env.AI_PROVIDER || 'groq'))) }
  );
  const primary = PROVIDERS[providerIndex] || PROVIDERS[0];
  nl();

  // Enter the key for the selected provider
  log(`${c.cyan}${c.bold}Setup ${primary.name}${c.reset}`);
  dim(primary.hint);
  nl();

  let apiKey;
  let chosenModel = null;

  if (primary.keyName) {
    while (true) {
      const existing = env[primary.keyName] ? ` ${c.dim}(Enter = keep the existing key)${c.reset}` : '';
      apiKey = await ask(`  ${primary.keyName}=${existing} `);
      if (!apiKey && env[primary.keyName]) { apiKey = env[primary.keyName]; }

      if (!apiKey) { warn('API key is empty; try again or press Ctrl+C to exit'); continue; }

      process.stdout.write(`  Testing connection... `);
      const result = await testProvider(primary.id, apiKey, primary.testModel || primary.defaultModel);
      if (result.ok) {
        console.log(`${c.green}✓ succeeded!${c.reset}`);
        vault.setKey(primary.id, apiKey);
        env[primary.keyName] = apiKey;
        break;
      } else {
        console.log(`${c.red}✗ failed: ${result.error?.slice(0, 60)}${c.reset}`);
        const retry = await ask(`  Try again? (y/N): `);
        if (retry.toLowerCase() !== 'y') break;
      }
    }
  } else {
    // Ollama — tanya host
    const host  = await ask(`  Ollama host ${c.dim}(default: localhost)${c.reset}: `);
    env.OLLAMA_HOST  = host  || 'localhost';
    env.OLLAMA_PORT  = '11434';

    process.stdout.write(`  Testing Ollama... `);
    const result = await testProvider('ollama', env.OLLAMA_HOST, primary.defaultModel);
    console.log(result.ok ? `${c.green}✓ OK${c.reset}` : `${c.red}✗ failed (pastiin ollama jalan)${c.reset}`);
    chosenModel = await chooseMainModel(primary, env.OLLAMA_HOST, env);
    env.OLLAMA_MODEL = chosenModel.id;
  }

  if (primary.keyName) {
    chosenModel = await chooseMainModel(primary, apiKey || env[primary.keyName], env);
  }

  env.AI_PROVIDER = primary.id;
  env.EXELYN_MODEL = chosenModel?.id || env.EXELYN_MODEL || primary.defaultModel;
  ok(`primary provider: ${c.cyan}${primary.name}${c.reset}`);

  // Provider fallback (optional)
  nl();
  const addFallback = await select(
    'add provider fallback?',
    [{ label: 'No', hint: 'skip' }, { label: 'Yes', hint: 'choose a backup provider' }],
    { defaultIndex: 0 }
  );
  if (addFallback === 1) {
    const others = PROVIDERS.filter(p => p.id !== primary.id);
    const fallbackIndex = await select(
      'Select provider fallback',
      [
        { label: 'Skip', hint: 'no fallback' },
        ...others.map((p) => ({
          label: `${c.cyan}${p.name}${c.reset}`,
          hint: p.free ? 'GRATIS' : 'BAYAR',
        })),
      ],
      { defaultIndex: 0 }
    );
    const fallback = others[fallbackIndex - 1];
    if (fallback?.keyName) {
      dim(fallback.hint);
      const fbKey = await ask(`  ${fallback.keyName}= `);
      if (fbKey) {
        process.stdout.write(`  Testing ${fallback.name}... `);
        const r = await testProvider(fallback.id, fbKey, fallback.testModel || fallback.defaultModel);
        console.log(r.ok ? `${c.green}✓ OK${c.reset}` : `${c.yellow}⚠ failed; saved but may not work${c.reset}`);
        vault.setKey(fallback.id, fbKey);
        env[fallback.keyName] = fbKey;
      }
    }
  }

  return primary;
}

// ─── Model per crew agent ─────────────────────────────────────────
async function setupCrewModels(env, primary) {
  header(4, 8, 'model per Crew agent');
  nl();
  log(`provider: ${c.cyan}${primary.name}${c.reset}`);
  nl();
  log(`Choose a model for each crew agent.`);
  log(`${c.dim}Leave empty to use the default: ${primary.defaultModel}${c.reset}`);
  nl();

  const models = primary.models || [primary.defaultModel];

  for (const agent of CREW_AGENTS) {
    const current = env[agent.key] || primary.defaultModel;
    const defaultIndex = Math.max(0, models.indexOf(current));
    const idx = await select(
      `${c.cyan}${agent.name}${c.reset} ${c.dim}(${agent.desc})${c.reset}`,
      models.map((model) => ({ label: `${c.dim}${model}${c.reset}` })),
      { defaultIndex, defaultLabel: `default ${current}` }
    );
    env[agent.key] = models[idx] || current;
    ok(`${agent.name}: ${c.dim}${env[agent.key]}${c.reset}`);
    nl();
  }
}

// ─── Gateway ──────────────────────────────────────────────────────
async function setupGateway(env) {
  header(5, 8, 'gateway (Opsional)');
  nl();
  log('The gateway lets Exelyn Babu be accessed through Telegram or WhatsApp.');
  nl();

  const tg = await select(
    'enable Telegram gateway?',
    [{ label: 'No', hint: 'skip' }, { label: 'Ya', hint: 'hubungkan bot Telegram' }],
    { defaultIndex: 0 }
  );
  if (tg === 1) {
    dim('Create bot in @BotFather in Telegram, copy token-nya');
    const token = await ask(`  TELEGRAM_BOT_TOKEN= `);
    if (token) {
      env.TELEGRAM_BOT_TOKEN   = token;
      env.TELEGRAM_GATEWAY     = 'true';
      ok('Telegram gateway active');
    } else {
      env.TELEGRAM_GATEWAY = 'false';
      warn('empty token; Telegram gateway disabled');
    }
  } else {
    env.TELEGRAM_GATEWAY = 'false';
  }

  nl();
  const wa = await select(
    'enable WhatsApp gateway?',
    [{ label: 'No', hint: 'skip' }, { label: 'Ya', hint: 'hubungkan WhatsApp' }],
    { defaultIndex: 0 }
  );
  if (wa === 1) {
    dim('Requires a Twilio account or WhatsApp-web.js');
    const waMode = await select(
      'Select mode WhatsApp',
      [
        { label: 'Twilio', hint: 'requires an account SID and token' },
        { label: 'whatsapp-web.js', hint: 'scan QR di terminal' },
      ],
      { defaultIndex: 0 }
    );
    env.WA_MODE = waMode === 1 ? 'wwebjs' : 'twilio';
    if (waMode !== 1) {
      const sid    = await ask(`  TWILIO_ACCOUNT_SID= `);
      const token  = await ask(`  TWILIO_AUTH_TOKEN= `);
      const number = await ask(`  TWILIO_WHATSAPP_NUMBER= `);
      if (sid)    env.TWILIO_ACCOUNT_SID      = sid;
      if (token)  env.TWILIO_AUTH_TOKEN       = token;
      if (number) env.TWILIO_WHATSAPP_NUMBER  = number;
      if (sid && token && number) {
        env.WA_GATEWAY = 'true';
        ok(`WhatsApp gateway active (${env.WA_MODE})`);
      } else {
        env.WA_GATEWAY = 'false';
        warn('Twilio credentials are incomplete; the WhatsApp gateway is disabled');
      }
    } else {
      env.WA_GATEWAY = 'true';
      ok(`WhatsApp gateway active (${env.WA_MODE})`);
    }
  } else {
    env.WA_GATEWAY = 'false';
  }
}

// ─── Mode persetujuan ─────────────────────────────────────────────
async function setupApproval(env) {
  header(6, 8, 'Mode Persetujuan');
  nl();
  log('Choose how often the agent asks for permission before writing files or running commands.');
  nl();
  const modes = [
    { label: `${c.cyan}Automatic${c.reset}`, hint: 'approved automatically inside the sandbox', value: 'auto' },
    { label: `${c.cyan}manual${c.reset}`, hint: 'every write or exec tool asks for permission', value: 'manual' },
    { label: `${c.cyan}full${c.reset}`, hint: 'full host access without a sandbox', value: 'full' },
  ];
  const choice = await select('Select mode persetujuan', modes, { defaultIndex: 0 });
  env.EXELYN_APPROVAL_MODE = modes[choice]?.value || 'auto';
  ok(`Mode persetujuan: ${c.cyan}${env.EXELYN_APPROVAL_MODE}${c.reset}`);
}

// ─── Antarmuka ────────────────────────────────────────────────────
async function setupInterface(env) {
  header(7, 8, 'Antarmuka');
  nl();
  log('Pilih cara menjalankan EXELYN. Semua mode memakai konfigurasi yang sama.');
  nl();
  const modes = [
    { label: `${c.cyan}TUI${c.reset}`, hint: 'terminal interaktif dengan panel dan perintah', value: 'tui' },
    { label: `${c.cyan}Web Workbench${c.reset}`, hint: `browser di http://127.0.0.1:${env.EXELYN_WEB_PORT || 12001}`, value: 'web' },
    { label: `${c.cyan}CLI${c.reset}`, hint: 'mode teks sederhana untuk skrip dan Termux', value: 'cli' },
  ];
  const current = modes.findIndex((item) => item.value === (env.EXELYN_UI_MODE || 'tui'));
  const choice = await select('Pilih antarmuka', modes, { defaultIndex: current >= 0 ? current : 0 });
  env.EXELYN_UI_MODE = modes[choice]?.value || 'tui';
  ok(`Antarmuka: ${c.cyan}${env.EXELYN_UI_MODE}${c.reset}`);
  if (env.EXELYN_UI_MODE === 'web') {
    dim('Web Workbench akan dijalankan otomatis di latar belakang.');
  } else {
    dim(`Web Workbench tetap berjalan di latar belakang pada http://127.0.0.1:${env.EXELYN_WEB_PORT || 12001}.`);
  }
}

async function launchWeb(env) {
  if (String(env.EXELYN_NO_WEB || '') === '1') return;
  const mode = String(env.EXELYN_UI_MODE || 'tui').toLowerCase();
  nl();
  log(`${c.dim}Menjalankan Web Workbench di latar belakang...${c.reset}`);
  try {
    const service = require('./web/service');
    const result = mode === 'web' ? await service.start({ open: true }) : await service.ensureStarted({ open: false });
    if (result.ok) {
      ok('Web Workbench aktif di latar belakang.');
      console.log(`  ${result.url}`);
      dim('Server tetap berjalan setelah terminal ditutup. Hentikan dengan: npm run web:stop');
    } else {
      warn(result.error || 'Web Workbench gagal dijalankan.');
      if (result.log) dim(result.log);
    }
  } catch (err) {
    warn(`Web Workbench gagal dijalankan: ${err.message}`);
  }
}

// ─── Summary ──────────────────────────────────────────────────────
async function showSummary(env, primary) {
  header(8, 8, 'completed!');
  nl();
  saveEnv(env);
  ok('.env saved');
  nl();
  divider();
  nl();

  log(`${c.bold}Konfigurasi:${c.reset}`);
  log(`  agent    : ${c.cyan}${env.AGENT_NAME}${c.reset}`);
  log(`  provider : ${c.cyan}${primary.name}${c.reset}`);
  log(`  model    : ${c.dim}${env.EXELYN_MODEL || primary.defaultModel}${c.reset}`);
  log(`  model PM : ${c.dim}${env.CREW_MODEL_PM || primary.defaultModel}${c.reset}`);
  log(`  Builder  : ${c.dim}${env.CREW_MODEL_BUILDER || primary.defaultModel}${c.reset}`);
  log(`  Approval : ${c.cyan}${env.EXELYN_APPROVAL_MODE || 'manual'}${c.reset}`);
  log(`  UI       : ${c.cyan}${env.EXELYN_UI_MODE || 'tui'}${c.reset}`);
  if (env.TELEGRAM_GATEWAY === 'true') log(`  Telegram : ${c.green}active${c.reset}`);
  if (env.WA_GATEWAY === 'true')       log(`  WhatsApp : ${c.green}active${c.reset}`);
  nl();
  divider();
  nl();
  log(`${c.bold}${c.green}Cara menjalankan:${c.reset}`);
  nl();
  log(`  ${c.cyan}npm start${c.reset}        ${c.dim}— jalankan antarmuka aktif${c.reset}`);
  log(`  ${c.cyan}npm run web${c.reset}      ${c.dim}— pastikan Web Workbench berjalan${c.reset}`);
  log(`  ${c.cyan}npm run web:stop${c.reset} ${c.dim}— hentikan Web Workbench${c.reset}`);
  log(`  ${c.cyan}npm run plain${c.reset}    ${c.dim}— CLI sederhana${c.reset}`);
  log(`  ${c.cyan}npm run crew${c.reset}     ${c.dim}— Mode multi-agent${c.reset}`);
  log(`  ${c.cyan}node setup.js${c.reset}    ${c.dim}— Run this wizard again${c.reset}`);
  nl();
  divider();
  nl();
  await launchWeb(env);
}

// ─── Main ─────────────────────────────────────────────────────────
async function main() {
  clear();
  banner();

  const env = loadEnv();

  const arg = process.argv[2];

  const MENU = {
    '1': { label: 'Identitas (name agent & user)',     fn: () => setupIdentity(env) },
    '2': { label: 'AI provider & API Key',             fn: async () => { const p = await setupProvider(env); saveEnv(env); return p; } },
    '3': { label: 'model per Crew agent',              fn: async () => {
      const primary = PROVIDERS.find(p => p.id === (env.AI_PROVIDER || 'groq')) || PROVIDERS[0];
      await setupCrewModels(env, primary);
    }},
    '4': { label: 'gateway (Telegram / WhatsApp)',     fn: () => setupGateway(env) },
    '5': { label: 'full Setup (all steps)',        fn: null },
    '6': { label: 'Mode persetujuan',                  fn: () => setupApproval(env) },
    '7': { label: 'Antarmuka (TUI / Web / CLI)',        fn: () => setupInterface(env) },
  };

  const FLAG_MAP = {
    '--identity' : '1',
    '--provider' : '2',
    '--models'   : '3',
    '--gateway'  : '4',
    '--full'     : '5',
    '--approval' : '6',
    '--interface': '7',
  };

  let choice = FLAG_MAP[arg] || null;

  if (!choice) {
    const keys = Object.keys(MENU);
    const index = await select(
      `${c.cyan}${c.bold}Which setup section do you want?${c.reset}`,
      keys.map((key) => ({ label: MENU[key].label, hint: key })),
      { defaultIndex: 0 }
    );
    choice = keys[index] || null;
  }

  if (!MENU[choice]) {
    bad('invalid choice.');
    rl.close();
    process.exit(1);
  }

  if (choice === '5') {
    await installDeps();
    await setupIdentity(env);
    const primary = await setupProvider(env);
    await setupCrewModels(env, primary);
    await setupGateway(env);
    await setupApproval(env);
    await setupInterface(env);
    await showSummary(env, primary);
  } else {
    console.log(`\n  ${c.cyan}${c.bold}Setup: ${MENU[choice].label}${c.reset}\n`);
    await MENU[choice].fn();
    saveEnv(env);
    ok('.env saved');
    nl();
    log(`${c.green}Done! Restart Exelyn Babu to apply the changes.${c.reset}`);
    nl();
    await launchWeb(env);
  }

  rl.close();
  process.exit(0);
}

main().catch(err => {
  bad(`error: ${err.message}`);
  process.exit(1);
});
