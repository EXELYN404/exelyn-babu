'use strict';

const provider = require('../../provider/router');
const { buildSystemPrompt } = require('../system_prompt');
const { smartSearch, shouldBrowse } = require('../../utils/search_engine');
const { getHistory } = require('../chatter/history');
const { loadMemory } = require('../../utils/memory_engine');
const { redactSecrets } = require('../../utils/redact');
const { stripSystemPromptLeak } = require('../../utils/prompt_leak');

function isOpinionQuery(input) {
  return (
    /\b(menurut|pendapat|saran)\s+(lu|lo|kamu)\b/i.test(input) ||
    /\b(bagus|jelek|worth|berat|ringan)\s+(ga|gak|ngga)\b/i.test(input)
  );
}

function historyText() {
  try {
    const history = getHistory();
    if (history) return history;
  } catch {}
  const mem = loadMemory();
  return mem.short
    .slice(-6)
    .map((item) => `user: ${item.input}\nExelyn: ${String(item.output || '').slice(0, 300)}`)
    .join('\n');
}

function ragContext(input) {
  try {
    const rag = require('../../tools/rag');
    const chunks = rag.retrieve(input, 3);
    return chunks.length ? `INFO DARI DOKUMEN USER:\n${rag.formatContext(chunks)}\n` : '';
  } catch {
    return '';
  }
}

async function run(ctx) {
  const now = new Date();
  const waktu = now.toLocaleString('id-ID', { dateStyle: 'full', timeStyle: 'short' });
  const needsBrowse = ctx.shouldBrowse === true ? true : !isOpinionQuery(ctx.input) && shouldBrowse(ctx.input);
  let webContext = '';
  if (needsBrowse) {
    try {
      const result = await smartSearch(ctx.input, historyText());
      if (result.data?.hasPages) {
        webContext = `DATA WEB:\n${result.data.pages.map((page) => `--- ${page.title}\n${page.content}`).join('\n\n')}\n\nSNIPPETS:\n${result.data.snippets || ''}`;
      } else if (result.data?.snippets) {
        webContext = `SNIPPETS:\n${result.data.snippets}`;
      }
    } catch (err) {
      webContext = `CATATAN: pencarian web gagal (${redactSecrets(err.message)}). Jangan mengarang data web.`;
    }
  }

  const systemPrompt = buildSystemPrompt({
    role: 'chatter',
    tone: ctx.tone,
    mode: ctx.mode || 'chat',
    userName: process.env.USER_NAME || '',
    memoryRelevant: ctx.memoryRelevant,
    extra: `Waktu runtime: ${waktu}. ${needsBrowse ? 'Gunakan data web yang diberikan; sebut sumber yang dipakai.' : 'Tidak perlu browsing untuk pesan ini.'}`,
  });

  const prompt = `Percakapan terakhir:
${historyText() || '(kosong)'}

${ragContext(ctx.input)}${webContext ? `${webContext}\n` : ''}
User: ${ctx.input}
Balas sebagai Exelyn Babu (Exelyn Agent). Jawab langsung, natural, dan jangan memakai template sapaan.`;

  try {
    let output;
    if (ctx.stream && typeof ctx.onToken === 'function' && typeof provider.stream === 'function') {
      output = await provider.stream(prompt, { maxTokens: 900, role: 'chatter', systemPrompt }, ctx.onToken);
    } else {
      output = await provider.call(prompt, { maxTokens: 900, role: 'chatter', systemPrompt });
    }
    const text = stripSystemPromptLeak(redactSecrets(String(output || ''))).trim();
    if (!text) {
      return { ok: false, role: 'chatter', error: 'Model tidak mengembalikan jawaban.' };
    }
    return { ok: true, role: 'chatter', output: text };
  } catch (err) {
    return { ok: false, role: 'chatter', error: `Provider error: ${redactSecrets(err.message)}` };
  }
}

module.exports = { run };
