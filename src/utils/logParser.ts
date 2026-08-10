import type { LogEntry, LogLevel } from '../types/log';

// 旧格式: 2026-03-01 23:34:04.554 INFO collect-worker 消息
const LEGACY_LOG_PATTERN = /^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3})\s+(\w+)\s+(\S+)\s+(.+)$/;

// 新格式: [2026-07-22 15:07:56.647] [info] (collect-upload) 消息
const BRACKETED_LOG_PATTERN = /^\[(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3})\]\s+\[([^\]]+)\]\s*(?:\(([^)]+)\)\s*)?(.*)$/;

// 字段解析正则
const FIELD_PATTERN = /(\w+)="([^"]*)"|(\w+)=([^\s]+)/g;
const STRUCTURED_FIELD_PATTERN = /^\s*([A-Za-z_][\w.-]*)\s*:\s*(?:"([^"]*)"|'([^']*)'|(\[[^\]]*\])|([^,}\n]+?))\s*,?\s*$/gm;

let idCounter = 0;

function parseStructuredFields(text: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let match: RegExpExecArray | null;
  const pattern = new RegExp(STRUCTURED_FIELD_PATTERN);
  while ((match = pattern.exec(text)) !== null) {
    const value = match[2] ?? match[3] ?? match[4] ?? match[5];
    if (value !== undefined) fields[match[1]] = value.trim();
  }
  return fields;
}

export function parseLogLine(line: string): LogEntry | null {
  const trimmedLine = line.trim();
  const bracketedMatch = trimmedLine.match(BRACKETED_LOG_PATTERN);
  const legacyMatch = trimmedLine.match(LEGACY_LOG_PATTERN);
  if (!bracketedMatch && !legacyMatch) return null;

  let timestampStr: string;
  let level: string;
  let service: string;
  let rest: string;

  if (bracketedMatch) {
    [, timestampStr, level, service = '', rest] = bracketedMatch;

    // 部分新日志未输出 (service)，但消息本身仍是完整的旧格式。
    if (!service) {
      const nestedLegacyMatch = rest.match(LEGACY_LOG_PATTERN);
      if (nestedLegacyMatch) {
        service = nestedLegacyMatch[3];
        rest = nestedLegacyMatch[4];
      }
    }
  } else {
    [, timestampStr, level, service, rest] = legacyMatch!;
  }
  
  // 解析字段
  const fields: Record<string, string> = {};
  let message = rest;
  
  // 尝试提取 payload= 之前的作为消息
  const payloadIndex = rest.indexOf('payload=');
  if (payloadIndex > 0) {
    message = rest.substring(0, payloadIndex).trim();
    const fieldPart = rest.substring(payloadIndex);
    
    // 解析所有字段
    let fieldMatch;
    const fieldRegex = new RegExp(FIELD_PATTERN);
    while ((fieldMatch = fieldRegex.exec(fieldPart)) !== null) {
      const key = fieldMatch[1] || fieldMatch[3];
      const value = fieldMatch[2] !== undefined ? fieldMatch[2] : fieldMatch[4];
      if (key) {
        fields[key] = value;
      }
    }
  }
  
  // 解析其他内联字段 (task, shop, module, url, pid等)
  const inlineFieldPattern = /(\w+)="([^"]*)"|(\w+)=([^\s]+)/g;
  let inlineMatch;
  const msgCopy = message;
  while ((inlineMatch = inlineFieldPattern.exec(msgCopy)) !== null) {
    const key = inlineMatch[1] || inlineMatch[3];
    const value = inlineMatch[2] !== undefined ? inlineMatch[2] : inlineMatch[4];
    if (key && !fields[key]) {
      fields[key] = value;
      // 从消息中移除字段部分
      message = message.replace(inlineMatch[0], '').trim();
    }
  }

  return {
    id: `log-${++idCounter}`,
    timestamp: new Date(timestampStr),
    level: level.toUpperCase() as LogLevel,
    service: service || 'unknown',
    message: message.replace(/\s+/g, ' ').trim(),
    fields,
    raw: line
  };
}

export function appendLogLines(entries: LogEntry[], lines: string[]): LogEntry[] {
  let nextEntries = entries;

  for (const line of lines) {
    if (!line.trim()) continue;

    const entry = parseLogLine(line);
    if (entry) {
      if (nextEntries === entries) nextEntries = [...entries];
      nextEntries.push(entry);
      continue;
    }

    if (nextEntries.length === 0) continue;
    if (nextEntries === entries) nextEntries = [...entries];

    const lastIndex = nextEntries.length - 1;
    const previous = nextEntries[lastIndex];
    const continuationFields = parseStructuredFields(line);
    nextEntries[lastIndex] = {
      ...previous,
      message: `${previous.message}\n${line}`,
      raw: `${previous.raw}\n${line}`,
      fields: { ...previous.fields, ...continuationFields },
    };
  }

  return nextEntries;
}

export function parseLogs(text: string): LogEntry[] {
  return appendLogLines([], text.split(/\r?\n/));
}

export function formatTimestamp(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  const second = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${year}-${month}-${day} ${hour}:${minute}:${second}.${ms}`;
}

export function getLevelColor(level: LogLevel): string {
  const colors: Record<LogLevel, string> = {
    TRACE: '#888888',
    DEBUG: '#6c757d',
    INFO: '#0d6efd',
    WARN: '#ffc107',
    ERROR: '#dc3545',
    FATAL: '#6f42c1'
  };
  return colors[level] || '#333';
}

export function getLevelBgColor(level: LogLevel): string {
  const colors: Record<LogLevel, string> = {
    TRACE: '#f8f9fa',
    DEBUG: '#e9ecef',
    INFO: '#cfe2ff',
    WARN: '#fff3cd',
    ERROR: '#f8d7da',
    FATAL: '#e2d4f0'
  };
  return colors[level] || '#fff';
}
