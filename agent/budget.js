'use strict';

const { estimateTokens } = require('../utils/context');

function create(options = {}) {
  const maxTokens = Math.max(0, Number(options.maxTokens) || 0);
  const maxCost = Math.max(0, Number(options.maxCost) || 0);
  const pricePer1k = Math.max(0, Number(options.pricePer1k) || Number(process.env.EXELYN_PRICE_PER_1K) || 0);
  return {
    maxTokens,
    maxCost,
    pricePer1k,
    tokens: 0,
    cost: 0,
    stopped: false,
    add(text) {
      const tokens = estimateTokens(text);
      this.tokens += tokens;
      this.cost += (tokens / 1000) * this.pricePer1k;
      if (this.maxTokens && this.tokens > this.maxTokens) this.stopped = true;
      if (this.maxCost && this.cost > this.maxCost) this.stopped = true;
      return tokens;
    },
    snapshot() {
      return { tokens: this.tokens, cost: Number(this.cost.toFixed(6)), maxTokens: this.maxTokens, maxCost: this.maxCost, stopped: this.stopped };
    },
  };
}

module.exports = { create };
