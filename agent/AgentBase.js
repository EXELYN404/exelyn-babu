'use strict';

const AgentMemory = require('./AgentMemory');
const provider = require('../provider/router');
const { buildSystemPrompt } = require('./system_prompt');

class AgentBase {
  constructor({ id, role, model, color, personality }) {
    this.id = id;
    this.role = role;
    this.model = model;
    this.color = color;
    this.personality = personality;
    this.memory = new AgentMemory(id);
    this._onMessage = null;
  }

  onMessage(fn) {
    this._onMessage = fn;
  }

  say(message) {
    if (this._onMessage) {
      this._onMessage({
        agentId: this.id,
        role: this.role,
        color: this.color,
        message,
        ts: Date.now(),
      });
    }
    this.memory.addMessage(this.role, message);
  }

  receive(fromRole, message) {
    this.memory.addMessage(fromRole, message);
  }

  async think(prompt, opts = {}) {
    const ctx = this.memory.getContext();

    // Limit injected context to avoid overflow
    const recentSlice = (ctx.recent || '').slice(0, 300);
    const lessonsSlice = (ctx.lessons || '').slice(0, 200);
    const taskDesc = ctx.currentTask?.desc?.slice(0, 100) || '';
    const attempt = ctx.currentTask?.attempts ?? 0;
    const lastFeedback =
      ctx.currentTask?.feedback?.slice(-1)[0]?.feedback?.slice(0, 200) || '';

    const systemPrompt = [
      buildSystemPrompt({ role: 'crew' }),
      this.personality,
      recentSlice ? `\nKonteks terakhir:\n${recentSlice}` : '',
      lessonsSlice ? `\nPelajaran sebelumnya:\n${lessonsSlice}` : '',
      taskDesc ? `\nTask: ${taskDesc} (attempt ${attempt + 1})` : '',
      lastFeedback ? `\nFeedback sebelumnya: ${lastFeedback}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    return await provider.call(prompt, {
      model: this.model,
      systemPrompt,
      maxTokens: opts.maxTokens || 2000,
      temperature: opts.temperature ?? 0.7,
    });
  }

  // 💬 Discussion between agents
  async discussWith(agent, topic, opts = {}) {
    const prompt = `You are the ${this.role} on an AI team.
Team context: ${this.memory.getContext().recent || 'new start'}

DISCUSSION TOPIC: ${topic}

Rules:
- Speak naturally like a professional colleague, NOT a template
- If you agree, say so and give a short reason
- If you disagree, explain why and offer a concrete alternative
- Critique is allowed, but stay professional
- Reply in 1-4 sentences, straight to the point

Message for ${agent.role}:`;

    const response = await this.think(prompt, {
      maxTokens: opts.maxTokens || 300,
      temperature: 0.7,
    });
    agent.receive(this.role, response);
    return { from: this.role, to: agent.role, message: response };
  }

  // 🎯 Round-table debate — every agent debates together
  async debateRound(allAgents, topic, maxRounds = 3) {
    const conversation = [];

    for (let round = 0; round < maxRounds; round++) {
      this.say(`💬 ROUND ${round + 1}/${maxRounds}`);

      for (const agent of allAgents) {
        if (agent.id === this.id) continue; // skip self

        const context = conversation
          .slice(-6)
          .map((c) => `[${c.from}]: ${c.message}`)
          .join('\n');

        const prompt = `You are the ${agent.role} on an AI team. The meeting is discussing: ${topic}

DEBATE CONTEXT:
${context || 'new start'}

YOUR TASK:
- Evaluate the Builder output: what is good and what is missing
- If QA objects, defend your position with technical reasoning
- If the PM asks for revisions, explain the required effort
- If the Researcher finds new data, share it
- Do not just say "agree" — give an argument!
- Keep it natural like Slack/Huddle, NOT a template

Reply as ${agent.role}:`;

        try {
          const response = await agent.think(prompt, {
            maxTokens: 250,
            temperature: 0.8,
          });
          agent.receive(this.role, response);
          conversation.push({ from: agent.role, message: response });
          this.say(`${agent.role}: ${response.slice(0, 150)}`);
        } catch {
          conversation.push({
            from: agent.role,
            message: `[${agent.role} timeout]`,
          });
        }
      }

      // Cek apakah udah ada kesepakatan
      const lastMsgs = conversation
        .slice(-3)
        .map((c) => c.message.toLowerCase())
        .join(' ');
      if (
        lastMsgs.includes('setuju') ||
        lastMsgs.includes('approved') ||
        lastMsgs.includes('ok')
      ) {
        this.say('✅ Debat completed — ada kesepakatan!');
        break;
      }
    }

    return conversation;
  }

  async work() {
    throw new Error(`${this.role}.work() not yet diimplementasi`);
  }
}

module.exports = AgentBase;
