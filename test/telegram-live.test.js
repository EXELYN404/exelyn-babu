'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  TelegramLiveStream,
  escapeHtml,
  renderMarkdownBlocks,
  toolInfo,
} = require('../gateway/telegram_live');

function fakeTelegram(options = {}) {
  const sent = [];
  const edits = [];
  return {
    sent,
    edits,
    async sendMessage(chatId, text, extra) {
      sent.push({ chatId, text, extra });
      return { message_id: 100 + sent.length };
    },
    async editMessageText(chatId, messageId, inlineMessageId, text, extra) {
      edits.push({ chatId, messageId, text, extra });
      if (options.editError) throw options.editError;
      return true;
    },
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('escapeHtml escapes dynamic HTML and preserves valid tags', () => {
  assert.equal(escapeHtml('a < b && c > d'), 'a &lt; b &amp;&amp; c &gt; d');
  assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
});

test('markdown rendering turns fenced code into Telegram pre/code blocks', () => {
  const blocks = renderMarkdownBlocks('Hasil:\n```js\nconst x = 1 < 2 && 3 > 2;\n```\n**selesai** `ok`', 3800);
  const html = blocks.join('\n');
  assert.match(html, /<pre><code class="language-js">/);
  assert.match(html, /const x = 1 &lt; 2 &amp;&amp; 3 &gt; 2;/);
  assert.match(html, /<b>selesai<\/b>/);
  assert.match(html, /<code>ok<\/code>/);
});

test('toolInfo maps common tools to TUI-style status labels', () => {
  assert.equal(toolInfo('read_file').icon, '🔍');
  assert.equal(toolInfo('run_command').icon, '⚙️');
  assert.equal(toolInfo('write_file').icon, '✍️');
  assert.match(toolInfo('unknown_tool').label, /unknown_tool/);
});

test('stream sends an initial status and edits only after throttled changes', async () => {
  const telegram = fakeTelegram();
  const live = new TelegramLiveStream({
    telegram,
    chatId: 7,
    replyToMessageId: 3,
    throttleMs: 25,
    maxChars: 3800,
    logger: { warn() {} },
  });

  await live.start();
  assert.equal(telegram.sent.length, 1);
  assert.match(telegram.sent[0].text, /⏳ Memulai/);
  assert.equal(telegram.sent[0].extra.parse_mode, 'HTML');
  assert.equal(telegram.sent[0].extra.reply_parameters.message_id, 3);
  assert.equal(telegram.sent[0].extra.link_preview_options.is_disabled, true);

  await live.flush();
  assert.equal(telegram.edits.length, 0);

  live.handleEvent({ type: 'thinking', text: 'Membaca <file> & konteks.' });
  live.onToken('Jawaban `kode` <aman>.');
  await sleep(45);
  assert.equal(telegram.edits.length, 1);
  assert.match(telegram.edits[0].text, /<blockquote expandable>/);
  assert.match(telegram.edits[0].text, /Membaca &lt;file&gt; &amp; konteks\./);
  assert.match(telegram.edits[0].text, /Jawaban <code>kode<\/code> &lt;aman&gt;\./);

  const before = telegram.edits.length;
  await live.flush();
  assert.equal(telegram.edits.length, before);

  await live.finish({ text: '✅ final', success: true });
  assert.match(telegram.edits.at(-1).text, /✅ completed/);
  assert.match(telegram.edits.at(-1).text, /✅ final/);
  live.stop();
});

test('stream ignores Telegram message is not modified errors', async () => {
  const error = new Error('Bad Request: message is not modified');
  error.description = 'Bad Request: message is not modified: specified new message content and reply markup are exactly the same';
  const telegram = fakeTelegram({ editError: error });
  const live = new TelegramLiveStream({
    telegram,
    chatId: 1,
    throttleMs: 20,
    logger: { warn() {} },
  });

  await live.start();
  live.handleEvent({ type: 'start', maxSteps: 2 });
  await assert.doesNotReject(() => live.flush());
  await live.finish({ text: 'selesai', success: true });
});

test('stream paginates long content below the safe limit and sends new messages', async () => {
  const telegram = fakeTelegram();
  const live = new TelegramLiveStream({
    telegram,
    chatId: 1,
    throttleMs: 20,
    maxChars: 500,
    logger: { warn() {} },
  });

  await live.start();
  live.handleEvent({ type: 'thinking', text: 'A'.repeat(900) });
  live.handleEvent({ type: 'tool_output', id: 'tool-1', tool: 'run_command', chunk: '<x>'.repeat(300) });
  live.onToken('```js\n' + 'const value = 1;\n'.repeat(80) + '```');
  await live.finish({ text: 'Final <answer> & details', success: true });

  assert.ok(telegram.sent.length > 1);
  const all = telegram.sent.map((item) => item.text).concat(telegram.edits.map((item) => item.text));
  assert.ok(all.every((text) => text.length <= 500));
  assert.ok(all.some((text) => text.includes('<blockquote expandable>')));
  assert.ok(all.some((text) => text.includes('<pre><code')));
  assert.ok(all.some((text) => text.includes('&lt;answer&gt;')));
});
