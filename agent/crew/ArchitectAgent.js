'use strict';

const AgentBase = require('../AgentBase');

class ArchitectAgent extends AgentBase {
  constructor() {
    super({
      id: 'architect',
      role: 'Architect',
      model: 'meta/llama-3.3-70b-instruct',
      personality: `You are a senior Software Architect with 15 years of experience.
Design technical architectures that are scalable and maintainable.
Speak professionally but firmly. Use natural English.`,
    });
  }

  async work(task) {
    this.say(`analyzing technical requirements: "${task.desc}"`);
    this.memory.setCurrentTask(task);

    let result;
    try {
      result = await this.think(
        `Design the technical architecture for:

TASK: ${task.desc}
CONTEXT: ${task.context || 'none'}

Provide: tech stack, folder structure, modules and their responsibilities, data flow, and potential risks.
Give CONCRETE and SPECIFIC recommendations. Do not write code.`,
        { maxTokens: 2000, temperature: 0.3 }
      );
    } catch (err) {
      this.say(`Architect timeout: ${err.message}, using the default architecture`);
      result =
        'TECH_STACK:\n- Runtime: Node.js\n- Language: JavaScript\n- Libraries: dotenv, axios\n\nFILE_STRUCTURE:\n- index.js (main)\n- .env.example\n- README.md\n\nMODULES:\n- index.js: main logic\n\nDATA_FLOW:\nInput → Process → output\n\nRISKS:\n- Input validation required';
    }

    this.say('architecture completed');
    this.memory.completeTask(result);
    return { ok: true, role: 'architect', output: result };
  }
}

module.exports = ArchitectAgent;
