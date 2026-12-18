'use strict';

const crypto = require('crypto');

function histogram(buffer) {
  const bins = new Array(32).fill(0);
  const step = Math.max(1, Math.floor(buffer.length / 8192));
  let samples = 0;
  for (let i = 0; i < buffer.length; i += step) {
    bins[buffer[i] >> 3] += 1;
    samples += 1;
  }
  return bins.map((value) => value / Math.max(1, samples));
}

function distance(a, b) {
  if (!a || !b || a.length !== b.length) return 1;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / 2;
}

class FrameGate {
  constructor(options = {}) {
    this.intervalMs = Math.max(100, Number(options.intervalMs) || 900);
    this.maxBytes = Math.max(64 * 1024, Number(options.maxBytes) || 2 * 1024 * 1024);
    this.threshold = Math.max(0.0005, Number(options.threshold) || 0.006);
    this.lastHash = '';
    this.lastHistogram = null;
    this.lastAt = 0;
    this.seq = 0;
  }

  evaluate(buffer, meta = {}) {
    if (!buffer || !buffer.length) return { emit: false, reason: 'empty' };
    if (buffer.length > this.maxBytes) return { emit: false, reason: 'too-large' };
    const now = Date.now();
    const hash = crypto.createHash('sha256').update(buffer).digest('hex');
    const histogramValue = histogram(buffer);
    const changed = !this.lastHistogram || distance(this.lastHistogram, histogramValue) >= this.threshold;
    const elapsed = now - this.lastAt;
    if (hash === this.lastHash) return { emit: false, reason: 'identical', hash };
    if (!changed && elapsed < this.intervalMs) return { emit: false, reason: 'below-threshold', hash };
    if (elapsed < Math.min(180, this.intervalMs)) return { emit: false, reason: 'throttled', hash };
    const hadFrame = Boolean(this.lastHash);
    this.lastHash = hash;
    this.lastHistogram = histogramValue;
    this.lastAt = now;
    this.seq += 1;
    return {
      emit: true,
      hash,
      seq: this.seq,
      at: now,
      bytes: buffer.length,
      changed: hadFrame,
      target: meta.target || null,
    };
  }

  reset() {
    this.lastHash = '';
    this.lastHistogram = null;
    this.lastAt = 0;
    this.seq = 0;
  }
}

module.exports = { FrameGate, histogram, distance };
