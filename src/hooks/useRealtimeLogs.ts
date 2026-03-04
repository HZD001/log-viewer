import { useState, useEffect, useRef, useCallback } from 'react';
import type { LogEntry } from '../types/log';
import { parseLogLine, parseLogs } from '../utils/logParser';

export interface RealtimeConfig {
  enabled: boolean;
  interval: number; // 毫秒
  maxEntries: number; // 最大保留日志条数
}

export interface RealtimeFileHandle {
  getFile: () => Promise<File>;
}

export interface RemoteRealtimeSource {
  serverUrl: string;
  sourceKey: string;
  token?: string;
}

export interface RealtimeSource {
  mode: 'local' | 'remote';
  sourceId: string | null;
  file: File | null;
  fileHandle: RealtimeFileHandle | null;
  remote: RemoteRealtimeSource | null;
  seedEntries: LogEntry[];
  seedCursor: number;
}

function parseChunkToEntries(chunk: string, carry: string): { entries: LogEntry[]; nextCarry: string } {
  if (!chunk) {
    return { entries: [], nextCarry: carry };
  }

  const merged = `${carry}${chunk}`;
  const lines = merged.split(/\r?\n/);
  const endsWithBreak = /\r?\n$/.test(merged);
  const nextCarry = endsWithBreak ? '' : (lines.pop() ?? '');
  const entries: LogEntry[] = [];

  for (const line of lines) {
    if (!line.trim()) continue;
    const entry = parseLogLine(line);
    if (entry) {
      entries.push(entry);
    }
  }

  return { entries, nextCarry };
}

function normalizeServerUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `http://${trimmed}`;
}

function resolveRemoteEndpoint(remote: RemoteRealtimeSource): { streamUrl: string } {
  const normalizedServer = normalizeServerUrl(remote.serverUrl);
  if (!normalizedServer) {
    throw new Error('Missing remote server URL');
  }

  let parsedServer: URL;
  try {
    parsedServer = new URL(normalizedServer);
  } catch {
    throw new Error('Invalid remote server URL');
  }

  const sourceKey = remote.sourceKey.trim();
  if (!sourceKey) {
    throw new Error('Missing remote source key');
  }

  const path = parsedServer.pathname.replace(/\/+$/, '');
  let streamPath = '/api/v1/stream';
  if (/\/api\/v1\/stream$/i.test(path)) {
    streamPath = path;
  } else if (/\/api\/v1\/sources$/i.test(path)) {
    streamPath = path.replace(/\/sources$/i, '/stream');
  } else if (/\/api\/v1\/ingest$/i.test(path)) {
    streamPath = path.replace(/\/ingest$/i, '/stream');
  } else if (/\/api\/v1$/i.test(path)) {
    streamPath = `${path}/stream`;
  }

  const streamUrl = new URL(streamPath, `${parsedServer.origin}/`);
  streamUrl.searchParams.set('sourceId', sourceKey);

  const explicitToken = (remote.token ?? '').trim();
  const queryToken = String(parsedServer.searchParams.get('token') ?? '').trim();
  const token = explicitToken || queryToken;
  if (token) {
    streamUrl.searchParams.set('token', token);
  }

  return { streamUrl: streamUrl.toString() };
}

function buildRemoteStreamUrl(remote: RemoteRealtimeSource): string {
  return resolveRemoteEndpoint(remote).streamUrl;
}

interface ParsedRemoteEvent {
  lines: string[];
  replay: boolean;
}

function parseRemoteEvent(payload: string): ParsedRemoteEvent {
  const fallbackLines = payload
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!payload.trim()) {
    return { lines: [], replay: false };
  }

  try {
    const parsed = JSON.parse(payload) as unknown;
    if (!parsed || typeof parsed !== 'object') {
      return { lines: fallbackLines, replay: false };
    }

    const message = parsed as {
      lines?: unknown;
      line?: unknown;
      chunk?: unknown;
      replay?: unknown;
    };

    const replay = message.replay === true;

    if (Array.isArray(message.lines)) {
      const lines = message.lines
        .filter((line): line is string => typeof line === 'string')
        .map((line) => line.trim())
        .filter(Boolean);
      return { lines, replay };
    }

    if (typeof message.line === 'string' && message.line.trim()) {
      return { lines: [message.line.trim()], replay };
    }

    if (typeof message.chunk === 'string') {
      const lines = message.chunk
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      return { lines, replay };
    }
  } catch {
    return { lines: fallbackLines, replay: false };
  }

  return { lines: fallbackLines, replay: false };
}

export function useRealtimeLogs(
  config: RealtimeConfig,
  onNewEntries: (entries: LogEntry[]) => void,
  source: RealtimeSource
) {
  const [isRunning, setIsRunning] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const eventSourceUrlRef = useRef<string | null>(null);
  const entriesRef = useRef<LogEntry[]>([]);
  const sourceRef = useRef(source);
  const sourceIdRef = useRef<string | null>(null);
  const fileByteCursorRef = useRef(0);
  const fileCarryRef = useRef('');
  const pollingRef = useRef(false);

  useEffect(() => {
    sourceRef.current = source;
  }, [source]);

  const pushEntries = useCallback((newEntries: LogEntry[]) => {
    if (newEntries.length === 0) return;

    entriesRef.current = [...entriesRef.current, ...newEntries];
    if (entriesRef.current.length > config.maxEntries) {
      entriesRef.current = entriesRef.current.slice(-config.maxEntries);
    }
    onNewEntries([...entriesRef.current]);
  }, [config.maxEntries, onNewEntries]);

  const resetFromSource = useCallback((nextSource: RealtimeSource) => {
    sourceIdRef.current = nextSource.sourceId;
    entriesRef.current = nextSource.seedEntries.slice(-config.maxEntries);
    fileByteCursorRef.current = Math.max(0, nextSource.seedCursor);
    fileCarryRef.current = '';
    onNewEntries([...entriesRef.current]);
  }, [config.maxEntries, onNewEntries]);

  const ensureSourceSynced = useCallback(() => {
    const currentSource = sourceRef.current;
    if (currentSource.sourceId !== sourceIdRef.current) {
      resetFromSource(currentSource);
    }
  }, [resetFromSource]);

  const pollFromFile = useCallback(async () => {
    const currentSource = sourceRef.current;
    const latestFile = currentSource.fileHandle
      ? await currentSource.fileHandle.getFile()
      : currentSource.file;
    if (!latestFile) return;

    const currentCursor = fileByteCursorRef.current;
    const size = latestFile.size;

    // 文件被截断/轮转，重新从头读取
    if (size < currentCursor) {
      const text = await latestFile.text();
      const rebuilt = parseLogs(text).slice(-config.maxEntries);
      entriesRef.current = rebuilt;
      fileByteCursorRef.current = size;
      fileCarryRef.current = '';
      onNewEntries([...entriesRef.current]);
      return;
    }

    if (size === currentCursor) {
      return;
    }

    const chunk = await latestFile.slice(currentCursor, size).text();
    fileByteCursorRef.current = size;
    const { entries, nextCarry } = parseChunkToEntries(chunk, fileCarryRef.current);
    fileCarryRef.current = nextCarry;
    pushEntries(entries);
  }, [config.maxEntries, onNewEntries, pushEntries]);

  const poll = useCallback(async () => {
    if (pollingRef.current) return;
    pollingRef.current = true;

    try {
      ensureSourceSynced();
      await pollFromFile();
    } catch (error) {
      console.warn('Failed to poll realtime logs:', error);
    } finally {
      pollingRef.current = false;
    }
  }, [ensureSourceSynced, pollFromFile]);

  const startRemote = useCallback(() => {
    const currentSource = sourceRef.current;
    const remote = currentSource.remote;
    if (!remote || !currentSource.sourceId) return;

    let streamUrl: string;
    try {
      streamUrl = buildRemoteStreamUrl(remote);
    } catch (error) {
      console.warn('Failed to build remote stream URL:', error);
      return;
    }

    if (eventSourceRef.current && eventSourceUrlRef.current === streamUrl) {
      setIsRunning(true);
      return;
    }

    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
      eventSourceUrlRef.current = null;
    }

    ensureSourceSynced();
    const stream = new EventSource(streamUrl);
    eventSourceRef.current = stream;
    eventSourceUrlRef.current = streamUrl;
    setIsRunning(true);

    stream.onmessage = (event) => {
      const remoteEvent = parseRemoteEvent(event.data);
      if (remoteEvent.lines.length === 0) return;

      const parsedEntries: LogEntry[] = [];
      for (const line of remoteEvent.lines) {
        const entry = parseLogLine(line);
        if (entry) {
          parsedEntries.push(entry);
        }
      }

      if (parsedEntries.length === 0) {
        return;
      }

      if (remoteEvent.replay) {
        entriesRef.current = parsedEntries.slice(-config.maxEntries);
        onNewEntries([...entriesRef.current]);
        return;
      }

      pushEntries(parsedEntries);
    };

    stream.onerror = () => {
      if (stream.readyState === EventSource.CLOSED) {
        eventSourceRef.current = null;
        eventSourceUrlRef.current = null;
        setIsRunning(false);
      }
    };
  }, [config.maxEntries, ensureSourceSynced, onNewEntries, pushEntries]);

  const start = useCallback(() => {
    if (!config.enabled) return;

    const currentSource = sourceRef.current;
    if (!currentSource.sourceId) return;

    if (currentSource.mode === 'remote') {
      startRemote();
      return;
    }

    if (intervalRef.current) return;
    if (!currentSource.file && !currentSource.fileHandle) return;

    ensureSourceSynced();
    setIsRunning(true);

    intervalRef.current = setInterval(() => {
      void poll();
    }, config.interval);

    void poll();
  }, [config.enabled, config.interval, ensureSourceSynced, poll, startRemote]);

  const stop = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
      eventSourceUrlRef.current = null;
    }

    setIsRunning(false);
  }, []);

  const clear = useCallback(() => {
    entriesRef.current = [];
    fileCarryRef.current = '';
    onNewEntries([]);
  }, [onNewEntries]);

  useEffect(() => {
    if (!isRunning) return;
    const currentSource = sourceRef.current;
    if (currentSource.mode !== 'remote') return;
    startRemote();
  }, [isRunning, startRemote, source.mode, source.sourceId, source.remote]);

  useEffect(() => {
    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
    };
  }, []);

  return {
    isRunning,
    start,
    stop,
    clear,
  };
}
