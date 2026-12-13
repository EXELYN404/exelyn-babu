'use strict';

const provider = require('../provider/router');
const { buildSystemPrompt } = require('./system_prompt');

// Sub-agent definitions
const SUB_AGENTS = {
  coder: {
    model: 'qwen/qwen2.5-coder-32b-instruct',
    description: 'Spesialis coding, debugging, and code review',
    systemPrompt:
      'You are a senior software engineer. Write clean, efficient code that runs directly.',
  },
  researcher: {
    model: 'meta/llama-3.3-70b-instruct',
    description: 'Spesialis research, analyze, and pengumpulan information',
    systemPrompt:
      'You are a research analyst. Analyze information accurately and concisely.',
  },
  creative: {
    model: 'meta/llama-3.3-70b-instruct',
    description: 'Spesialis penulisan kreatif, brainstorming, and ide',
    systemPrompt:
      'You are a creative director. Provide fresh ideas and engaging content.',
  },
  analyst: {
    model: 'meta/llama-3.3-70b-instruct',
    description: 'Spesialis analyze data, number, and laporan',
    systemPrompt:
      'You are a data analyst. Analyze data carefully and provide actionable insight.',
  },
};

// The orchestrator decides which sub-agent to call
async function orchestrate(input) {
  const systemPrompt = `${buildSystemPrompt({ role: 'orchestrator' })}

You are an AI orchestrator managing a team of sub-agents.
Available team:
${Object.entries(SUB_AGENTS)
    .map(([k, v]) => `- ${k}: ${v.description}`)
    .join('\n')}

Analyze the task and determine:
1. Does it need one or more sub-agents?
2. The optimal execution order
3. How to combine the results

Reply with JSON ONLY:
{
  "plan": "short strategy explanation",
  "agents": ["agent_name1", "agent_name2"],
  "prompts": {"agent_name": "specific prompt for this agent"}
}`;

  let plan;
  try {
    const raw = await provider.call(input, {
      role: 'decider',
      systemPrompt,
      maxTokens: 400,
      temperature: 0.1,
    });
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('No JSON');
    plan = JSON.parse(match[0]);
  } catch {
    // Fallback: use the researcher for everything
    plan = {
      plan: 'fallback to single agent',
      agents: ['researcher'],
      prompts: { researcher: input },
    };
  }

  console.log(`[multi-agent] plan: ${plan.plan}`);
  console.log(`[multi-agent] Agents: ${plan.agents.join(' → ')}`);

  // Run sub-agents sequentially
  const results = {};
  let prevResult = '';

  for (const agentName of plan.agents) {
    const agent = SUB_AGENTS[agentName];
    if (!agent) continue;

    const agentPrompt = plan.prompts[agentName] || input;
    const fullPrompt = prevResult
      ? `context from the previous agent:\n${prevResult}\n\nTask: ${agentPrompt}`
      : agentPrompt;

    console.log(`[multi-agent] running ${agentName}...`);
    try {
      const result = await provider.call(fullPrompt, {
        model: agent.model,
        systemPrompt: `${buildSystemPrompt({ role: 'crew' })}

${agent.systemPrompt}`,
        maxTokens: 1000,
      });
      results[agentName] = result;
      prevResult = result.slice(0, 500);
    } catch (err) {
      results[agentName] = `error: ${err.message}`;
    }
  }

  // If there is only one agent, return directly
  if (plan.agents.length === 1) {
    return results[plan.agents[0]];
  }

  // For multiple agents, ask the orchestrator to combine the results
  const combinePrompt = `Combine the following agent team results into one cohesive final answer:

${Object.entries(results)
    .map(([k, v]) => `=== ${k.toUpperCase()} ===\n${v}`)
    .join('\n\n')}

Original task: ${input}

Write a comprehensive final summary:`;

  try {
    return await provider.call(combinePrompt, {
      role: 'chatter',
      maxTokens: 500,
      systemPrompt: buildSystemPrompt({ role: 'chatter' }),
    });
  } catch {
    return Object.values(results).join('\n\n');
  }
}

module.exports = { orchestrate, SUB_AGENTS };
