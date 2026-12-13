'use strict';

// Provider metadata is data, not control flow. Adding a provider should not
// require editing the router, health checks, or the TUI setup screen.
const PROVIDERS = [
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    auth: ['apiKey'],
    keyEnv: 'NVIDIA_API_KEY',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    modelsUrl: 'https://integrate.api.nvidia.com/v1/models',
    chatUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
    defaultModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    freeTier: true,
    fallback: ['groq', 'openrouter', 'gemini', 'github', 'ollama'],
    docs: 'https://build.nvidia.com',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    auth: ['apiKey', 'oauthPkce'],
    keyEnv: 'OPENROUTER_API_KEY',
    baseUrl: 'https://openrouter.ai/api/v1',
    modelsUrl: 'https://openrouter.ai/api/v1/models',
    chatUrl: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    freeTier: true,
    fallback: ['groq', 'nvidia', 'gemini', 'github', 'ollama'],
    oauth: {
      flow: 'pkce',
      authorizeUrl: 'https://openrouter.ai/auth',
      tokenUrl: 'https://openrouter.ai/api/v1/auth/keys',
      callbackParam: 'callback_url',
      callbackPath: '/oauth/callback',
      includeClientId: false,
      includeResponseType: false,
      tokenFormat: 'json',
      tokenField: 'key',
      tokenStyle: 'openrouter',
      scopes: '',
      keyLabel: 'Exelyn agent',
    },
    docs: 'https://openrouter.ai/keys',
  },
  {
    id: 'groq',
    name: 'Groq',
    auth: ['apiKey'],
    keyEnv: 'GROQ_API_KEY',
    baseUrl: 'https://api.groq.com/openai/v1',
    modelsUrl: 'https://api.groq.com/openai/v1/models',
    chatUrl: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'llama-3.3-70b-versatile',
    freeTier: true,
    fallback: ['nvidia', 'openrouter', 'gemini', 'github', 'ollama'],
    docs: 'https://console.groq.com/keys',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    auth: ['apiKey'],
    keyEnv: 'GEMINI_API_KEY',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    modelsUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
    chatUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    freeTier: true,
    fallback: ['groq', 'nvidia', 'openrouter', 'github', 'ollama'],
    docs: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'github',
    name: 'GitHub Models',
    auth: ['apiKey', 'oauthDevice'],
    keyEnv: 'GITHUB_TOKEN',
    baseUrl: 'https://models.github.ai/inference',
    modelsUrl: 'https://models.github.ai/catalog/models',
    chatUrl: 'https://models.github.ai/inference/chat/completions',
    defaultModel: 'openai/gpt-4o-mini',
    freeTier: true,
    fallback: ['groq', 'nvidia', 'openrouter', 'gemini', 'ollama'],
    oauth: {
      flow: 'device',
      deviceCodeUrl: 'https://github.com/login/device/code',
      tokenUrl: 'https://github.com/login/oauth/access_token',
      authorizeUrl: 'https://github.com/login/oauth/authorize',
      clientIdEnv: 'GITHUB_OAUTH_CLIENT_ID',
      clientSecretEnv: 'GITHUB_OAUTH_CLIENT_SECRET',
      scopes: 'read:user',
      ghCli: true,
    },
    retired: true,
    retiredAt: '2026-07-30',
    retiredMessage: 'GitHub Models was retired on 30 July 2026. The catalog and inference API are no longer available.',
    docs: 'https://docs.github.com/en/github-models',
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    auth: ['apiKey'],
    keyEnv: 'MISTRAL_API_KEY',
    baseUrl: 'https://api.mistral.ai/v1',
    modelsUrl: 'https://api.mistral.ai/v1/models',
    chatUrl: 'https://api.mistral.ai/v1/chat/completions',
    defaultModel: 'mistral-small-latest',
    freeTier: true,
    fallback: ['groq', 'nvidia', 'openrouter', 'gemini', 'ollama'],
    docs: 'https://console.mistral.ai/api-keys',
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    auth: ['apiKey'],
    keyEnv: 'CEREBRAS_API_KEY',
    baseUrl: 'https://api.cerebras.ai/v1',
    modelsUrl: 'https://api.cerebras.ai/v1/models',
    chatUrl: 'https://api.cerebras.ai/v1/chat/completions',
    defaultModel: 'llama3.1-8b',
    freeTier: true,
    fallback: ['groq', 'nvidia', 'openrouter', 'gemini', 'ollama'],
    docs: 'https://cloud.cerebras.ai',
  },
  {
    id: 'huggingface',
    name: 'Hugging Face',
    auth: ['apiKey', 'oauthPkce', 'oauthDevice'],
    keyEnv: 'HF_TOKEN',
    baseUrl: 'https://router.huggingface.co/v1',
    modelsUrl: 'https://router.huggingface.co/v1/models',
    chatUrl: 'https://router.huggingface.co/v1/chat/completions',
    defaultModel: 'meta-llama/Llama-3.1-8B-Instruct',
    freeTier: true,
    fallback: ['groq', 'nvidia', 'openrouter', 'gemini', 'ollama'],
    oauth: {
      flow: 'pkce',
      authorizeUrl: 'https://huggingface.co/oauth/authorize',
      tokenUrl: 'https://huggingface.co/oauth/token',
      deviceCodeUrl: 'https://huggingface.co/oauth/device',
      clientIdEnv: 'HF_CLIENT_ID',
      defaultClientId: 'c192a5b9-741f-4be3-8395-e0346d86dcbb',
      clientSecretEnv: 'HF_CLIENT_SECRET',
      callbackPath: '/oauth/callback',
      scopes: 'openid profile inference-api',
      tokenFormat: 'form',
      tokenField: 'access_token',
    },
    docs: 'https://huggingface.co/settings/tokens',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    auth: ['apiKey'],
    keyEnv: 'OPENAI_API_KEY',
    baseUrl: 'https://api.openai.com/v1',
    modelsUrl: 'https://api.openai.com/v1/models',
    chatUrl: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    freeTier: false,
    fallback: ['groq', 'nvidia', 'openrouter', 'gemini', 'github', 'ollama'],
    docs: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'ollama',
    name: 'Ollama',
    auth: ['none'],
    keyEnv: null,
    baseUrl: 'http://127.0.0.1:11434',
    modelsUrl: 'http://127.0.0.1:11434/api/tags',
    chatUrl: 'http://127.0.0.1:11434/api/chat',
    defaultModel: 'llama3.2',
    freeTier: true,
    local: true,
    fallback: ['local'],
    docs: 'https://ollama.com',
  },
  {
    id: 'local',
    name: 'local OpenAI-compatible',
    auth: ['none', 'apiKey'],
    keyEnv: 'EXELYN_LOCAL_API_KEY',
    baseUrlEnv: 'EXELYN_LOCAL_BASE_URL',
    baseUrl: 'http://127.0.0.1:8000/v1',
    modelsPath: '/models',
    chatPath: '/chat/completions',
    defaultModel: process.env.EXELYN_LLM_MODEL || 'local-model',
    freeTier: true,
    local: true,
    fallback: ['ollama'],
    docs: 'https://github.com/ggml-org/llama.cpp',
  },
  {
    id: 'custom',
    name: 'custom OpenAI-compatible',
    auth: ['none', 'apiKey'],
    keyEnv: 'EXELYN_CUSTOM_API_KEY',
    baseUrlEnv: 'EXELYN_CUSTOM_BASE_URL',
    modelsPath: '/models',
    chatPath: '/chat/completions',
    defaultModel: process.env.EXELYN_CUSTOM_MODEL || 'custom-model',
    freeTier: true,
    fallback: ['ollama'],
    docs: 'https://platform.openai.com/docs/api-reference',
  },
];

const BY_ID = new Map(PROVIDERS.map((provider) => [provider.id, provider]));

function list() {
  return PROVIDERS.map((provider) => ({ ...provider, auth: [...provider.auth], fallback: [...(provider.fallback || [])] }));
}

function ids() {
  return PROVIDERS.map((provider) => provider.id);
}

function get(id) {
  return BY_ID.get(String(id || '').toLowerCase()) || null;
}

function keyName(id) {
  return get(id)?.keyEnv || null;
}

function isKnown(id) {
  return BY_ID.has(String(id || '').toLowerCase());
}

function isFreeTier(id) {
  return Boolean(get(id)?.freeTier);
}

function isLocal(id) {
  return Boolean(get(id)?.local);
}

function baseUrl(id) {
  const provider = get(id);
  if (!provider) return null;
  if (id === 'nvidia' && (process.env.NIM_BASE_URL || process.env.NVIDIA_NIM_BASE_URL || process.env.NVIDIA_BASE_URL)) {
    return require('./nvidia_endpoint').baseUrl();
  }
  return process.env[provider.baseUrlEnv] || provider.baseUrl || null;
}

function modelsUrl(id) {
  const provider = get(id);
  if (!provider) return null;
  if (id === 'nvidia' && (process.env.NIM_BASE_URL || process.env.NVIDIA_NIM_BASE_URL || process.env.NVIDIA_BASE_URL)) {
    return require('./nvidia_endpoint').models().url;
  }
  if (provider.modelsUrl) return provider.modelsUrl;
  const base = baseUrl(id);
  if (!base) return null;
  return `${base.replace(/\/$/, '')}${provider.modelsPath || '/models'}`;
}

function chatUrl(id) {
  const provider = get(id);
  if (!provider) return null;
  if (id === 'nvidia' && (process.env.NIM_BASE_URL || process.env.NVIDIA_NIM_BASE_URL || process.env.NVIDIA_BASE_URL)) {
    return require('./nvidia_endpoint').chat().url;
  }
  if (provider.chatUrl) return provider.chatUrl;
  const base = baseUrl(id);
  if (!base) return null;
  return `${base.replace(/\/$/, '')}${provider.chatPath || '/chat/completions'}`;
}

function defaults() {
  return Object.fromEntries(PROVIDERS.map((provider) => [provider.id, provider.defaultModel]));
}

module.exports = {
  PROVIDERS,
  list,
  ids,
  get,
  keyName,
  isKnown,
  isFreeTier,
  isLocal,
  baseUrl,
  modelsUrl,
  chatUrl,
  defaults,
};
