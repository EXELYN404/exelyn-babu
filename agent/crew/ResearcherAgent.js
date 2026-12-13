'use strict';

const AgentBase = require('../AgentBase');
const searchWeb = require('../../tools/search_web');
const fetchUrl = require('../../tools/fetch_url');

class ResearcherAgent extends AgentBase {
  constructor() {
    super({
      id: 'researcher',
      role: 'Researcher',
      model: 'meta/llama-3.3-70b-instruct',
      personality: `You are a meticulous and factual Research Specialist.
Never invent facts. Always provide concrete references.
Use natural English.`,
    });
  }

  async work(task) {
    this.say(`Search reference: "${task.desc}"`);
    this.memory.setCurrentTask(task);

    let webData = '';
    try {
      this.say('Searching web...');
      const results = await searchWeb.search(task.desc, 3);
      for (const r of results.slice(0, 2)) {
        try {
          const page = await fetchUrl.fetch(r.url);
          if (page.content.length > 100)
            webData += `=== ${r.title} ===\n${page.content.slice(0, 1000)}\n\n`;
        } catch {}
      }
      if (!webData) webData = searchWeb.format(results);
    } catch (err) {
      this.say(`Web search failed: ${err.message}, continuing without web data`);
    }

    let result;
    try {
      result = await this.think(
        `Research for:

TASK: ${task.desc}
ARCHITECTURE: ${(task.architecture || '').slice(0, 200)}
WEB DATA:\n${webData || '(none)'}

Provide: best practices, recommended libraries, proven patterns, and anti-patterns.
Focus on what is useful to the Builder.`,
        { maxTokens: 1500, temperature: 0.3 }
      );
    } catch (err) {
      this.say(`Research timeout: ${err.message}, using baseline knowledge`);
      result =
        'BEST PRACTICES:\n- Use async/await with try/catch\n- Validate all input\n- Store config in .env\n- Write a clear README\n\nLIBRARY:\n- dotenv for config\n- axios for HTTP requests\n\nPATTERN:\n- error handling in all async operations\n- Graceful shutdown with SIGTERM handler';
    }

    this.say('Research completed');
    this.memory.completeTask(result);
    return { ok: true, role: 'researcher', output: result };
  }
}

module.exports = ResearcherAgent;
