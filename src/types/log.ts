// 日志类型定义

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL' | 'TRACE';

export interface LogEntry {
  id: string;
  timestamp: Date;
  level: LogLevel;
  service: string;
  message: string;
  fields: Record<string, string>;
  raw: string;
}

export interface FilterRule {
  id: string;
  name: string;
  enabled: boolean;
  type: 'include' | 'exclude';
  conditions: RuleCondition[];
}

export interface RuleCondition {
  field: 'level' | 'service' | 'message' | 'field';
  operator: 'equals' | 'contains' | 'regex' | 'startsWith' | 'endsWith';
  value: string;
  fieldName?: string;
}

export interface HighlightRule {
  id: string;
  name: string;
  enabled: boolean;
  condition: RuleCondition;
  style: {
    backgroundColor?: string;
    color?: string;
    fontWeight?: 'normal' | 'bold';
  };
}

export interface LogStats {
  total: number;
  filtered: number;
  byLevel: Record<LogLevel, number>;
}

// 列配置
export type ColumnType = 'timestamp' | 'level' | 'service' | 'message' | 'field';

export interface ColumnConfig {
  id: string;
  type: ColumnType;
  label: string;
  width: number;
  enabled: boolean;
  fieldName?: string; // 当 type === 'field' 时使用
}

export const DEFAULT_COLUMNS: ColumnConfig[] = [
  { id: 'col-ts', type: 'timestamp', label: '时间', width: 180, enabled: true },
  { id: 'col-level', type: 'level', label: '级别', width: 60, enabled: true },
  { id: 'col-service', type: 'service', label: '服务', width: 120, enabled: true },
  { id: 'col-msg', type: 'message', label: '消息', width: 400, enabled: true },
];
