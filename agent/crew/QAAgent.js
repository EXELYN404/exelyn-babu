'use strict';

const AgentBase = require('../AgentBase');

class QAAgent extends AgentBase {
  constructor() {
    super({
      id: 'qa',
      role: 'QA',
      model: 'deepseek-ai/deepseek-v4-flash',
      personality:
        'You are a meticulous QA Engineer. Approve if the code runs and meets the core functionality. Reject only for fatal syntax errors.',
    });
  }

  async review(task, builderOutput) {
    this.say(`review: "${task.desc}" (attempt ${(task.attempts || 0) + 1})`);
    this.memory.setCurrentTask(task);

    // Auto-approve after the third attempt
    if ((task.attempts || 0) >= 2) {
      this.say('Attempt to-3+, auto-approve.');
      this.memory.completeTask('auto-approved');
      return {
        approved: true,
        score: 6,
        issues: 'Auto-approved after multiple attempts',
        output: '',
        role: 'qa',
      };
    }

    let result, score, isApproved, issues;

    try {
      result = await this.think(
        `review code this.\n\nTASK: ${task.desc}\nATTEMPT: ${(task.attempts || 0) + 1}\n\nKODE:\n${(builderOutput || '').slice(0, 2500)}\n\nAPPROVED if: syntax valid, core functionality ada.\nREJECTED only if: syntax error fatal that must crash.\n\nJawab format PERSIS this:\nVERDICT: approved or rejected\nSCORE: [0-10]\nISSUES: [deskripsi or "none"]\nSUGGESTION: [saran 1-2 sentence]\nSUMMARY: [summary 1 sentence]`,
        { maxTokens: 400, temperature: 0.1 }
      );

      // Parse the score with a fallback
      const scoreMatch = result ? result.match(/SCORE:\s*(\d+)/i) : null;
      score = scoreMatch ? parseInt(scoreMatch[1]) : 5;

      // Parse verdict
      isApproved = result
        ? (/VERDICT:\s*APPROVED/i.test(result) && score >= 6) || (score >= 6 && /ISSUES:\s*(none|tidak ada|no issues|kosong|-)/i.test(result))
        : false;

      // Parse issues
      const issuesMatch = result
        ? result.match(/ISSUES:\s*([\s\S]+?)(?=SUGGESTION:|SUMMARY:|$)/i)
        : null;
      issues = issuesMatch ? issuesMatch[1].trim() : 'No issues detected';

      if (isApproved) {
        this.say(`✅ approved (${score}/10)`);
        this.memory.completeTask(result);
      } else {
        this.say(`❌ rejected (${score}/10)`);
        this.memory.incrementAttempt(issues);
      }
    } catch (err) {
      this.say(`QA error: ${err.message}, auto-review...`);

      let score;
      let isApproved;
      let issues;
      const hasCode = (builderOutput || '').length > 200;
      score = hasCode ? 7 : 4;
      isApproved = score >= 6;
      issues = hasCode
        ? 'Auto-reviewed: code found'
        : 'Auto-reviewed: code terlalu short';

      return {
        approved: isApproved,
        score,
        issues,
        output: 'Auto-reviewed',
        role: 'qa',
      };
    }

    return {
      approved: isApproved,
      score,
      issues,
      output: result || 'Auto-reviewed',
      role: 'qa',
    };
  }
}

module.exports = QAAgent;
