'use strict';

function envMs(name, fallback, min = 1000) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= min ? value : fallback;
}

function requestTimeout(options = {}) {
  return Math.max(5000, Number(options.timeoutMs) || envMs('EXELYN_REQUEST_TIMEOUT_MS', 180000));
}

function firstTokenTimeout(options = {}) {
  return Math.max(1000, Number(options.firstTokenTimeoutMs) || envMs('EXELYN_FIRST_TOKEN_TIMEOUT_MS', 120000));
}

function slowFirstTokenTimeout(options = {}) {
  return Math.max(1000, Number(options.slowFirstTokenTimeoutMs) || envMs('EXELYN_SLOW_FIRST_TOKEN_TIMEOUT_MS', 30000));
}

function streamIdleTimeout(options = {}) {
  return Math.max(1000, Number(options.streamIdleTimeoutMs) || envMs('EXELYN_STREAM_IDLE_TIMEOUT_MS', 180000));
}

function fallbackDeadline(options = {}) {
  return Math.max(5000, Number(options.deadlineMs) || envMs('EXELYN_FALLBACK_DEADLINE_MS', 240000));
}

function commandTimeout() {
  return envMs('EXELYN_COMMAND_TIMEOUT_MS', 600000);
}

function commandMaxTimeout() {
  return Math.max(commandTimeout(), envMs('EXELYN_COMMAND_MAX_TIMEOUT_MS', 900000));
}

function toolTimeout() {
  return Math.max(commandMaxTimeout() + 60000, envMs('EXELYN_TOOL_TIMEOUT_MS', 960000));
}

function providerRetries(options = {}) {
  const value = Number(options.retries ?? process.env.EXELYN_PROVIDER_RETRIES);
  return Number.isFinite(value) && value > 0 ? Math.min(6, value) : 2;
}

function retryDelay(attempt = 1) {
  const base = envMs('EXELYN_PROVIDER_RETRY_DELAY_MS', 1000, 100);
  return Math.min(15000, base * Math.max(1, attempt));
}

module.exports = {
  requestTimeout,
  firstTokenTimeout,
  slowFirstTokenTimeout,
  streamIdleTimeout,
  fallbackDeadline,
  commandTimeout,
  commandMaxTimeout,
  toolTimeout,
  providerRetries,
  retryDelay,
};
