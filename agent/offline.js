'use strict';

const NETWORK_TOOLS = new Set([
  'search_web', 'fetch_url', 'download_file', 'http_request', 'search_github',
  'browser_open', 'browser_snapshot', 'browser_click', 'browser_fill_and_submit', 'browser_back', 'browser_type',
  'browser_press', 'browser_wait', 'browser_screenshot', 'browser_console',
  'browser_network', 'browser_assert', 'browser_close',
  'mcp_call', 'mcp_health', 'mcp_list', 'channel_send',
  'telegram_photo', 'photo_to_telegram', 'send_message', 'search_arxiv',
]);

function isEnabled() {
  return /^(1|true|yes|on)$/i.test(String(process.env.EXELYN_OFFLINE || ''));
}

function setEnabled(value) {
  process.env.EXELYN_OFFLINE = value ? '1' : '0';
  return isEnabled();
}

function status() {
  return {
    enabled: isEnabled(),
    provider: isEnabled() ? 'ollama' : (process.env.AI_PROVIDER || 'nvidia'),
    model: process.env.OLLAMA_MODEL || 'llama3.2',
    blockedTools: Array.from(NETWORK_TOOLS),
  };
}

function guard(tool) {
  if (!isEnabled()) return;
  if (NETWORK_TOOLS.has(String(tool))) {
    throw new Error(`Mode offline active: tool network "${tool}" diblokir. Matikan with /offline off.`);
  }
}

function providerAllowed(provider) {
  return !isEnabled() || provider === 'ollama' || provider === 'local';
}

module.exports = { isEnabled, setEnabled, status, guard, providerAllowed, NETWORK_TOOLS };
