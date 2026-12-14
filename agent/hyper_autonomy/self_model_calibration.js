'use strict';

function calibrate(records = [], options = {}) {
  const items = (Array.isArray(records) ? records : []).map((item) => ({
    confidence: Math.max(0, Math.min(1, Number(item?.confidence) || 0)),
    success: item?.success === true,
  }));
  const bins = Array.from({ length: 5 }, (_, index) => ({ label: `${index * 20}-${index * 20 + 20}%`, count: 0, confidence: 0, success: 0 }));
  let brier = 0;
  for (const item of items) {
    const bin = bins[Math.min(4, Math.floor(item.confidence * 5))];
    bin.count += 1;
    bin.confidence += item.confidence;
    bin.success += item.success ? 1 : 0;
    brier += (item.confidence - (item.success ? 1 : 0)) ** 2;
  }
  for (const bin of bins) {
    if (bin.count) {
      bin.confidence = Math.round((bin.confidence / bin.count) * 1000) / 1000;
      bin.accuracy = Math.round((bin.success / bin.count) * 1000) / 1000;
    }
  }
  const score = items.length ? Math.round((brier / items.length) * 1000) / 1000 : null;
  return {
    ok: score == null || score <= Math.max(0, Number(options.maxBrier) || 0.25),
    samples: items.length,
    brier: score,
    bins,
    note: 'Lower Brier is better; high Brier means confidence is not calibrated.',
  };
}

function recommend(confidence, calibration = {}, options = {}) {
  const value = Math.max(0, Math.min(1, Number(confidence) || 0));
  const threshold = Math.max(0, Math.min(1, Number(options.confidenceThreshold) || 0.6));
  const brier = calibration.brier == null ? 0 : Number(calibration.brier);
  const maxBrier = Math.max(0, Number(options.maxBrier) || 0.25);
  const requestApproval = value < threshold || brier > maxBrier;
  return { confidence: value, threshold, brier, requestApproval, reason: requestApproval ? 'low confidence or poor calibration' : 'calibrated enough to proceed' };
}

module.exports = { calibrate, recommend };
