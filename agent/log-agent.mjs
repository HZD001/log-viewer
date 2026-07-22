#!/usr/bin/env node

import { open, readFile, readdir, stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import process from 'node:process';
import { resolve } from 'node:path';
import { hostname } from 'node:os';

const { values } = parseArgs({
  options: {
    file: { type: 'string', short: 'f' },
    server: { type: 'string', short: 's' },
    source: { type: 'string', short: 'k' },
    token: { type: 'string' },
    autoToken: { type: 'string' },
    bootstrapToken: { type: 'string' },
    interval: { type: 'string' },
    start: { type: 'string' },
    batch: { type: 'string' },
    maxReadBytes: { type: 'string' },
    maxPendingLines: { type: 'string' },
    config: { type: 'string', short: 'c' },
    help: { type: 'boolean', short: 'h' },
  },
  allowPositionals: false,
});

const DEFAULT_CONFIG_PATH = 'agent/config.local.json';

function usage() {
  console.log(`
Usage:
  node agent/log-agent.mjs --file <path> --server <url> --source <id> [options]
  node agent/log-agent.mjs --config ./agent/config.json

Required:
  --file, -f      Local log file path
  --server, -s    Realtime server URL, e.g. http://127.0.0.1:8787 or http://127.0.0.1:8787/api/v1/
  --source, -k    Source ID pushed to server

Optional:
  --config, -c    Load config JSON file (CLI args override file values)
  --token         Auth token, if server enables token auth
  --autoToken     true|false. Auto request dynamic token from server (default: true)
  --bootstrapToken Token for requesting /api/v1/agent/token (optional)
  --interval      Poll interval in milliseconds (default: 1000)
  --start         start|end (default: end)
  --batch         Number of lines per ingest request (default: 200)
  --maxReadBytes  Max bytes per read cycle (default: 262144)
  --maxPendingLines Max buffered unsent lines (default: 50000)
  LOG_AGENT_CONFIG Alternative config file path from env
  ${DEFAULT_CONFIG_PATH} Auto loaded when exists and --config is not provided
  --help, -h      Show this help
`);
}

if (values.help) {
  usage();
  process.exit(0);
}

function toNonEmptyString(value) {
  if (typeof value !== 'string') return '';
  return value.trim();
}

function parsePositiveInt(rawValue, fallback, min) {
  const parsed = Number.parseInt(String(rawValue ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(min, parsed);
}

function parseBoolean(rawValue, fallback) {
  if (rawValue === undefined || rawValue === null || rawValue === '') return fallback;
  if (typeof rawValue === 'boolean') return rawValue;
  const normalized = String(rawValue).trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'n', 'off'].includes(normalized)) return false;
  return fallback;
}

function sanitizeSourceId(rawValue) {
  const base = toNonEmptyString(rawValue);
  if (!base) return '';
  return base.replace(/\s+/g, '-');
}

function buildDefaultSourceId() {
  const host = hostname()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `yige-${host || 'collector'}`;
}

function normalizeServerUrl(rawUrl) {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

function safeParseUrl(rawServer) {
  const normalized = normalizeServerUrl(rawServer);
  if (!normalized) return null;
  try {
    return new URL(normalized);
  } catch {
    return null;
  }
}

function extractTokenFromServer(rawServer) {
  const parsed = safeParseUrl(rawServer);
  if (!parsed) return '';
  return String(parsed.searchParams.get('token') ?? '').trim();
}

function buildIngestUrl(rawServer, authToken) {
  const parsed = safeParseUrl(rawServer);
  if (!parsed) return '';

  const path = parsed.pathname.replace(/\/+$/, '');
  let endpointPath = '/api/v1/ingest';

  if (/\/api\/v1\/ingest$/i.test(path)) {
    endpointPath = path;
  } else if (/\/api\/v1\/sources$/i.test(path)) {
    endpointPath = path.replace(/\/sources$/i, '/ingest');
  } else if (/\/api\/v1\/stream$/i.test(path)) {
    endpointPath = path.replace(/\/stream$/i, '/ingest');
  } else if (/\/api\/v1$/i.test(path)) {
    endpointPath = `${path}/ingest`;
  }

  const endpoint = new URL(endpointPath, `${parsed.origin}/`);
  if (authToken) {
    endpoint.searchParams.set('token', authToken);
  }
  return endpoint.toString();
}

function buildAgentTokenIssueUrl(rawServer) {
  const parsed = safeParseUrl(rawServer);
  if (!parsed) return '';

  const path = parsed.pathname.replace(/\/+$/, '');
  let endpointPath = '/api/v1/agent/token';

  if (/\/api\/v1\/agent\/token$/i.test(path)) {
    endpointPath = path;
  } else if (/\/api\/v1\/sources$/i.test(path)) {
    endpointPath = path.replace(/\/sources$/i, '/agent/token');
  } else if (/\/api\/v1\/ingest$/i.test(path)) {
    endpointPath = path.replace(/\/ingest$/i, '/agent/token');
  } else if (/\/api\/v1\/stream$/i.test(path)) {
    endpointPath = path.replace(/\/stream$/i, '/agent/token');
  } else if (/\/api\/v1$/i.test(path)) {
    endpointPath = `${path}/agent/token`;
  }

  return new URL(endpointPath, `${parsed.origin}/`).toString();
}

function buildFrontendSourcesUrl(rawServer, authToken) {
  const parsed = safeParseUrl(rawServer);
  if (!parsed) return '';

  const path = parsed.pathname.replace(/\/+$/, '');
  let endpointPath = '/api/v1/sources';

  if (/\/api\/v1\/sources$/i.test(path)) {
    endpointPath = path;
  } else if (/\/api\/v1\/ingest$/i.test(path)) {
    endpointPath = path.replace(/\/ingest$/i, '/sources');
  } else if (/\/api\/v1\/stream$/i.test(path)) {
    endpointPath = path.replace(/\/stream$/i, '/sources');
  } else if (/\/api\/v1$/i.test(path)) {
    endpointPath = `${path}/sources`;
  }

  const endpoint = new URL(endpointPath, `${parsed.origin}/`);
  if (authToken) {
    endpoint.searchParams.set('token', authToken);
  }
  return endpoint.toString();
}

function maskSensitiveUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.searchParams.has('token')) {
      parsed.searchParams.set('token', '***');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

async function tryLoadConfig(rawPath, required) {
  const trimmed = toNonEmptyString(rawPath);
  if (!trimmed) return { data: {}, path: '' };

  const absPath = resolve(process.cwd(), trimmed);
  try {
    const raw = await readFile(absPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Config must be a JSON object');
    }
    return { data: parsed, path: absPath };
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    if (!required && code === 'ENOENT') {
      return { data: {}, path: '' };
    }
    throw new Error(`Failed to load config ${absPath}: ${String(error)}`);
  }
}

const explicitConfigPath = toNonEmptyString(values.config) || toNonEmptyString(process.env.LOG_AGENT_CONFIG);
const configPath = explicitConfigPath || DEFAULT_CONFIG_PATH;
const { data: fileConfig, path: loadedConfigPath } = await tryLoadConfig(configPath, Boolean(explicitConfigPath));

const filePath = toNonEmptyString(values.file) || toNonEmptyString(fileConfig.file);
const serverRaw = toNonEmptyString(values.server) || toNonEmptyString(fileConfig.server);
const sourceId = sanitizeSourceId(values.source) || sanitizeSourceId(fileConfig.source) || buildDefaultSourceId();
const configuredToken = toNonEmptyString(values.token) || toNonEmptyString(fileConfig.token) || extractTokenFromServer(serverRaw);
const autoToken = parseBoolean(values.autoToken ?? fileConfig.autoToken, true);
const bootstrapToken =
  toNonEmptyString(values.bootstrapToken) ||
  toNonEmptyString(fileConfig.bootstrapToken) ||
  toNonEmptyString(process.env.REALTIME_BOOTSTRAP_TOKEN);

const startModeRaw = toNonEmptyString(values.start) || toNonEmptyString(fileConfig.start) || 'end';
const startMode = startModeRaw.toLowerCase();
const intervalMs = parsePositiveInt(values.interval || fileConfig.interval, 1000, 200);
const batchSize = parsePositiveInt(values.batch || fileConfig.batch, 200, 1);
const maxReadBytes = parsePositiveInt(values.maxReadBytes || fileConfig.maxReadBytes, 262144, 4096);
const maxPendingLines = parsePositiveInt(values.maxPendingLines || fileConfig.maxPendingLines, 50000, 1000);

if (!filePath || !serverRaw) {
  usage();
  process.exit(1);
}

if (startMode !== 'start' && startMode !== 'end') {
  console.error('[agent] --start must be "start" or "end"');
  process.exit(1);
}

let agentToken = configuredToken;
let viewerToken = configuredToken;
let ingestUrl = buildIngestUrl(serverRaw, agentToken);
const tokenIssueUrl = buildAgentTokenIssueUrl(serverRaw);
if (!ingestUrl) {
  console.error('[agent] invalid --server');
  process.exit(1);
}
let frontendSourcesUrl = buildFrontendSourcesUrl(serverRaw, viewerToken);

const filePathPattern = filePath;
const latestMarker = '{latest}';
const isLatestTemplate = filePathPattern.includes(latestMarker);
let cursor = 0;
let carry = '';
let pendingLines = [];
let stopped = false;
let droppedLineNoticeShown = false;
let activeFilePath = '';
let waitingFileLogged = false;

async function readRange(fileToRead, startOffset, length) {
  const fileHandle = await open(fileToRead, 'r');
  try {
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await fileHandle.read(buffer, 0, length, startOffset);
    return {
      bytesRead,
      text: buffer.subarray(0, bytesRead).toString('utf8'),
    };
  } finally {
    await fileHandle.close();
  }
}

async function resolveActivePath() {
  if (!isLatestTemplate) {
    try {
      const fileStat = await stat(filePathPattern);
      if (fileStat.isFile()) {
        return filePathPattern;
      }
      return '';
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
      if (code === 'ENOENT') {
        return '';
      }
      throw error;
    }
  }

  const [prefix, suffix] = filePathPattern.split(latestMarker);
  if (!prefix) {
    return '';
  }

  let entries;
  try {
    entries = await readdir(prefix, { withFileTypes: true });
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    if (code === 'ENOENT') {
      return '';
    }
    throw error;
  }

  const folderNames = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => b.localeCompare(a));

  for (const folderName of folderNames) {
    const candidate = `${prefix}${folderName}${suffix}`;
    try {
      const fileStat = await stat(candidate);
      if (fileStat.isFile()) {
        return candidate;
      }
    } catch {
      // Ignore missing files in this folder and continue.
    }
  }

  return '';
}

async function ensureActiveFileReady() {
  const nextPath = await resolveActivePath();
  if (!nextPath) {
    if (!waitingFileLogged) {
      if (isLatestTemplate) {
        console.log(`[agent] waiting for file matching template: ${filePathPattern}`);
      } else {
        console.log(`[agent] waiting for file: ${filePathPattern}`);
      }
      waitingFileLogged = true;
    }
    return false;
  }

  waitingFileLogged = false;
  if (activeFilePath === nextPath) {
    return true;
  }

  activeFilePath = nextPath;
  const currentStat = await stat(activeFilePath);
  cursor = startMode === 'start' ? 0 : currentStat.size;
  carry = '';
  console.log(`[agent] active file switched: ${activeFilePath}`);
  console.log(`[agent] cursor reset to ${cursor} (${startMode})`);
  return true;
}

function bufferLinesFromText(text) {
  if (!text) return;

  const merged = `${carry}${text}`;
  const parts = merged.split(/\r?\n/);
  const endsWithBreak = /\r?\n$/.test(merged);
  carry = endsWithBreak ? '' : (parts.pop() ?? '');

  for (const line of parts) {
    const normalized = line.replace(/\r$/, '');
    if (!normalized.trim()) continue;
    pendingLines.push(normalized);
  }

  if (pendingLines.length > maxPendingLines) {
    const overflow = pendingLines.length - maxPendingLines;
    pendingLines = pendingLines.slice(-maxPendingLines);
    if (!droppedLineNoticeShown) {
      console.warn(
        `[agent] pending queue exceeded ${maxPendingLines}; dropped ${overflow} oldest lines`
      );
      droppedLineNoticeShown = true;
    }
  } else {
    droppedLineNoticeShown = false;
  }
}

async function sendBatch(lines) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(ingestUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(agentToken ? { 'X-Log-Token': agentToken } : {}),
      },
      body: JSON.stringify({
        sourceId,
        lines,
        ...(agentToken ? { token: agentToken } : {}),
      }),
    });

    if (response.ok) {
      return;
    }

    const body = await response.text();
    if (response.status === 401 && autoToken && attempt === 0) {
      await requestDynamicTokens('ingest_401');
      continue;
    }
    if (response.status === 401) {
      throw new Error(`HTTP 401 Unauthorized: ${body}. Check token config or auto-token bootstrap.`);
    }
    throw new Error(`HTTP ${response.status} ${response.statusText}: ${body}`);
  }
}

async function requestDynamicTokens(reason) {
  if (!tokenIssueUrl) {
    throw new Error('Invalid token issue URL');
  }

  const issueToken = bootstrapToken || configuredToken;
  const response = await fetch(tokenIssueUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(issueToken ? { 'X-Log-Token': issueToken } : {}),
    },
    body: JSON.stringify({
      sourceId,
      ...(issueToken ? { token: issueToken } : {}),
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Failed to issue token (${reason}): HTTP ${response.status} ${response.statusText} ${text}`);
  }

  const payload = await response.json();
  if (!payload || typeof payload !== 'object') {
    throw new Error(`Invalid token payload (${reason})`);
  }

  const nextAgentToken = toNonEmptyString(payload.agentToken);
  const nextViewerToken = toNonEmptyString(payload.viewerToken);
  if (!nextAgentToken || !nextViewerToken) {
    throw new Error(`Missing token fields in response (${reason})`);
  }

  agentToken = nextAgentToken;
  viewerToken = nextViewerToken;
  ingestUrl = toNonEmptyString(payload.ingestUrl) || buildIngestUrl(serverRaw, agentToken);
  frontendSourcesUrl = toNonEmptyString(payload.sourcesUrl) || buildFrontendSourcesUrl(serverRaw, viewerToken);
}

async function flushQueue() {
  while (!stopped && pendingLines.length > 0) {
    const batch = pendingLines.slice(0, batchSize);
    await sendBatch(batch);
    pendingLines = pendingLines.slice(batch.length);
    console.log(`[agent] pushed ${batch.length} lines (pending=${pendingLines.length})`);
  }
}

async function initializeCursor() {
  if (loadedConfigPath) {
    console.log(`[agent] loaded config: ${loadedConfigPath}`);
  }

  if (autoToken) {
    try {
      await requestDynamicTokens('startup');
      console.log('[agent] dynamic token issued from server');
    } catch (error) {
      console.warn(`[agent] dynamic token issue failed, fallback to static token: ${String(error)}`);
    }
  }

  console.log(
    `[agent] watch=${filePathPattern} source=${sourceId} mode=${startMode} interval=${intervalMs}ms`
  );
  console.log(`[agent] autoToken=${autoToken ? 'on' : 'off'}`);
  console.log(`[agent] ingest=${maskSensitiveUrl(ingestUrl)}`);
  if (frontendSourcesUrl) {
    console.log('[agent] front-end paste values:');
    console.log(`[agent]   在线服务: ${frontendSourcesUrl}`);
    console.log(`[agent]   源ID: ${sourceId}`);
    console.log(`[agent]   Token: ${viewerToken || '(空)'}`);
  }
}

async function readNewContent() {
  if (!activeFilePath) {
    return;
  }

  const currentStat = await stat(activeFilePath);
  if (currentStat.size < cursor) {
    console.warn('[agent] detected file truncation/rotation, restart from beginning');
    cursor = 0;
    carry = '';
  }

  if (currentStat.size === cursor) {
    return;
  }

  let readOffset = cursor;
  while (readOffset < currentStat.size) {
    const nextLength = Math.min(maxReadBytes, currentStat.size - readOffset);
    const { bytesRead, text } = await readRange(activeFilePath, readOffset, nextLength);
    if (bytesRead <= 0) break;
    readOffset += bytesRead;
    bufferLinesFromText(text);
  }
  cursor = readOffset;
}

async function run() {
  await initializeCursor();

  while (!stopped) {
    try {
      const ready = await ensureActiveFileReady();
      if (ready) {
        await readNewContent();
        await flushQueue();
      }
    } catch (error) {
      console.warn('[agent] poll failed:', error);
    }

    if (stopped) break;
    await sleep(intervalMs);
  }

  try {
    await flushQueue();
  } catch (error) {
    console.warn('[agent] flush on exit failed:', error);
  }
  console.log('[agent] stopped');
}

process.on('SIGINT', () => {
  stopped = true;
});
process.on('SIGTERM', () => {
  stopped = true;
});

run().catch((error) => {
  console.error('[agent] fatal:', error);
  process.exit(1);
});
