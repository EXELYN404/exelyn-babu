'use strict';

const { parseHTML } = require('linkedom');

const DEFAULT_TIMEOUT = 15000;
const MAX_REDIRECTS = 5;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_TEXT = 6000;
const MAX_ELEMENTS = 300;
const MAX_HISTORY = 50;
const MAX_COOKIES = 200;
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

const BLOCK_TAGS = new Set(['address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'header', 'main', 'nav', 'ol', 'section', 'table', 'ul']);
const NOISE_TAGS = new Set(['script', 'style', 'noscript', 'svg', 'template', 'canvas']);

function cleanText(value, max = 1000) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function truncate(value, max) {
  const text = String(value == null ? '' : value);
  return text.length > max ? `${text.slice(0, max - 3)}…` : text;
}

function normalizeUrl(value, base) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) throw new Error('URL is required.');
  const url = new URL(raw, base);
  if (!/^https?:$/.test(url.protocol)) throw new Error('URL must use http or https.');
  return url.href;
}

function elementId(value) {
  const id = String(value == null ? '' : value).replace(/[\[\]]/g, '').trim();
  if (!/^\d+$/.test(id)) throw new Error(`Invalid element id: ${value}`);
  return Number(id);
}

function isHidden(element) {
  let node = element;
  while (node && node.nodeType === 1) {
    if (node.hasAttribute('hidden')) return true;
    if (String(node.getAttribute('aria-hidden') || '').toLowerCase() === 'true') return true;
    const style = String(node.getAttribute('style') || '').toLowerCase();
    if (/(?:^|;)\s*display\s*:\s*none\b/.test(style) || /(?:^|;)\s*visibility\s*:\s*hidden\b/.test(style)) return true;
    node = node.parentElement;
  }
  return false;
}

function roleFor(tag, type) {
  if (tag === 'a') return 'link';
  if (tag === 'button') return 'button';
  if (tag === 'select') return 'combobox';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'input') {
    if (type === 'submit' || type === 'button' || type === 'reset' || type === 'image') return 'button';
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'search') return 'searchbox';
    return 'textbox';
  }
  return tag;
}

function elementText(element, tag, type) {
  const label = element.getAttribute('aria-label')
    || element.getAttribute('placeholder')
    || element.getAttribute('alt')
    || element.getAttribute('title');
  if (label) return cleanText(label, 140);
  if (tag === 'input' && (type === 'submit' || type === 'button' || type === 'reset')) {
    return cleanText(element.getAttribute('value') || type, 140);
  }
  const text = element.textContent || element.getAttribute('value') || element.getAttribute('name') || element.getAttribute('id');
  return cleanText(text, 140);
}

function optionList(select) {
  return Array.from(select.querySelectorAll('option')).slice(0, 40).map((option) => ({
    value: option.getAttribute('value') == null ? cleanText(option.textContent, 120) : option.getAttribute('value'),
    label: cleanText(option.textContent, 120),
    selected: option.hasAttribute('selected'),
  }));
}

function markdownFromNode(node) {
  if (!node) return '';
  if (node.nodeType === 3) return String(node.nodeValue || '').replace(/\s+/g, ' ');
  if (node.nodeType === 9) return Array.from(node.childNodes || []).map(markdownFromNode).join('');
  if (node.nodeType !== 1) return '';
  const tag = String(node.tagName || '').toLowerCase();
  if (NOISE_TAGS.has(tag)) return '';
  const inner = Array.from(node.childNodes || []).map(markdownFromNode).join('');
  if (/^h[1-6]$/.test(tag)) {
    const text = cleanText(inner, 300);
    return text ? `\n\n${'#'.repeat(Number(tag[1]))} ${text}\n\n` : '';
  }
  if (tag === 'p') return inner.trim() ? `\n\n${inner.trim()}\n\n` : '';
  if (tag === 'li') return inner.trim() ? `\n- ${inner.trim()}` : '';
  if (tag === 'br') return '\n';
  if (tag === 'a') {
    const href = node.getAttribute('href');
    const text = cleanText(inner, 240);
    if (text) return text;
    return href ? `[link](${href})` : '';
  }
  if (tag === 'img') return node.getAttribute('alt') ? `[image: ${cleanText(node.getAttribute('alt'), 120)}]` : '';
  if (tag === 'pre' || tag === 'code') return inner;
  if (tag === 'ul' || tag === 'ol' || BLOCK_TAGS.has(tag)) return `\n${inner}\n`;
  return inner;
}

function readableText(document) {
  const main = document.querySelector('article, main, [role="main"], #content, #main, .content, .post') || document.body || document.documentElement;
  const render = (node) => markdownFromNode(node)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  let text = render(main);
  if (!text || !document.body || document.body.children.length === 0) text = render(document);
  if (!text) text = cleanText(main && main.textContent, MAX_TEXT);
  return truncate(text, MAX_TEXT);
}

function cookieMatches(cookie, url) {
  if (cookie.secure && url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  if (host !== cookie.domain && !host.endsWith(`.${cookie.domain}`)) return false;
  const path = url.pathname || '/';
  if (path === cookie.path) return true;
  if (!path.startsWith(cookie.path)) return false;
  return cookie.path.endsWith('/') || path.charAt(cookie.path.length) === '/';
}

function parseSetCookie(header, url) {
  const first = String(header || '').split(';')[0];
  const eq = first.indexOf('=');
  if (eq <= 0) return null;
  const name = first.slice(0, eq).trim();
  const value = first.slice(eq + 1).trim();
  if (!name) return null;
  const attrs = {};
  for (const part of String(header).split(';').slice(1)) {
    const index = part.indexOf('=');
    const key = (index === -1 ? part : part.slice(0, index)).trim().toLowerCase();
    const val = index === -1 ? '' : part.slice(index + 1).trim();
    if (key) attrs[key] = val;
  }
  const domain = String(attrs.domain || url.hostname).replace(/^\./, '').toLowerCase();
  const path = attrs.path && attrs.path.startsWith('/') ? attrs.path : '/';
  let expires = null;
  if (attrs['max-age'] != null) expires = Date.now() + Number(attrs['max-age']) * 1000;
  else if (attrs.expires) expires = Date.parse(attrs.expires);
  if (!Number.isFinite(expires)) expires = null;
  return { name, value, domain, path, secure: Object.prototype.hasOwnProperty.call(attrs, 'secure'), expires };
}

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }

  setFrom(headers, url) {
    const list = typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : String(headers.get('set-cookie') || '').split(/,(?=[^;,\s]+=)/);
    for (const header of list) {
      const cookie = parseSetCookie(header, url);
      if (!cookie) continue;
      const key = `${cookie.domain}|${cookie.path}|${cookie.name}`;
      if (cookie.expires != null && cookie.expires <= Date.now()) this.cookies.delete(key);
      else this.cookies.set(key, cookie);
    }
    if (this.cookies.size > MAX_COOKIES) {
      for (const key of Array.from(this.cookies.keys()).slice(0, this.cookies.size - MAX_COOKIES)) this.cookies.delete(key);
    }
  }

  header(url) {
    const values = [];
    for (const cookie of this.cookies.values()) {
      if (!cookieMatches(cookie, url)) continue;
      if (cookie.expires != null && cookie.expires <= Date.now()) continue;
      values.push(cookie);
    }
    values.sort((a, b) => b.path.length - a.path.length);
    return values.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
  }

  clear() {
    this.cookies.clear();
  }
}

async function readCapped(response, max) {
  if (!response.body || typeof response.body.getReader !== 'function') return truncate(await response.text(), max);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  try {
    while (size < max) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      const remaining = max - size;
      text += chunk.slice(0, remaining);
      size += chunk.length;
      if (chunk.length > remaining) break;
    }
    text += decoder.decode();
  } finally {
    try { await reader.cancel(); } catch {}
  }
  return truncate(text, max);
}

class LightweightBrowser {
  constructor(options = {}) {
    this.timeout = Number(options.timeout) || DEFAULT_TIMEOUT;
    this.userAgent = options.userAgent || DESKTOP_UA;
    this.cookies = new CookieJar();
    this.history = [];
    this.url = null;
    this.title = '';
    this.document = null;
    this.elements = [];
    this.elementMap = new Map();
    this.textSummary = '';
  }

  _headers(url, extra = {}) {
    const headers = {
      'User-Agent': this.userAgent,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5',
      'Accept-Language': 'en-US,en;q=0.9',
      ...extra,
    };
    const cookie = this.cookies.header(url);
    if (cookie) headers.Cookie = cookie;
    return headers;
  }

  async _request(input, options = {}) {
    let current = new URL(input);
    let method = String(options.method || 'GET').toUpperCase();
    let body = options.body;
    let headers = { ...(options.headers || {}) };
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      let response;
      try {
        response = await fetch(current, {
          method,
          body,
          headers: this._headers(current, headers),
          redirect: 'manual',
          signal: AbortSignal.timeout(this.timeout),
        });
      } catch (error) {
        if (error && error.name === 'TimeoutError') throw new Error(`Request timed out after ${this.timeout}ms: ${current.href}`, { cause: error });
        throw new Error(`Fetch failed for ${current.href}: ${error.message}`, { cause: error });
      }
      this.cookies.setFrom(response.headers, current);
      const status = Number(response.status);
      if (status >= 300 && status < 400 && response.headers.get('location')) {
        const next = normalizeUrl(response.headers.get('location'), current.href);
        if (response.body) await response.body.cancel().catch(() => {});
        if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
          method = 'GET';
          body = undefined;
          headers = Object.fromEntries(Object.entries(headers).filter(([key]) => !/^content-(?:type|length)$/i.test(key)));
        }
        current = new URL(next);
        continue;
      }
      return { response, url: current.href };
    }
    throw new Error(`Too many redirects (${MAX_REDIRECTS})`);
  }

  _index(document, baseUrl) {
    this.elements = [];
    this.elementMap = new Map();
    const nodes = Array.from(document.querySelectorAll('a[href], button, input, textarea, select'));
    let nextId = 1;
    for (const element of nodes) {
      if (nextId > MAX_ELEMENTS) break;
      const tag = String(element.tagName || '').toLowerCase();
      const type = String(element.getAttribute('type') || '').toLowerCase();
      if (tag === 'input' && type === 'hidden') continue;
      if (isHidden(element)) continue;
      let href = null;
      if (tag === 'a') {
        const raw = element.getAttribute('href');
        if (!raw || /^\s*javascript:/i.test(raw)) continue;
        try {
          const parsed = new URL(raw, baseUrl);
          if (!/^https?:$/.test(parsed.protocol)) continue;
          href = parsed.href;
        } catch { continue; }
      }
      const form = element.closest('form');
      let formAction = null;
      if (form) {
        try { formAction = normalizeUrl(form.getAttribute('action') || baseUrl, baseUrl); } catch {}
      }
      const id = nextId++;
      const record = {
        id,
        tag,
        role: String(element.getAttribute('role') || roleFor(tag, type)),
        text: elementText(element, tag, type),
        href,
        name: element.getAttribute('name') || null,
        type: type || null,
        value: tag === 'textarea' ? cleanText(element.textContent, 300) : (element.getAttribute('value') || ''),
        checked: tag === 'input' && (type === 'checkbox' || type === 'radio') ? element.hasAttribute('checked') : undefined,
        formAction,
        options: tag === 'select' ? optionList(element) : undefined,
        element,
        form,
      };
      this.elements.push(record);
      this.elementMap.set(id, record);
    }
  }

  _public(record) {
    return {
      id: record.id,
      tag: record.tag,
      role: record.role,
      text: record.text,
      href: record.href,
      name: record.name,
      type: record.type,
      value: record.value || undefined,
      checked: record.checked,
      formAction: record.formAction,
      options: record.options,
    };
  }

  _load(url, response, raw) {
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    if (contentType && !contentType.includes('html') && !contentType.includes('xml') && !contentType.includes('text/')) {
      this.url = url;
      this.title = '';
      this.document = null;
      this.elements = [];
      this.elementMap = new Map();
      this.textSummary = truncate(`[${contentType.split(';')[0]}] ${raw}`, MAX_TEXT);
      return this.snapshot(response.status);
    }
    const { document } = parseHTML(raw);
    for (const node of Array.from(document.querySelectorAll('script, style, noscript, svg, template, canvas'))) {
      if (node.parentNode) node.parentNode.removeChild(node);
    }
    this.document = document;
    this.url = url;
    const titleNode = document.querySelector('title');
    const heading = document.querySelector('h1');
    this.title = cleanText(document.title || (titleNode && titleNode.textContent) || (heading && heading.textContent), 200);
    this._index(document, url);
    this.textSummary = readableText(document);
    return this.snapshot(response.status);
  }

  snapshot(status) {
    if (!this.url) throw new Error('No page is open. Call browser_open first.');
    return {
      url: this.url,
      title: this.title,
      textSummary: this.textSummary,
      interactiveElements: this.elements.map((record) => this._public(record)),
      status: status == null ? undefined : Number(status),
      historyLength: this.history.length,
    };
  }

  async _navigate(url, options = {}) {
    const previous = this.url;
    const { response, url: finalUrl } = await this._request(url, options);
    const raw = await readCapped(response, MAX_HTML_BYTES);
    const result = this._load(finalUrl, response, raw);
    if (options.history !== false && previous) {
      this.history.push(previous);
      if (this.history.length > MAX_HISTORY) this.history.splice(0, this.history.length - MAX_HISTORY);
    }
    result.historyLength = this.history.length;
    return result;
  }

  async open(input = {}) {
    const args = typeof input === 'string' ? { url: input } : (input || {});
    const url = normalizeUrl(args.url, this.url || undefined);
    if (args.mobile) this.userAgent = MOBILE_UA;
    return this._navigate(url, { history: args.history !== false });
  }

  async click(input = {}) {
    const args = typeof input === 'number' || typeof input === 'string' ? { elementId: input } : (input || {});
    const record = this.elementMap.get(elementId(args.elementId ?? args.id ?? args.index));
    if (!record) throw new Error(`Element [${args.elementId ?? args.id ?? args.index}] is not indexed on this page.`);
    const element = record.element;
    const anchor = record.tag === 'a' ? element : element.closest('a[href]');
    if (anchor && anchor.getAttribute('href') && !/^\s*javascript:/i.test(anchor.getAttribute('href'))) {
      const href = normalizeUrl(anchor.getAttribute('href'), this.url);
      if (href === this.url) return this.snapshot();
      return this._navigate(href);
    }
    const form = record.form || element.closest('form');
    if (!form) throw new Error(`Element [${record.id}] is not a link and has no form.`);
    const submits = record.tag === 'button'
      ? !record.type || record.type === 'submit'
      : record.tag === 'input' && (record.type === 'submit' || record.type === 'image');
    if (!submits) throw new Error(`Element [${record.id}] is not a submit control.`);
    return this._submitForm(form, record);
  }

  _formValues(form, submitRecord) {
    const values = [];
    for (const element of Array.from(form.querySelectorAll('input, textarea, select'))) {
      const tag = String(element.tagName || '').toLowerCase();
      const type = String(element.getAttribute('type') || '').toLowerCase();
      const name = element.getAttribute('name');
      if (!name || element.hasAttribute('disabled')) continue;
      if (tag === 'input') {
        if (['submit', 'button', 'reset', 'file', 'image'].includes(type)) continue;
        if ((type === 'checkbox' || type === 'radio') && !element.hasAttribute('checked') && !element.checked) continue;
        const value = element.getAttribute('value');
        values.push([name, value == null ? (type === 'checkbox' || type === 'radio' ? 'on' : '') : value]);
      } else if (tag === 'textarea') {
        values.push([name, element.textContent || '']);
      } else if (tag === 'select') {
        const options = Array.from(element.querySelectorAll('option'));
        const selected = options.find((option) => option.hasAttribute('selected') || option.selected) || options.find((option) => !option.hasAttribute('disabled'));
        if (selected) values.push([name, selected.getAttribute('value') == null ? cleanText(selected.textContent, 300) : selected.getAttribute('value')]);
      }
    }
    if (submitRecord && submitRecord.name) values.push([submitRecord.name, submitRecord.value || '']);
    return values;
  }

  async _submitForm(form, submitRecord) {
    const method = String(form.getAttribute('method') || 'GET').toUpperCase();
    const action = normalizeUrl(form.getAttribute('action') || this.url, this.url);
    const enctype = String(form.getAttribute('enctype') || 'application/x-www-form-urlencoded').toLowerCase();
    const values = this._formValues(form, submitRecord);
    if (method === 'GET') {
      const target = new URL(action);
      for (const [key, value] of values) target.searchParams.append(key, value);
      return this._navigate(target.href);
    }
    if (enctype.includes('multipart/form-data')) {
      const body = new FormData();
      for (const [key, value] of values) body.append(key, value);
      return this._navigate(action, { method: 'POST', body });
    }
    return this._navigate(action, {
      method: 'POST',
      body: new URLSearchParams(values).toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
  }

  _findField(key, form) {
    const raw = String(key == null ? '' : key).replace(/[\[\]]/g, '').trim();
    if (/^\d+$/.test(raw)) {
      const record = this.elementMap.get(Number(raw));
      if (record) return record;
    }
    const records = this.elements.filter((record) => record.name === key || record.name === raw);
    if (form) return records.find((record) => record.form === form) || records[0];
    return records[0];
  }

  _setField(record, value) {
    const element = record.element;
    const tag = record.tag;
    const type = record.type || '';
    if (tag === 'select') {
      const options = Array.from(element.querySelectorAll('option'));
      const target = String(value);
      let matched = false;
      for (const option of options) {
        const optionValue = option.getAttribute('value') == null ? cleanText(option.textContent, 300) : option.getAttribute('value');
        const on = optionValue === target || cleanText(option.textContent, 300) === target;
        if (on) { option.setAttribute('selected', ''); matched = true; }
        else option.removeAttribute('selected');
      }
      if (!matched) throw new Error(`Select [${record.id}] has no option "${target}".`);
      return;
    }
    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) {
      const on = value === true || value === 1 || /^(1|true|yes|on)$/i.test(String(value)) || String(value) === (element.getAttribute('value') || '');
      if (on) element.setAttribute('checked', '');
      else element.removeAttribute('checked');
      return;
    }
    if (tag === 'textarea') {
      element.textContent = String(value);
      return;
    }
    element.setAttribute('value', String(value));
  }

  async fillAndSubmit(inputs, submitElementId) {
    const args = inputs && typeof inputs === 'object' && !Array.isArray(inputs) ? inputs : {};
    const values = args.inputs && typeof args.inputs === 'object' ? args.inputs : args;
    const submitId = submitElementId ?? args.submitElementId ?? args.submit ?? args.submitId;
    let form = null;
    let submitRecord = null;
    if (submitId != null) {
      submitRecord = this.elementMap.get(elementId(submitId));
      if (!submitRecord) throw new Error(`Submit element [${submitId}] is not indexed.`);
      form = submitRecord.form || submitRecord.element.closest('form');
      if (!form) throw new Error(`Submit element [${submitId}] is not inside a form.`);
    }
    const fields = [];
    for (const [key, value] of Object.entries(values)) {
      const record = this._findField(key, form);
      if (!record) throw new Error(`Field "${key}" is not indexed on this page.`);
      if (!['input', 'textarea', 'select'].includes(record.tag)) throw new Error(`Element [${record.id}] is not a form field.`);
      const fieldForm = record.form || record.element.closest('form');
      if (!fieldForm) throw new Error(`Field "${key}" is not inside a form.`);
      if (!form) form = fieldForm;
      if (fieldForm !== form) throw new Error(`Field "${key}" belongs to a different form.`);
      this._setField(record, value);
      fields.push(record);
    }
    if (!form) throw new Error('No target form found. Provide inputs for a field inside a form.');
    return this._submitForm(form, submitRecord);
  }

  async back() {
    if (!this.history.length) throw new Error('No previous page in browser history.');
    const previous = this.history.pop();
    try {
      return await this._navigate(previous, { history: false });
    } catch (error) {
      this.history.push(previous);
      throw error;
    }
  }

  async navigate(input = {}) {
    const args = typeof input === 'string' ? { action: input } : (input || {});
    const action = String(args.action || 'back').toLowerCase();
    if (action === 'back') return this.back();
    if (action === 'reload' || action === 'goto') return this.open({ url: args.url || this.url, history: false });
    throw new Error(`Navigation action "${action}" is not supported by the lightweight browser.`);
  }

  close() {
    this.document = null;
    this.elements = [];
    this.elementMap = new Map();
    this.url = null;
    this.title = '';
    this.textSummary = '';
    this.history = [];
    this.cookies.clear();
    return 'Lightweight browser session closed.';
  }
}

function formatSnapshot(result) {
  if (!result) return 'No page.';
  const lines = [
    `# ${result.title || '(untitled)'}`,
    `URL: ${result.url}`,
    `Status: ${result.status == null ? 'ok' : result.status}`,
    `Interactive elements: ${result.interactiveElements.length}`,
  ];
  if (result.textSummary) lines.push('', 'Summary:', result.textSummary);
  lines.push('', 'Interactive elements:');
  for (const item of result.interactiveElements) {
    const label = item.text ? ` "${item.text}"` : '';
    const href = item.href ? ` -> ${item.href}` : '';
    const name = item.name ? ` name=${item.name}` : '';
    lines.push(`[${item.id}] ${item.tag}/${item.role}${label}${name}${href}`);
  }
  return lines.join('\n');
}

let shared = null;

function engine() {
  if (!shared) shared = new LightweightBrowser();
  return shared;
}

async function open(args) {
  return engine().open(args);
}

async function click(args) {
  return engine().click(args);
}

async function fillAndSubmit(inputs, submitElementId) {
  return engine().fillAndSubmit(inputs, submitElementId);
}

async function back() {
  return engine().back();
}

async function snapshot() {
  return engine().snapshot();
}

async function navigate(args) {
  return engine().navigate(args);
}

async function close() {
  return engine().close();
}

module.exports = {
  LightweightBrowser,
  CookieJar,
  open,
  click,
  fillAndSubmit,
  back,
  snapshot,
  navigate,
  close,
  formatSnapshot,
  DESKTOP_UA,
  MOBILE_UA,
};
