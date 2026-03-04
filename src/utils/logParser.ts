import type { LogEntry, LogLevel } from '../types/log';

// 日志解析正则表达式
// 格式: 2026-03-01 23:34:04.554 INFO collect-worker worker运行中 task=... shop=...
const LOG_PATTERN = /^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3})\s+(\w+)\s+(\S+)\s+(.+)$/;

// 字段解析正则
const FIELD_PATTERN = /(\w+)="([^"]*)"|(\w+)=([^\s]+)/g;

let idCounter = 0;

export function parseLogLine(line: string): LogEntry | null {
  const match = line.trim().match(LOG_PATTERN);
  if (!match) return null;

  const [, timestampStr, level, service, rest] = match;
  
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
    level: level as LogLevel,
    service,
    message: message.replace(/\s+/g, ' ').trim(),
    fields,
    raw: line
  };
}

export function parseLogs(text: string): LogEntry[] {
  const lines = text.split('\n');
  const entries: LogEntry[] = [];
  
  for (const line of lines) {
    const entry = parseLogLine(line);
    if (entry) {
      entries.push(entry);
    }
  }
  
  return entries;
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
