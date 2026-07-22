// 本地存储工具

import type { ColumnConfig, FilterRule, HighlightRule } from '../types/log';
import { DEFAULT_COLUMNS } from '../types/log';

const COLUMNS_STORAGE_KEY = 'log-viewer-columns-v1';
const FILTER_RULES_STORAGE_KEY = 'log-viewer-filter-rules-v1';
const HIGHLIGHT_RULES_STORAGE_KEY = 'log-viewer-highlight-rules-v1';
const REALTIME_MODE_STORAGE_KEY = 'log-viewer-realtime-mode-v1';
const REMOTE_SOURCE_STORAGE_KEY = 'log-viewer-remote-source-v1';
const RIGHT_PANEL_WIDTH_STORAGE_KEY = 'log-viewer-right-panel-width-v1';

export type RealtimeMode = 'local' | 'remote';

export interface RemoteSourceSettings {
  serverUrl: string;
  sourceKey: string;
  token: string;
}

export function saveRightPanelWidth(width: number): void {
  try {
    localStorage.setItem(RIGHT_PANEL_WIDTH_STORAGE_KEY, String(Math.round(width)));
  } catch (e) {
    console.warn('Failed to save right panel width:', e);
  }
}

export function loadRightPanelWidth(): number | null {
  try {
    const value = Number(localStorage.getItem(RIGHT_PANEL_WIDTH_STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch (e) {
    console.warn('Failed to load right panel width:', e);
    return null;
  }
}

export function saveColumns(columns: ColumnConfig[]): void {
  try {
    localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify(columns));
  } catch (e) {
    console.warn('Failed to save column config:', e);
  }
}

export function loadColumns(): ColumnConfig[] | null {
  try {
    const data = localStorage.getItem(COLUMNS_STORAGE_KEY);
    if (!data) return null;
    const parsed = JSON.parse(data) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed as ColumnConfig[];
  } catch (e) {
    console.warn('Failed to load column config:', e);
    return null;
  }
}

export function resetColumns(): ColumnConfig[] {
  localStorage.removeItem(COLUMNS_STORAGE_KEY);
  return DEFAULT_COLUMNS.map(col => ({ ...col }));
}

export function saveFilterRules(rules: FilterRule[]): void {
  try {
    localStorage.setItem(FILTER_RULES_STORAGE_KEY, JSON.stringify(rules));
  } catch (e) {
    console.warn('Failed to save filter rules:', e);
  }
}

export function loadFilterRules(): FilterRule[] | null {
  try {
    const data = localStorage.getItem(FILTER_RULES_STORAGE_KEY);
    if (!data) return null;
    const parsed = JSON.parse(data) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed as FilterRule[];
  } catch (e) {
    console.warn('Failed to load filter rules:', e);
    return null;
  }
}

export function saveHighlightRules(rules: HighlightRule[]): void {
  try {
    localStorage.setItem(HIGHLIGHT_RULES_STORAGE_KEY, JSON.stringify(rules));
  } catch (e) {
    console.warn('Failed to save highlight rules:', e);
  }
}

export function loadHighlightRules(): HighlightRule[] | null {
  try {
    const data = localStorage.getItem(HIGHLIGHT_RULES_STORAGE_KEY);
    if (!data) return null;
    const parsed = JSON.parse(data) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed as HighlightRule[];
  } catch (e) {
    console.warn('Failed to load highlight rules:', e);
    return null;
  }
}

export function saveRealtimeMode(mode: RealtimeMode): void {
  try {
    localStorage.setItem(REALTIME_MODE_STORAGE_KEY, mode);
  } catch (e) {
    console.warn('Failed to save realtime mode:', e);
  }
}

export function loadRealtimeMode(): RealtimeMode | null {
  try {
    const value = localStorage.getItem(REALTIME_MODE_STORAGE_KEY);
    if (value === 'local' || value === 'remote') {
      return value;
    }
    return null;
  } catch (e) {
    console.warn('Failed to load realtime mode:', e);
    return null;
  }
}

export function saveRemoteSourceSettings(settings: RemoteSourceSettings): void {
  try {
    localStorage.setItem(REMOTE_SOURCE_STORAGE_KEY, JSON.stringify(settings));
  } catch (e) {
    console.warn('Failed to save remote source settings:', e);
  }
}

export function loadRemoteSourceSettings(): RemoteSourceSettings | null {
  try {
    const data = localStorage.getItem(REMOTE_SOURCE_STORAGE_KEY);
    if (!data) return null;
    const parsed = JSON.parse(data) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;

    const candidate = parsed as Partial<RemoteSourceSettings>;
    if (typeof candidate.serverUrl !== 'string' || typeof candidate.sourceKey !== 'string') {
      return null;
    }

    return {
      serverUrl: candidate.serverUrl,
      sourceKey: candidate.sourceKey,
      token: typeof candidate.token === 'string' ? candidate.token : '',
    };
  } catch (e) {
    console.warn('Failed to load remote source settings:', e);
    return null;
  }
}

// 合并保存的配置和默认配置（处理新增字段的情况）
export function mergeWithDefaults(saved: ColumnConfig[]): ColumnConfig[] {
  const result: ColumnConfig[] = [];
  const savedMap = new Map(saved.map(c => [c.id, c]));
  
  // 保留保存的配置（只保留仍然存在的列类型）
  for (const savedCol of saved) {
    const defaultCol = DEFAULT_COLUMNS.find(c => c.id === savedCol.id);
    if (defaultCol) {
      // 保留用户的宽度设置，但使用默认标签
      result.push({
        ...defaultCol,
        width: savedCol.width,
        enabled: savedCol.enabled,
      });
    } else if (savedCol.type === 'field') {
      // 保留自定义字段列
      result.push({ ...savedCol });
    }
  }
  
  // 添加新增的默认列
  for (const defaultCol of DEFAULT_COLUMNS) {
    if (!savedMap.has(defaultCol.id)) {
      result.push({ ...defaultCol });
    }
  }
  
  // 按默认顺序排序
  const orderMap = new Map(DEFAULT_COLUMNS.map((c, i) => [c.id, i]));
  result.sort((a, b) => {
    const orderA = orderMap.get(a.id) ?? 999;
    const orderB = orderMap.get(b.id) ?? 999;
    return orderA - orderB;
  });
  
  return result;
}
