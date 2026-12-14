'use strict';

const fs = require('fs');
const path = require('path');

let runtime = null;

function executablePath() {
  if (process.env.EXELYN_CHROMIUM) return process.env.EXELYN_CHROMIUM;
  const candidates = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];
  return candidates.find((file) => fs.existsSync(file)) || undefined;
}

async function ensure(options = {}) {
  if (runtime) return runtime;
  let chromium;
  try {
    ({ chromium } = require('playwright-core'));
  } catch {
    throw new Error('playwright-core is not installed. Run npm install playwright-core.');
  }
  const browser = await chromium.launch({
    headless: options.headless !== false,
    executablePath: executablePath(),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({
    viewport: { width: Number(options.width) || 1280, height: Number(options.height) || 800 },
    locale: 'en-US',
  });
  const page = await context.newPage();
  const consoleLogs = [];
  const network = [];
  page.on('console', (message) => consoleLogs.push({ type: message.type(), text: message.text(), url: message.location()?.url || '', ts: Date.now() }));
  page.on('request', (request) => network.push({ method: request.method(), url: request.url(), ts: Date.now() }));
  page.on('response', (response) => {
    const item = network.find((entry) => entry.url === response.url());
    if (item) item.status = response.status();
  });
  page.on('pageerror', (error) => consoleLogs.push({ type: 'pageerror', text: error.message, ts: Date.now() }));
  runtime = { browser, context, page, consoleLogs, network };
  return runtime;
}

function truncate(text, max = 12000) {
  const value = String(text == null ? '' : text);
  return value.length > max ? `${value.slice(0, max)}\n… (${value.length - max} karakter dipotong)` : value;
}

async function open(args = {}) {
  const url = String(args.url || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('URL must http/https.');
  const session = await ensure(args);
  await session.page.goto(url, { waitUntil: 'domcontentloaded', timeout: Number(args.timeout) || 30000 });
  return snapshot({ max: args.max });
}

async function snapshot(args = {}) {
  const session = await ensure();
  const page = session.page;
  const title = await page.title();
  const text = await page.locator('body').innerText({ timeout: 5000 }).catch(() => '');
  const interactive = await page.locator('a,button,input,textarea,select,[role=button],[contenteditable=true]').evaluateAll((nodes) => nodes.slice(0, 120).map((node) => {
    const tag = node.tagName.toLowerCase();
    const label = node.getAttribute('aria-label') || node.getAttribute('placeholder') || node.innerText || node.value || '';
    return `${tag}${node.id ? `#${node.id}` : ''}${node.name ? `[name=${node.name}]` : ''} ${String(label).replace(/\s+/g, ' ').trim().slice(0, 100)}`;
  })).catch(() => []);
  return {
    url: page.url(),
    title,
    text: truncate(text, Number(args.max) || 12000),
    interactive,
  };
}

async function click(args = {}) {
  const session = await ensure();
  const target = String(args.selector || args.text || '').trim();
  if (!target) throw new Error('selector or text wajib diisi.');
  const locator = args.selector ? session.page.locator(args.selector).first() : session.page.getByText(target, { exact: Boolean(args.exact) }).first();
  await locator.click({ timeout: Number(args.timeout) || 10000 });
  return `Click: ${target}\n${JSON.stringify(await snapshot({ max: 4000 }), null, 2)}`;
}

async function type(args = {}) {
  const session = await ensure();
  const target = String(args.selector || '').trim();
  if (!target) throw new Error('selector wajib diisi.');
  const locator = session.page.locator(target).first();
  if (args.clear !== false) await locator.fill('');
  await locator.fill(String(args.text == null ? '' : args.text));
  if (args.enter) await locator.press('Enter');
  return `input: ${target} (${String(args.text || '').length} karakter)`;
}

async function press(args = {}) {
  const session = await ensure();
  const key = String(args.key || 'Enter');
  await session.page.keyboard.press(key);
  return `Key: ${key}`;
}

async function wait(args = {}) {
  const session = await ensure();
  if (args.selector) await session.page.waitForSelector(args.selector, { timeout: Number(args.timeout) || 10000 });
  else await session.page.waitForTimeout(Math.max(0, Number(args.ms) || 1000));
  return 'OK';
}

async function screenshot(args = {}) {
  const session = await ensure();
  const target = path.resolve(String(args.path || `memory/screenshots/browser-${Date.now()}.png`));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  await session.page.screenshot({ path: target, fullPage: Boolean(args.full_page) });
  return `screenshot: ${target}`;
}

async function consoleLogs(args = {}) {
  const session = await ensure();
  const limit = Math.max(1, Math.min(200, Number(args.limit) || 50));
  return session.consoleLogs.slice(-limit);
}

async function networkLog(args = {}) {
  const session = await ensure();
  const limit = Math.max(1, Math.min(300, Number(args.limit) || 80));
  return session.network.slice(-limit);
}

async function assert(args = {}) {
  const session = await ensure();
  const selector = String(args.selector || '').trim();
  if (!selector) throw new Error('selector wajib diisi.');
  const count = await session.page.locator(selector).count();
  const expected = args.count == null ? null : Number(args.count);
  const ok = expected == null ? count > 0 : count === expected;
  if (!ok) throw new Error(`Assertion failed: ${selector} count=${count} expected=${expected == null ? '>0' : expected}`);
  return `Assert OK: ${selector} count=${count}`;
}

async function close() {
  if (!runtime) return 'browser is not active.';
  await runtime.browser.close();
  runtime = null;
  return 'browser closed.';
}

module.exports = { ensure, open, snapshot, click, type, press, wait, screenshot, consoleLogs, networkLog, assert, close };
