'use strict';

const https = require('https');
const { execFileSync } = require('child_process');

const API = 'https://api.github.com';
const USER_AGENT = 'exelyn-babu';

function token() {
  return process.env.EXELYN_GITHUB_TOKEN
    || process.env.GH_PAT
    || process.env.GITHUB_TOKEN
    || process.env.GH_TOKEN
    || '';
}

function parseRemote(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const ssh = text.match(/^git@([^:]+):([^/]+)\/(.+?)(?:\.git)?$/i);
  if (ssh) return { host: ssh[1], owner: ssh[2], name: ssh[3].replace(/\.git$/i, ''), full: `${ssh[2]}/${ssh[3].replace(/\.git$/i, '')}` };
  const url = text.match(/^(?:https?|ssh):\/\/(?:[^@/]+@)?([^/]+)\/([^/]+)\/(.+?)(?:\.git)?$/i);
  if (url) return { host: url[1], owner: url[2], name: url[3].replace(/\.git$/i, ''), full: `${url[2]}/${url[3].replace(/\.git$/i, '')}` };
  const short = text.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (short) return { host: 'github.com', owner: short[1], name: short[2], full: `${short[1]}/${short[2]}` };
  return null;
}

function remote(cwd = process.cwd()) {
  try {
    return execFileSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function repo(cwd = process.cwd()) {
  const parsed = parseRemote(remote(cwd));
  if (!parsed || !/github\.com$/i.test(parsed.host)) return null;
  return parsed;
}

function requestRaw(target, options = {}) {
  const url = target.startsWith('http') ? new URL(target) : new URL(`${API}${target}`);
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': USER_AGENT,
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token() ? { Authorization: `Bearer ${token()}` } : {}),
    ...(options.headers || {}),
  };
  const body = options.body == null ? null : (typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
  if (body != null) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: url.hostname,
      port: url.port || 443,
      path: `${url.pathname}${url.search}`,
      method: options.method || (body == null ? 'GET' : 'POST'),
      headers,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && (options.redirects || 0) < 3) {
        res.resume();
        return requestRaw(res.headers.location, { ...options, redirects: (options.redirects || 0) + 1 }).then(resolve, reject);
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const error = new Error(`GitHub HTTP ${res.statusCode}: ${data.slice(0, 300)}`);
          error.status = res.statusCode;
          error.body = data;
          return reject(error);
        }
        resolve({ status: res.statusCode, headers: res.headers, text: data });
      });
    });
    req.on('error', reject);
    req.setTimeout(Math.max(5000, Number(options.timeoutMs) || 30000), () => req.destroy(new Error('GitHub request timeout')));
    if (body != null) req.write(body);
    req.end();
  });
}

async function request(target, options = {}) {
  const result = await requestRaw(target, options);
  if (options.raw) return result.text;
  try {
    return result.text ? JSON.parse(result.text) : null;
  } catch {
    throw new Error(`GitHub mengembalikan JSON tidak valid: ${result.text.slice(0, 200)}`);
  }
}

function ensureRepo(cwd) {
  const info = repo(cwd);
  if (!info) {
    const error = new Error('Remote GitHub tidak ditemukan. Jalankan dari repo GitHub atau set origin.');
    error.code = 'NO_GITHUB_REMOTE';
    throw error;
  }
  return info;
}

async function pull(cwd, number) {
  const info = ensureRepo(cwd);
  return request(`/repos/${info.full}/pulls/${Number(number)}`);
}

async function openPullForBranch(cwd, branch) {
  const info = ensureRepo(cwd);
  const head = `${info.owner}:${branch}`;
  const items = await request(`/repos/${info.full}/pulls?state=open&head=${encodeURIComponent(head)}&per_page=1`);
  return Array.isArray(items) && items.length ? items[0] : null;
}

async function pullDiff(cwd, number) {
  const info = ensureRepo(cwd);
  return requestRaw(`/repos/${info.full}/pulls/${Number(number)}`, {
    headers: { Accept: 'application/vnd.github.v3.diff' },
    raw: true,
  }).then((result) => result.text);
}

async function latestRun(cwd, options = {}) {
  const info = ensureRepo(cwd);
  const params = new URLSearchParams({ per_page: '10' });
  if (options.branch) params.set('branch', options.branch);
  if (options.status) params.set('status', options.status);
  const data = await request(`/repos/${info.full}/actions/runs?${params.toString()}`);
  return data?.workflow_runs?.[0] || null;
}

async function runJobs(cwd, runId) {
  const info = ensureRepo(cwd);
  const data = await request(`/repos/${info.full}/actions/runs/${Number(runId)}/jobs?per_page=100`);
  return Array.isArray(data?.jobs) ? data.jobs : [];
}

async function jobLog(cwd, jobId) {
  const info = ensureRepo(cwd);
  return request(`/repos/${info.full}/actions/jobs/${Number(jobId)}/logs`, { raw: true, timeoutMs: 45000 });
}

async function postReview(cwd, number, body, comments = []) {
  const info = ensureRepo(cwd);
  return request(`/repos/${info.full}/pulls/${Number(number)}/reviews`, {
    method: 'POST',
    body: {
      event: 'COMMENT',
      body: String(body || ''),
      comments: comments.slice(0, 50).map((item) => ({
        path: item.path,
        line: Math.max(1, Number(item.line) || 1),
        side: item.side || 'RIGHT',
        body: String(item.body || '').slice(0, 4000),
      })),
    },
  });
}

async function comment(cwd, number, body) {
  const info = ensureRepo(cwd);
  return request(`/repos/${info.full}/issues/${Number(number)}/comments`, {
    method: 'POST',
    body: { body: String(body || '') },
  });
}

module.exports = {
  API,
  token,
  parseRemote,
  remote,
  repo,
  ensureRepo,
  request,
  requestRaw,
  pull,
  openPullForBranch,
  pullDiff,
  latestRun,
  runJobs,
  jobLog,
  postReview,
  comment,
};
