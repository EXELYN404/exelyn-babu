'use strict';

const fs = require('fs');
const path = require('path');
const janitor = require('./autonomy/janitor');
const runner = require('./autonomy/runner');
const { redactSecrets } = require('../utils/redact');

const SECRET_PATTERNS = [
  { kind: 'private-key', severity: 'critical', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
  { kind: 'github-token', severity: 'critical', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { kind: 'openai-key', severity: 'critical', re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { kind: 'aws-key', severity: 'critical', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: 'slack-token', severity: 'critical', re: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/ },
  { kind: 'stripe-key', severity: 'critical', re: /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/ },
  { kind: 'generic-secret', severity: 'high', re: /\b(?:api[_-]?key|secret|token|password)\b\s*[:=]\s*['"][^'"]{16,}['"]/i },
  { kind: 'bearer', severity: 'high', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/i },
];

const COPYLEFT = /(?:^|[^a-z])(?:a?gpl|sspl|busl|osl|cpal|eupl)(?:[^a-z]|$)/i;

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8').trim();
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function scanSecrets(files) {
  const findings = [];
  for (const item of files) {
    const base = path.basename(item.file);
    if (/\.(?:test|spec)\.[^.]+$/.test(base) || /^(?:README|CHANGELOG|LICENSE)/i.test(base)) continue;
    if (item.size > 300 * 1024) continue;
    let text;
    try { text = fs.readFileSync(item.file, 'utf8'); } catch { continue; }
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.re.test(text)) findings.push({ file: item.file, kind: pattern.kind, severity: pattern.severity });
    }
  }
  return findings;
}

async function auditDependencies(cwd) {
  const result = await runner.npm(['audit', '--json', '--audit-level=high'], { cwd, timeoutMs: 60000, maxOutput: 200000 });
  try {
    const data = JSON.parse(result.stdout || '{}');
    const counts = data.metadata?.vulnerabilities || {};
    return {
      ok: true,
      total: Object.values(counts).reduce((sum, value) => sum + Number(value || 0), 0),
      counts,
      raw: result.ok ? null : (result.stderr || '').slice(0, 500),
    };
  } catch {
    return { ok: false, total: 0, counts: {}, error: result.stderr || 'npm audit tidak mengembalikan JSON' };
  }
}

function licenseFindings(cwd) {
  const pkg = readJson(path.join(cwd, 'package.json'), {});
  const lock = readJson(path.join(cwd, 'package-lock.json'), null);
  const findings = [];
  if (pkg.license && COPYLEFT.test(String(pkg.license))) {
    findings.push({ package: pkg.name || 'project', license: String(pkg.license), severity: 'high' });
  }
  for (const [name, meta] of Object.entries(lock?.packages || {})) {
    if (!name || !meta || meta.dev === true) continue;
    const license = String(meta.license || '');
    if (license && COPYLEFT.test(license)) {
      findings.push({ package: name.replace(/^node_modules\//, ''), license, severity: 'medium' });
    }
  }
  return findings.slice(0, 100);
}

function sbom(cwd, options = {}) {
  const pkg = readJson(path.join(cwd, 'package.json'), {});
  const lock = readJson(path.join(cwd, 'package-lock.json'), null);
  const components = [];
  for (const [name, meta] of Object.entries(lock?.packages || {})) {
    if (!name || !meta || meta.dev === true) continue;
    components.push({
      type: 'library',
      name: name.replace(/^node_modules\//, ''),
      version: String(meta.version || ''),
      licenses: meta.license ? [{ license: { id: String(meta.license) } }] : undefined,
    });
  }
  const document = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${require('crypto').randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: new Date().toISOString(),
      component: { type: 'application', name: pkg.name || 'project', version: pkg.version || '0.0.0' },
    },
    components,
  };
  if (options.write !== false) {
    const file = path.join(cwd, '.exelyn', 'sbom.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(document, null, 2));
    return { ok: true, file, components: components.length };
  }
  return { ok: true, components: components.length, document };
}

async function scan(cwd = process.cwd(), options = {}) {
  const root = path.resolve(cwd);
  const files = janitor.walk(root, { limit: Number(options.maxFiles) || 5000 });
  const secrets = scanSecrets(files);
  const vulnerabilities = options.audit === false ? null : await auditDependencies(root);
  const licenses = options.license === false ? [] : licenseFindings(root);
  const bom = options.sbom === false ? null : sbom(root, { write: options.writeSbom !== false });
  const large = files.filter((item) => item.size > 5 * 1024 * 1024).map((item) => ({ file: item.file, size: item.size }));
  const issues = [];
  if (secrets.length) issues.push(`${secrets.length} indikasi secret`);
  if (vulnerabilities?.total) issues.push(`${vulnerabilities.total} vulnerability`);
  if (licenses.length) issues.push(`${licenses.length} lisensi copyleft`);
  if (large.length) issues.push(`${large.length} file besar`);
  return {
    ok: issues.length === 0,
    root,
    scannedFiles: files.length,
    secrets: secrets.map((item) => ({ file: path.relative(root, item.file), kind: item.kind, severity: item.severity })),
    vulnerabilities,
    licenses,
    large: large.map((item) => ({ file: path.relative(root, item.file), size: item.size })),
    sbom: bom,
    issues,
    summary: issues.length ? issues.join(' · ') : `Workspace bersih (${files.length} file dipindai).`,
  };
}

function format(report) {
  if (!report) return 'Security scan tidak tersedia.';
  const lines = [
    `Status  ${report.ok ? 'BERSIH' : 'PERLU TINDAKAN'}`,
    `File    ${report.scannedFiles}`,
    `Ringkas ${report.summary}`,
  ];
  for (const item of report.secrets || []) lines.push(`[${item.severity}] secret ${item.file} (${item.kind})`);
  if (report.vulnerabilities) {
    lines.push(`Audit   ${report.vulnerabilities.ok ? JSON.stringify(report.vulnerabilities.counts) : report.vulnerabilities.error}`);
  }
  for (const item of report.licenses || []) lines.push(`[${item.severity}] lisensi ${item.package}: ${item.license}`);
  for (const item of report.large || []) lines.push(`[info] file besar ${item.file} (${(item.size / 1024 / 1024).toFixed(1)} MB)`);
  if (report.sbom?.file) lines.push(`SBOM    ${report.sbom.file} (${report.sbom.components} komponen)`);
  return lines.join('\n');
}

module.exports = { SECRET_PATTERNS, scanSecrets, auditDependencies, licenseFindings, sbom, scan, format, redactSecrets };
