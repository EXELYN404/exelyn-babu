'use strict';

const nvidia = require('../../provider/nvidia');
const { safeErrorMessage } = require('../../utils/redact');
const { loadPlugins } = require('../../tools/plugin_loader');
const { buildSystemPrompt } = require('../system_prompt');

function buildTools() {
  const tools = [
    {
      type: 'function',
      function: {
        name: 'search_web',
        description: 'Cari informasi di internet',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Query pencarian' },
          },
          required: ['query'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'fetch_url',
        description: 'Ambil konten dari URL tertentu',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'URL yang ingin diambil' },
          },
          required: ['url'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finish',
        description: 'Selesai — kirim jawaban final ke user',
        parameters: {
          type: 'object',
          properties: {
            answer: { type: 'string', description: 'Final answer' },
          },
          required: ['answer'],
        },
      },
    },
  ];

  // Tambah plugin sebagai tools
  try {
    const plugins = loadPlugins();
    for (const [name, plugin] of Object.entries(plugins)) {
      tools.push({
        type: 'function',
        function: {
          name,
          description: plugin.description,
          parameters: {
            type: 'object',
            properties: {
              input: { type: 'string', description: 'Input untuk plugin' },
            },
            required: ['input'],
          },
        },
      });
    }
  } catch {}

  return tools;
}

async function think(ctx) {
  const { input, observations = [] } = ctx;

  const now = new Date().toLocaleDateString('id-ID', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  // Bangun messages dari observations
  const messages = [
    {
      role: 'system',
      content: `${buildSystemPrompt({ role: 'react' })}

You are an AI agent. Today is ${now}.
RULES:
- After search_web, you MUST fetch_url the relevant URL before finishing.
- Do not fetch YouTube — its content is always empty.
- Do not repeat the same action.
- After 3+ observations, or once you have enough information, use finish.
- Do not invent facts that are not in the observations.`,
    },
    { role: 'user', content: `Task: ${input}` },
  ];

  // Inject observasi sebagai conversation history
  for (const obs of observations) {
    messages.push({
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: `call_${Date.now()}`,
          type: 'function',
          function: {
            name: obs.action,
            arguments: JSON.stringify({
              query: obs.input,
              url: obs.input,
              answer: obs.input,
              input: obs.input,
            }),
          },
        },
      ],
    });
    messages.push({
      role: 'tool',
      tool_call_id: `call_${Date.now()}`,
      content: String(obs.result).slice(0, 800),
    });
  }

  try {
    const configured =
      process.env.MODEL_THINKER ||
      process.env.EXELYN_MODEL ||
      'nvidia/nemotron-3.5-lightning-30b-a3b';
    const model = String(configured).toLowerCase() === 'exelyn-auto/free'
      ? 'nvidia/nemotron-3.5-lightning-30b-a3b'
      : configured;
    const result = await nvidia.chat(messages, {
      model,
      tools: buildTools(),
      toolChoice: 'auto',
      maxTokens: 300,
      temperature: 0.1,
    });
    const message = result.message || {};
    const toolCall = (result.tool_calls || [])[0];

    if (!toolCall) {
      const text = result.content || message.content;
      if (text) {
        return {
          ok: true,
          thought: 'Direct answer',
          action: 'finish',
          input: text,
        };
      }
      return {
        ok: false,
        error: 'Tidak ada tool call atau content',
      };
    }

    const name = toolCall.function?.name;
    const args = JSON.parse(toolCall.function?.arguments || '{}');
    const inputVal = args.query || args.url || args.answer || args.input || '';

    console.log(`[react] Thought: ${message.content || '(thinking)'}`);
    return {
      ok: true,
      thought: message.content || '',
      action: name,
      input: inputVal,
    };
  } catch (err) {
    return { ok: false, error: safeErrorMessage(err) };
  }
}

module.exports = { think };
