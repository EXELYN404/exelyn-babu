'use strict';

function rank(hypotheses = []) {
  const items = (Array.isArray(hypotheses) ? hypotheses : []).map((item, index) => ({
    ...item,
    id: String(item?.id || item?.name || `hypothesis-${index + 1}`),
    supported: item?.supported === true,
    confidence: Math.max(0, Math.min(1, Number(item?.confidence) || 0)),
    evidence: Array.isArray(item?.evidence) ? item.evidence : [],
  }));
  const supported = items.filter((item) => item.supported)
    .sort((a, b) => (b.confidence - a.confidence) || (b.evidence.length - a.evidence.length));
  return {
    ok: supported.length > 0,
    winner: supported[0] || null,
    supported,
    eliminated: items.filter((item) => !item.supported),
    total: items.length,
  };
}

async function tournament(options = {}) {
  if (!Array.isArray(options.hypotheses) || typeof options.probe !== 'function') {
    return { ok: false, skipped: true, reason: 'hypotheses and probe are required' };
  }
  const results = [];
  for (const hypothesis of options.hypotheses) {
    try {
      const value = await options.probe(hypothesis);
      results.push({ ...hypothesis, supported: value?.supported === true, confidence: value?.confidence, evidence: value?.evidence || [] });
    } catch (error) {
      results.push({ ...hypothesis, supported: false, error: String(error.message || error), evidence: [] });
    }
  }
  const ranked = rank(results);
  let fix = null;
  if (ranked.winner && options.apply === true && typeof options.fix === 'function') {
    try { fix = await options.fix(ranked.winner); } catch (error) { fix = { ok: false, error: String(error.message || error) }; }
  }
  return { ...ranked, dryRun: options.apply !== true, results, fix };
}

module.exports = { rank, tournament };
