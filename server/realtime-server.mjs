#!/usr/bin/env node

import http from 'node:http';
import { randomBytes } from 'node:crypto';

const PORT = Number.parseInt(process.env.REALTIME_PORT ?? process.env.PORT ?? '8787', 10);
const TOKEN = (process.env.REALTIME_TOKEN ?? '').trim();
const BOOTSTRAP_TOKEN = (process.env.REALTIME_BOOTSTRAP_TOKEN ?? '').trim();
const ALLOW_ORIGIN = process.env.REALTIME_ALLOW_ORIGIN ?? '*';
const BUFFER_SIZE = Math.max(
  100,
  Number.parseInt(process.env.REALTIME_BUFFER_SIZE ?? '5000', 10) || 5000
);
const INVALIDATE_VIEWER_ON_DISCONNECT = ['1', 'true', 'yes', 'on'].includes(
  String(process.env.REALTIME_INVALIDATE_VIEWER_ON_DISCONNECT ?? '').trim().toLowerCase()
);
const SESSION_TTL_MS = Math.max(
  60_000,
  Number.parseInt(process.env.REALTIME_SESSION_TTL_MS ?? `${6 * 60 * 60 * 1000}`, 10) || 6 * 60 * 60 * 1000
);
const BODY_LIMIT_BYTES = 2 * 1024 * 1024;

/** @type {Map<string, Set<http.ServerResponse>>} */
const clientsBySource = new Map();
/** @type {Map<string, string[]>} */
const replayBySource = new Map();
/**
 * sourceId -> { sourceId, agentToken, viewerToken, expiresAt }
 * @type {Map<string, {sourceId: string; agentToken: string; viewerToken: string; expiresAt: number}>}
 */
const sessionsBySource = new Map();
/**
 * token -> { sourceId, role: 'agent'|'viewer' }
 * @type {Map<string, {sourceId: string; role: 'agent' | 'viewer'}>}
 */
const tokenIndex = new Map();

function nowMs() {
  return Date.now();
}

function makeToken() {
  return randomBytes(24).toString('hex');
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', ALLOW_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Log-Token');
}

function sendJson(res, statusCode, payload) {
  setCorsHeaders(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function sanitizeLines(lines) {
  if (!Array.isArray(lines)) return [];
  return lines
    .filter((line) => typeof line === 'string')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => Boolean(line.trim()));
}

function parseChunk(chunk) {
  if (typeof chunk !== 'string') return [];
  return chunk
    .split(/\r?\n/)
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => Boolean(line.trim()));
}

function extractToken(req, url, bodyToken) {
  const headerToken = String(req.headers['x-log-token'] ?? '').trim();
  const queryToken = String(url.searchParams.get('token') ?? '').trim();
  const requestBodyToken = typeof bodyToken === 'string' ? bodyToken.trim() : '';
  return headerToken || queryToken || requestBodyToken;
}

function cleanupExpiredSessions() {
  const now = nowMs();
  for (const [sourceId, session] of sessionsBySource.entries()) {
    if (session.expiresAt > now) continue;
    tokenIndex.delete(session.agentToken);
    if (session.viewerToken) {
      tokenIndex.delete(session.viewerToken);
    }
    sessionsBySource.delete(sourceId);
  }
}

function getTokenRecord(token) {
  if (!token) return null;
  cleanupExpiredSessions();
  const record = tokenIndex.get(token);
  if (!record) return null;
  const session = sessionsBySource.get(record.sourceId);
  if (!session || session.expiresAt <= nowMs()) {
    tokenIndex.delete(token);
    return null;
  }
  if (record.role === 'agent' && session.agentToken !== token) return null;
  if (record.role === 'viewer' && session.viewerToken !== token) return null;
  return record;
}

function invalidateViewerToken(sourceId) {
  const session = sessionsBySource.get(sourceId);
  if (!session || !session.viewerToken) return;
  tokenIndex.delete(session.viewerToken);
  session.viewerToken = '';
}

function issueSession(sourceId) {
  cleanupExpiredSessions();

  const existing = sessionsBySource.get(sourceId);
  if (existing) {
    tokenIndex.delete(existing.agentToken);
    if (existing.viewerToken) {
      tokenIndex.delete(existing.viewerToken);
    }
    sessionsBySource.delete(sourceId);
  }

  const agentToken = makeToken();
  const viewerToken = makeToken();
  const expiresAt = nowMs() + SESSION_TTL_MS;

  const session = {
    sourceId,
    agentToken,
    viewerToken,
    expiresAt,
  };
  sessionsBySource.set(sourceId, session);
  tokenIndex.set(agentToken, { sourceId, role: 'agent' });
  tokenIndex.set(viewerToken, { sourceId, role: 'viewer' });
  return session;
}

function isStaticToken(token) {
  return Boolean(TOKEN) && token === TOKEN;
}

function canIssueToken(token) {
  if (BOOTSTRAP_TOKEN) {
    return token === BOOTSTRAP_TOKEN;
  }
  if (TOKEN) {
    return token === TOKEN;
  }
  return true;
}

function isIngestAuthorized(sourceId, token) {
  if (isStaticToken(token)) return true;
  const record = getTokenRecord(token);
  return Boolean(record && record.role === 'agent' && record.sourceId === sourceId);
}

function authorizeSources(token) {
  if (!TOKEN && sessionsBySource.size === 0) {
    return { ok: true, scope: 'all', sourceId: null };
  }
  if (isStaticToken(token)) {
    return { ok: true, scope: 'all', sourceId: null };
  }
  const record = getTokenRecord(token);
  if (!record) return { ok: false };
  return { ok: true, scope: 'single', sourceId: record.sourceId };
}

function authorizeStream(sourceId, token) {
  if (isStaticToken(token)) {
    return { ok: true, dynamicViewer: false };
  }
  const record = getTokenRecord(token);
  if (!record || record.role !== 'viewer' || record.sourceId !== sourceId) {
    return { ok: false };
  }
  return { ok: true, dynamicViewer: true };
}

function getOrCreateClients(sourceId) {
  let set = clientsBySource.get(sourceId);
  if (!set) {
    set = new Set();
    clientsBySource.set(sourceId, set);
  }
  return set;
}

function appendReplay(sourceId, lines) {
  const previous = replayBySource.get(sourceId) ?? [];
  const next = previous.concat(lines);
  if (next.length > BUFFER_SIZE) {
    replayBySource.set(sourceId, next.slice(-BUFFER_SIZE));
    return;
  }
  replayBySource.set(sourceId, next);
}

function writeSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function broadcast(sourceId, lines) {
  const clients = clientsBySource.get(sourceId);
  if (!clients || clients.size === 0) {
    return 0;
  }

  const data = JSON.stringify({ sourceId, lines });
  const dead = [];
  for (const res of clients) {
    try {
      res.write(`data: ${data}\n\n`);
    } catch {
      dead.push(res);
    }
  }

  for (const res of dead) {
    clients.delete(res);
  }
  if (clients.size === 0) {
    clientsBySource.delete(sourceId);
  }
  return clients.size;
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    let raw = '';

    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      total += Buffer.byteLength(chunk);
      if (total > BODY_LIMIT_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function normalizePathname(pathname) {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

function buildUrl(origin, path, params = {}) {
  const url = new URL(path, origin);
  for (const [key, value] of Object.entries(params)) {
    if (!value) continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

const server = http.createServer(async (req, res) => {
  if (!req.url) {
    sendJson(res, 400, { ok: false, error: 'Missing URL' });
    return;
  }

  cleanupExpiredSessions();

  const origin = `http://${req.headers.host ?? '127.0.0.1'}`;
  const url = new URL(req.url, origin);
  const pathname = normalizePathname(url.pathname);

  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && pathname === '/health') {
    sendJson(res, 200, { ok: true, now: nowMs() });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/v1/agent/token') {
    let body;
    try {
      body = await parseBody(req);
    } catch (error) {
      sendJson(res, 400, { ok: false, error: `Invalid JSON body: ${String(error)}` });
      return;
    }

    if (!body || typeof body !== 'object') {
      sendJson(res, 400, { ok: false, error: 'Invalid body' });
      return;
    }

    const token = extractToken(req, url, body.token);
    if (!canIssueToken(token)) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      return;
    }

    const sourceId = typeof body.sourceId === 'string' ? body.sourceId.trim() : '';
    if (!sourceId) {
      sendJson(res, 400, { ok: false, error: 'Missing sourceId' });
      return;
    }

    const session = issueSession(sourceId);
    sendJson(res, 200, {
      ok: true,
      sourceId,
      agentToken: session.agentToken,
      viewerToken: session.viewerToken,
      expiresAt: session.expiresAt,
      ingestUrl: buildUrl(origin, '/api/v1/ingest', { token: session.agentToken }),
      sourcesUrl: buildUrl(origin, '/api/v1/sources', { token: session.viewerToken }),
      streamUrl: buildUrl(origin, '/api/v1/stream', {
        sourceId,
        token: session.viewerToken,
      }),
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/v1/sources') {
    const auth = authorizeSources(extractToken(req, url, undefined));
    if (!auth.ok) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      return;
    }

    const allSources = Array.from(new Set([...replayBySource.keys(), ...clientsBySource.keys()])).sort();
    const scoped = auth.scope === 'all' ? allSources : allSources.filter((sourceId) => sourceId === auth.sourceId);
    const sources = scoped.map((sourceId) => ({
      sourceId,
      subscribers: clientsBySource.get(sourceId)?.size ?? 0,
      replayLines: replayBySource.get(sourceId)?.length ?? 0,
    }));
    sendJson(res, 200, { ok: true, sources });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/v1/stream') {
    const sourceId = String(url.searchParams.get('sourceId') ?? '').trim();
    if (!sourceId) {
      sendJson(res, 400, { ok: false, error: 'Missing sourceId' });
      return;
    }

    const streamToken = extractToken(req, url, undefined);
    const auth = authorizeStream(sourceId, streamToken);
    if (!auth.ok) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      return;
    }

    setCorsHeaders(res);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const clients = getOrCreateClients(sourceId);
    clients.add(res);

    res.write('retry: 2000\n\n');
    writeSse(res, { sourceId, lines: [], type: 'ready' });

    const replay = replayBySource.get(sourceId);
    if (replay && replay.length > 0) {
      writeSse(res, { sourceId, lines: replay, replay: true });
    }

    const keepalive = setInterval(() => {
      res.write(`: ping ${nowMs()}\n\n`);
    }, 25_000);

    req.on('close', () => {
      clearInterval(keepalive);
      const sourceClients = clientsBySource.get(sourceId);
      if (sourceClients) {
        sourceClients.delete(res);
        if (sourceClients.size === 0) {
          clientsBySource.delete(sourceId);
        }
      }
      if (auth.dynamicViewer && INVALIDATE_VIEWER_ON_DISCONNECT) {
        invalidateViewerToken(sourceId);
      }
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/v1/ingest') {
    let body;
    try {
      body = await parseBody(req);
    } catch (error) {
      sendJson(res, 400, { ok: false, error: `Invalid JSON body: ${String(error)}` });
      return;
    }

    if (!body || typeof body !== 'object') {
      sendJson(res, 400, { ok: false, error: 'Invalid body' });
      return;
    }

    const sourceId = typeof body.sourceId === 'string' ? body.sourceId.trim() : '';
    if (!sourceId) {
      sendJson(res, 400, { ok: false, error: 'Missing sourceId' });
      return;
    }

    if (!isIngestAuthorized(sourceId, extractToken(req, url, body.token))) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      return;
    }

    const normalizedLines = sanitizeLines(body.lines);
    const lines = normalizedLines.length > 0 ? normalizedLines : parseChunk(body.chunk);
    if (lines.length === 0) {
      sendJson(res, 200, {
        ok: true,
        accepted: 0,
        subscribers: clientsBySource.get(sourceId)?.size ?? 0,
      });
      return;
    }

    appendReplay(sourceId, lines);
    const subscribers = broadcast(sourceId, lines);
    sendJson(res, 200, {
      ok: true,
      accepted: lines.length,
      sourceId,
      subscribers,
      replayLines: replayBySource.get(sourceId)?.length ?? 0,
    });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not Found' });
});

server.on('clientError', (error, socket) => {
  socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  console.warn('Client error:', error.message);
});

server.listen(PORT, () => {
  console.log(`[realtime-server] listening on http://127.0.0.1:${PORT}`);
  console.log(`[realtime-server] CORS allow-origin: ${ALLOW_ORIGIN}`);
  console.log(`[realtime-server] session TTL: ${SESSION_TTL_MS}ms`);
  console.log(
    `[realtime-server] invalidate viewer token on disconnect: ${INVALIDATE_VIEWER_ON_DISCONNECT ? 'on' : 'off'}`
  );
  if (TOKEN) {
    console.log('[realtime-server] static token auth enabled');
  } else {
    console.log('[realtime-server] static token auth disabled');
  }
  if (BOOTSTRAP_TOKEN) {
    console.log('[realtime-server] bootstrap token required for /api/v1/agent/token');
  }
});

const shutdown = () => {
  console.log('\n[realtime-server] shutting down...');
  server.close(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
