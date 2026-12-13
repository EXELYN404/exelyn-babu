'use strict';

const { URL } = require('url');

require('dotenv').config();

const https    = require('https');
const http     = require('http');
const cheerio  = require('cheerio');
const provider = require('../provider/router');
const { buildSystemPrompt } = require('../agent/system_prompt');

const CACHE     = new Map();
const CACHE_TTL = 30 * 60 * 1000; // 30 menit

const HEADERS = {
  'User-agent'     : 'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
  'Accept'         : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
  'Accept-Encoding': 'identity',
};

// ─── Fetch raw HTML ───────────────────────────────────────────────
async function fetchRaw(url, redirectCount = 0) {
  if (redirectCount > 5) throw new Error('Too many redirects');

  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https') ? https : http;
    const req = lib.get(url, { headers: HEADERS }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const next = res.headers.location.startsWith('http')
          ? res.headers.location
          : new URL(res.headers.location, url).href;
        return fetchRaw(next, redirectCount + 1).then(resolve).catch(reject);
      }

      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { data += chunk; if (data.length > 500000) req.destroy(); });
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.setTimeout(12000, () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

// ─── Parse HTML with Cheerio ──────────────────────────────────────
function parseHTML(html, url) {
  try {
    const $ = cheerio.load(html);

    // Remove unnecessary elements
    $('script, style, nav, footer, header, iframe, noscript, ads, .ads, #ads, .cookie, .popup, .modal').remove();

    // Get the title
    const title = $('title').text().trim() || $('h1').first().text().trim() || '';

    // Get the meta description
    const desc = $('meta[name="description"]').attr('content') || '';

    // Get the main content
    let content = '';
    const mainSelectors = ['article', 'main', '.content', '.article', '.post', '#content', '#main'];
    for (const sel of mainSelectors) {
      if ($(sel).length) {
        content = $(sel).text();
        break;
      }
    }
    if (!content) content = $('body').text();

    // Bersihkan whitespace
    content = content.replace(/\s+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 3000);

    return { title, desc, content, url, ok: true };
  } catch (err) {
    return { title: '', desc: '', content: '', url, ok: false, error: err.message };
  }
}

// ─── Fetch one URL with cache ─────────────────────────────────────
async function fetchPage(url) {
  // Cek cache
  const cached = CACHE.get(url);
  if (cached && Date.now() - cached.ts < CACHE_TTL) {
    return cached.data;
  }

  try {
    const html   = await fetchRaw(url);
    const parsed = parseHTML(html, url);
    CACHE.set(url, { data: parsed, ts: Date.now() });
    return parsed;
  } catch (err) {
    return { title: '', desc: '', content: '', url, ok: false, error: err.message };
  }
}

// ─── Fetch multiple URL parallel ─────────────────────────────────
async function fetchAll(urls) {
  return Promise.all(urls.map(url => fetchPage(url)));
}

// ─── Main browse function ─────────────────────────────────────────
async function browse(query, searchResults) {
  if (!searchResults || searchResults.length === 0) {
    return { ok: false, output: 'No result pencarian.' };
  }

  // Get the top 3 URLs
  const urls  = searchResults.slice(0, 3).map(r => r.url);
  const pages = await fetchAll(urls);

  // Build context for the LLM
  let context = '';
  for (let i = 0; i < pages.length; i++) {
    const p   = pages[i];
    const src = searchResults[i];
    if (!p.ok || !p.content) {
      context += `\n[Source ${i+1}] ${src.title}\nURL: ${src.url}\nInfo: ${src.snippet || 'Unavailable'}\n`;
      continue;
    }
    context += `\n[Sumber ${i+1}] ${p.title || src.title}\nURL: ${p.url}\nKonten: ${p.content}\n`;
  }

  // LLM synthesis with cross-verification
  const prompt = `You are an accurate and honest research assistant.

PERTANYAAN USER: "${query}"

HASIL DARI ${pages.length} SUMBER:
${context}

INSTRUKSI:
- Answer the question using ONLY the information from the sources above
- If there are specific numbers/prices/data, state them exactly as in the source
- Cite the source (site name or URL)
- Kalau antar sumber berbeda, sebutkan perbedaannya
- Use natural, casual English
- DO NOT invent facts that are not in the source
- If the information is not available in the source, say so plainly

Jawaban:`;

  try {
    const output = await provider.call(prompt, {
      maxTokens: 800,
      temperature: 0.3,
      systemPrompt: buildSystemPrompt({ role: 'researcher' }),
    });
    return { ok: true, output };
  } catch {
    // Fallback — summarize manually without the LLM
    const summary = pages
      .filter(p => p.ok && p.content)
      .map((p, i) => `[${searchResults[i]?.title}]: ${p.content.slice(0, 300)}`)
      .join('\n\n');
    return { ok: true, output: summary || 'Cannot merangkum result.' };
  }
}

module.exports = { browse, fetchPage, fetchAll, fetchRaw };
