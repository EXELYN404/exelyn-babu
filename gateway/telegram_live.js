'use strict';

const DEFAULT_THROTTLE_MS = 1300;
const DEFAULT_MAX_CHARS = 3800;
const HARD_LIMIT = 4096;
const MAX_ACTIVITY = 8;
const MAX_TOOL_OUTPUTS = 2;

const TOOL_PATTERNS = [
  { pattern: /^(read_file|read_files|read_text|cat_file|view_file|list_dir|list_files|glob|grep|search_files|code_search)$/i, icon: '🔍', label: 'Membaca file...', lang: '' },
  { pattern: /^(run_command|run_script|bash|shell|exec|execute|terminal|run_tests|npm_test)$/i, icon: '⚙️', label: 'Menjalankan command...', lang: 'bash' },
  { pattern: /^(write_file|edit_file|append_file|prepend_file|replace_in_files|write_json|apply_patch)$/i, icon: '✍️', label: 'Menulis code...', lang: '' },
  { pattern: /^(web_search|fetch_url|browse|browser|http_get|http_request)$/i, icon: '🌐', label: 'Mengakses web...', lang: '' },
  { pattern: /^(delegate|kanban|job|cron|batch)/i, icon: '🧩', label: 'Menjalankan subagent...', lang: '' },
  { pattern: /^(memory|skill|todo)/i, icon: '🧠', label: 'Memperbarui konteks...', lang: '' },
];

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function stripAnsi(value) {
  return String(value == null ? '' : value).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}

function splitText(text, size) {
  const source = String(text == null ? '' : text);
  const limit = Math.max(80, Number(size) || 1000);
  const chunks = [];
  let rest = source;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut < Math.floor(limit * 0.5)) cut = limit;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function splitEscaped(value, size) {
  const source = String(value == null ? '' : value);
  const limit = Math.max(80, Number(size) || 1000);
  const chunks = [];
  let start = 0;
  while (source.length - start > limit) {
    let end = start + limit;
    const amp = source.lastIndexOf('&', end);
    if (amp >= start) {
      const semi = source.indexOf(';', amp);
      if (semi === -1 || semi >= end) end = amp;
    }
    const newline = source.lastIndexOf('\n', end);
    if (newline > start + Math.floor(limit * 0.5)) end = newline;
    if (end <= start) end = start + limit;
    chunks.push(source.slice(start, end));
    start = end;
    if (source[start] === '\n') start++;
  }
  if (start < source.length) chunks.push(source.slice(start));
  return chunks;
}

function toolInfo(name) {
  const value = String(name || 'tool');
  const match = TOOL_PATTERNS.find((item) => item.pattern.test(value));
  if (match) return { ...match, name: value };
  return { icon: '🔧', label: `Menjalankan ${value}...`, lang: '', name: value };
}

function renderInlineEscaped(value) {
  let out = String(value == null ? '' : value);
  const code = [];
  out = out.replace(/`([^`\n]+)`/g, (_, codeText) => {
    code.push(`<code>${codeText}</code>`);
    return `\u0000${code.length - 1}\u0000`;
  });
  out = out.replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>');
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  out = out.replace(/\u0000(\d+)\u0000/g, (_, index) => code[Number(index)] || '');
  return out;
}

function renderInline(text) {
  return renderInlineEscaped(escapeHtml(text));
}

function renderCodeBlocks(code, lang, maxChars) {
  const body = stripAnsi(code).replace(/\s+$/, '');
  if (!body) return [];
  const language = /^[A-Za-z0-9_+.-]+$/.test(String(lang || '')) ? String(lang) : '';
  const cls = language ? ` class="language-${escapeAttr(language)}"` : '';
  return splitEscaped(escapeHtml(body), Math.max(160, maxChars - 120)).map((chunk) => (
    `<pre><code${cls}>${chunk}</code></pre>`
  ));
}

function renderMarkdownBlocks(text, maxChars) {
  const source = String(text == null ? '' : text).replace(/\r\n?/g, '\n').trim();
  if (!source) return [];
  const blocks = [];
  let paragraph = [];
  let fence = null;
  const flush = () => {
    if (!paragraph.length) return;
    const raw = paragraph.join('\n').trim();
    paragraph = [];
    if (!raw) return;
    for (const chunk of splitEscaped(escapeHtml(raw), Math.max(200, maxChars - 220))) {
      blocks.push(renderInlineEscaped(chunk));
    }
  };
  for (const line of source.split('\n')) {
    const match = line.match(/^```([A-Za-z0-9_+.-]*)\s*$/);
    if (match) {
      if (fence) {
        blocks.push(...renderCodeBlocks(fence.lines.join('\n'), fence.lang, maxChars));
        fence = null;
      } else {
        flush();
        fence = { lang: match[1], lines: [] };
      }
      continue;
    }
    if (fence) fence.lines.push(line);
    else paragraph.push(line);
  }
  if (fence) blocks.push(...renderCodeBlocks(fence.lines.join('\n'), fence.lang, maxChars));
  flush();
  return blocks;
}

function packBlocks(blocks, maxChars) {
  const limit = Math.max(500, Number(maxChars) || DEFAULT_MAX_CHARS);
  const pages = [];
  let current = '';
  for (const raw of blocks) {
    const block = String(raw == null ? '' : raw).trim();
    if (!block) continue;
    if (current && current.length + 2 + block.length > limit) {
      pages.push(current);
      current = block;
    } else {
      current = current ? `${current}\n\n${block}` : block;
    }
  }
  if (current) pages.push(current);
  return pages.length ? pages : [''];
}

function isNotModified(err) {
  const text = String(err?.description || err?.message || err || '').toLowerCase();
  return text.includes('message is not modified');
}

function renderThinkingBlocks(text, maxChars) {
  const body = String(text == null ? '' : text).trim();
  if (!body) return [];
  return splitEscaped(escapeHtml(body), Math.max(200, maxChars - 160)).map((chunk) => (
    `<blockquote expandable>🧠 <b>Thinking</b>\n${chunk}</blockquote>`
  ));
}

function renderActivityBlocks(lines, maxChars) {
  if (!Array.isArray(lines) || !lines.length) return [];
  const blocks = [];
  let current = '<b>⚙️ Aktivitas</b>';
  for (const line of lines) {
    const raw = String(line == null ? '' : line).replace(/\s+/g, ' ').trim().slice(0, 300);
    for (const chunk of splitEscaped(escapeHtml(raw), Math.max(120, maxChars - 100))) {
      const item = `• ${chunk}`;
      if (current.length + 1 + item.length > maxChars) {
        blocks.push(current);
        current = item;
      } else {
        current += `\n${item}`;
      }
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

class TelegramLiveStream {
  constructor(options = {}) {
    const telegram = options.telegram;
    if (!telegram || typeof telegram.sendMessage !== 'function') {
      throw new Error('TelegramLiveStream membutuhkan telegram.sendMessage.');
    }
    this.telegram = telegram;
    this.chatId = options.chatId;
    this.replyToMessageId = options.replyToMessageId || null;
    this.throttleMs = Math.max(20, Number(options.throttleMs) || DEFAULT_THROTTLE_MS);
    this.maxChars = Math.max(500, Math.min(Number(options.maxChars) || DEFAULT_MAX_CHARS, DEFAULT_MAX_CHARS, HARD_LIMIT - 120));
    this.logger = options.logger || console;
    this._setTimer = options.setTimeout || setTimeout;
    this._clearTimer = options.clearTimeout || clearTimeout;

    this._messages = [];
    this._status = '⏳ Memulai...';
    this._phase = 'Menyiapkan agent...';
    this._thinking = '';
    this._activity = [];
    this._toolOutputs = [];
    this._answer = '';
    this._final = false;
    this._started = false;
    this._closed = false;
    this._timer = null;
    this._flushInFlight = null;
    this._cooldownUntil = 0;
  }

  async start() {
    if (this._started) return this;
    this._started = true;
    const text = this._renderPages()[0] || this._renderHeader();
    const message = await this.telegram.sendMessage(this.chatId, text, this._sendOptions(true));
    if (message && message.message_id != null) this._messages.push({ id: message.message_id, text });
    this._schedule();
    return this;
  }

  handleEvent(event) {
    if (!event || !event.type || this._closed) return;
    const type = event.type;
    if (type === 'start') {
      this._status = event.direct ? '✍️ Menjawab...' : '🧠 Merencanakan...';
      this._phase = event.direct ? 'Menjawab directly' : `Menyusun rencana · maks ${event.maxSteps || '?'} langkah`;
      return;
    }
    if (type === 'plan') {
      const steps = Array.isArray(event.steps) ? event.steps.filter(Boolean).slice(0, 6) : [];
      this._activity.push(`🗺️ Rencana${steps.length ? `: ${steps.join(' → ')}` : ''}`);
      this._trimActivity();
      this._phase = 'Rencana tersusun';
      return;
    }
    if (type === 'thinking' || type === 'thought') {
      const text = String(event.text || '').trim();
      if (!text) return;
      if (text.length < 160 && /^(Menganalisis|Memeriksa|Meninjau|Menyiapkan|Merencanakan)\b/i.test(text)) {
        this._phase = text;
      } else {
        this._appendThinking(text);
        this._phase = '🧠 Berpikir...';
      }
      return;
    }
    if (type === 'reflection') {
      this._appendThinking(String(event.text || ''));
      return;
    }
    if (type === 'tool_start') {
      const info = toolInfo(event.tool);
      this._phase = info.label;
      this._activity.push(`${info.icon} ${info.label}${event.tool ? ` (${event.tool})` : ''}`);
      this._trimActivity();
      return;
    }
    if (type === 'tool_output') {
      const chunk = stripAnsi(event.chunk || '');
      if (!chunk) return;
      this._appendToolOutput(event.id, event.tool, chunk);
      this._phase = `${toolInfo(event.tool).icon} Menerima output...`;
      return;
    }
    if (type === 'tool_result') {
      const info = toolInfo(event.tool);
      this._activity.push(`${event.ok === false ? '❌' : '✅'} ${event.tool || 'tool'} completed`);
      this._trimActivity();
      if (!this._toolOutputs.some((item) => item.id === event.id) && event.result) {
        this._appendToolOutput(event.id, event.tool, String(event.result));
      }
      this._phase = `${info.icon} ${info.label}`;
      return;
    }
    if (type === 'assistant_reset') {
      this._answer = '';
      this._final = false;
      this._phase = '✍️ Menulis jawaban...';
      return;
    }
    if (type === 'final') {
      const text = String(event.text || '').trim();
      if (text) this._answer = text;
      this._final = true;
      this._status = '✅ completed';
      this._phase = 'Jawaban final siap';
      return;
    }
    if (type === 'blocked') {
      this._status = '⚠️ stop';
      this._phase = String(event.reason || event.message || 'agent melaporkan blocker').slice(0, 300);
      this._activity.push(`⚠️ ${this._phase}`);
      this._trimActivity();
      return;
    }
    if (type === 'guardrail') {
      const message = String(event.message || '').trim();
      if (message) {
        this._activity.push(`⚠️ ${message}`);
        this._trimActivity();
        this._phase = message.slice(0, 200);
      }
      return;
    }
    if (type === 'verification') {
      this._activity.push(`${event.ok === false ? '❌' : '✅'} Verification ${event.ok === false ? 'failed' : 'passed'}`);
      this._trimActivity();
      return;
    }
    if (type === 'diagnostics') {
      this._activity.push(`${event.ok === false ? '⚠️' : '✓'} Diagnostik ${event.file || ''}`.trim());
      this._trimActivity();
      return;
    }
    if (type === 'judge' || type === 'critic') {
      this._activity.push(`${event.ok === false ? '⚠️' : '✓'} ${type} ${event.ok === false ? 'menolak' : 'lolos'}`);
      this._trimActivity();
      return;
    }
    if (type === 'condensation' || type === 'background_review' || type === 'todo' || type === 'recovery') {
      this._activity.push(`· ${type.replace(/_/g, ' ')}`);
      this._trimActivity();
    }
  }

  onToken(token) {
    if (this._closed || this._final || !token) return;
    this._answer += String(token);
    this._phase = '✍️ Menulis jawaban...';
  }

  async flush() {
    if (!this._started) return;
    if (this._flushInFlight) await this._flushInFlight.catch(() => {});
    this._flushInFlight = this._flushNow(false).finally(() => { this._flushInFlight = null; });
    await this._flushInFlight;
  }

  async finish(options = {}) {
    if (this._closed) return;
    this._closed = true;
    if (this._timer) {
      this._clearTimer(this._timer);
      this._timer = null;
    }
    if (typeof options.text === 'string' && options.text.trim()) {
      this._answer = options.text.trim();
      this._final = true;
    }
    this._status = options.success === false ? '⚠️ failed' : '✅ completed';
    this._phase = options.success === false ? 'Terjadi error' : 'Jawaban final';
    if (this._flushInFlight) await this._flushInFlight.catch(() => {});
    await this._flushNow(true);
  }

  stop() {
    this._closed = true;
    if (this._timer) {
      this._clearTimer(this._timer);
      this._timer = null;
    }
  }

  _appendThinking(text) {
    const value = String(text || '').trim();
    if (!value) return;
    this._thinking = this._thinking ? `${this._thinking}\n\n${value}` : value;
  }

  _appendToolOutput(id, tool, chunk) {
    const key = id == null ? `tool:${tool || 'tool'}` : String(id);
    let item = this._toolOutputs.find((entry) => entry.id === key);
    if (!item) {
      item = { id: key, tool: tool || 'tool', text: '' };
      this._toolOutputs.push(item);
      if (this._toolOutputs.length > MAX_TOOL_OUTPUTS) this._toolOutputs.shift();
    }
    item.text += String(chunk || '');
    if (item.text.length > 12000) item.text = item.text.slice(-12000);
  }

  _trimActivity() {
    if (this._activity.length > MAX_ACTIVITY) this._activity.splice(0, this._activity.length - MAX_ACTIVITY);
  }

  _sendOptions(reply) {
    const options = { parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
    if (reply && this.replyToMessageId) options.reply_parameters = { message_id: this.replyToMessageId };
    return options;
  }

  _renderHeader() {
    return `<b>${escapeHtml(this._status)}</b>${this._phase ? `\n<i>${escapeHtml(this._phase)}</i>` : ''}`;
  }

  _renderPages() {
    const blocks = [this._renderHeader()];
    blocks.push(...renderThinkingBlocks(this._thinking, this.maxChars));
    blocks.push(...renderActivityBlocks(this._activity, this.maxChars));
    for (const item of this._toolOutputs) {
      const info = toolInfo(item.tool);
      const body = stripAnsi(item.text).replace(/\s+$/, '');
      if (!body) continue;
      for (const chunk of splitEscaped(escapeHtml(body), Math.max(200, this.maxChars - 220))) {
        const cls = info.lang ? ` class="language-${escapeAttr(info.lang)}"` : '';
        blocks.push(`<b>${info.icon} ${escapeHtml(info.label)}</b>\n<pre><code${cls}>${chunk}</code></pre>`);
      }
    }
    const answerBlocks = renderMarkdownBlocks(this._answer, this.maxChars);
    if (answerBlocks.length) blocks.push(`<b>✍️ Jawaban</b>`, ...answerBlocks);
    return packBlocks(blocks, this.maxChars);
  }

  async _flushNow(final) {
    if (this._closed && !final) return;
    const pages = this._renderPages();
    for (let index = 0; index < pages.length; index++) {
      const text = pages[index];
      const existing = this._messages[index];
      if (existing) {
        if (existing.text === text) continue;
        try {
          await this.telegram.editMessageText(this.chatId, existing.id, undefined, text, this._sendOptions(false));
          existing.text = text;
        } catch (err) {
          if (isNotModified(err)) {
            existing.text = text;
          } else {
            this._handleError(err);
          }
        }
        continue;
      }
      try {
        const message = await this.telegram.sendMessage(this.chatId, text, this._sendOptions(false));
        if (message && message.message_id != null) this._messages.push({ id: message.message_id, text });
      } catch (err) {
        this._handleError(err);
        break;
      }
    }
  }

  _handleError(err) {
    const retryAfter = Number(err?.parameters?.retry_after || err?.response?.parameters?.retry_after || 0);
    if (retryAfter > 0) this._cooldownUntil = Date.now() + retryAfter * 1000;
    const message = String(err?.description || err?.message || err || 'unknown error');
    if (!isNotModified(err)) this.logger.warn?.(`[telegram-live] ${message}`);
  }

  _schedule() {
    if (this._closed || this._timer) return;
    const delay = Math.max(this.throttleMs, this._cooldownUntil - Date.now());
    this._timer = this._setTimer(async () => {
      this._timer = null;
      if (this._closed) return;
      try {
        this._flushInFlight = this._flushNow(false).finally(() => { this._flushInFlight = null; });
        await this._flushInFlight;
      } catch (err) {
        this._handleError(err);
      }
      this._schedule();
    }, delay);
    if (this._timer && typeof this._timer.unref === 'function') this._timer.unref();
  }
}

module.exports = {
  TelegramLiveStream,
  escapeHtml,
  renderInline,
  renderMarkdownBlocks,
  packBlocks,
  splitText,
  splitEscaped,
  toolInfo,
};
