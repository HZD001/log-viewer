import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { LogList } from './components/LogList';
import { LogDetail } from './components/LogDetail';
import { RulePanel } from './components/RulePanel';
import { TimeFilter, type TimeRange } from './components/TimeFilter';
import { useRealtimeLogs, type RealtimeConfig, type RealtimeFileHandle } from './hooks/useRealtimeLogs';
import { parseLogs } from './utils/logParser';
import { filterLogs, createDefaultHighlightRule } from './utils/ruleEngine';
import {
  loadColumns,
  saveColumns,
  resetColumns,
  mergeWithDefaults,
  loadFilterRules,
  saveFilterRules,
  loadHighlightRules,
  saveHighlightRules,
  loadRealtimeMode,
  saveRealtimeMode,
  loadRemoteSourceSettings,
  saveRemoteSourceSettings,
  type RealtimeMode,
  type RemoteSourceSettings,
} from './utils/storage';
import type { LogEntry, FilterRule, HighlightRule, LogStats, ColumnConfig } from './types/log';
import { DEFAULT_COLUMNS } from './types/log';
import { Upload, Search, Settings, FileText, X, Clock, Play, Pause, Trash2, GripVertical, Cloud } from 'lucide-react';
import cn from 'classnames';

const SAMPLE_LOGS = '';

type OpenFilePicker = (options?: {
  multiple?: boolean;
}) => Promise<RealtimeFileHandle[]>;

type WindowWithFilePicker = Window & {
  showOpenFilePicker?: OpenFilePicker;
};

function getDefaultHighlightRules(): HighlightRule[] {
  return [
    createDefaultHighlightRule(),
    {
      ...createDefaultHighlightRule(),
      id: 'highlight-warn',
      name: 'WARN高亮',
      condition: { field: 'level', operator: 'equals', value: 'WARN' },
      style: { backgroundColor: '#fff3cd', color: '#856404' },
    },
  ];
}

function App() {
  const [entries, setEntries] = useState<LogEntry[]>(() => parseLogs(SAMPLE_LOGS));
  const [localSourceId, setLocalSourceId] = useState<string | null>(null);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [sourceFileHandle, setSourceFileHandle] = useState<RealtimeFileHandle | null>(null);
  const [sourceCursor, setSourceCursor] = useState(0);
  const [sourceImportError, setSourceImportError] = useState<string | null>(null);
  const [realtimeModeState, setRealtimeModeState] = useState<RealtimeMode>(() => loadRealtimeMode() ?? 'local');
  const [remoteSettingsState, setRemoteSettingsState] = useState<RemoteSourceSettings>(
    () => loadRemoteSourceSettings() ?? { serverUrl: '', sourceKey: '', token: '' }
  );
  const previousRealtimeModeRef = useRef<RealtimeMode | null>(null);

  const [filterRules, setFilterRulesState] = useState<FilterRule[]>(() => loadFilterRules() ?? []);
  const [highlightRules, setHighlightRulesState] = useState<HighlightRule[]>(
    () => loadHighlightRules() ?? getDefaultHighlightRules()
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedEntry, setSelectedEntry] = useState<LogEntry | null>(null);
  const [showRules, setShowRules] = useState(true);
  const [showStats] = useState(true);
  const [timeRange, setTimeRange] = useState<TimeRange>({
    start: null,
    end: null,
    enabled: false,
  });
  
  // Realtime config
  const [realtimeConfig] = useState<RealtimeConfig>({
    enabled: true,
    interval: 1000,
    maxEntries: 10000,
  });
  
  // Auto scroll state
  const [autoScroll, setAutoScroll] = useState(true);
  
  // Column config state
  const [showColumnConfig, setShowColumnConfig] = useState(false);
  const [columns, setColumnsState] = useState<ColumnConfig[]>(() => {
    const saved = loadColumns();
    return saved ? mergeWithDefaults(saved) : DEFAULT_COLUMNS.map(col => ({ ...col }));
  });

  const setRealtimeMode = useCallback((mode: RealtimeMode) => {
    setRealtimeModeState(mode);
    saveRealtimeMode(mode);
  }, []);

  const setRemoteSettings = useCallback(
    (next: RemoteSourceSettings | ((prev: RemoteSourceSettings) => RemoteSourceSettings)) => {
      setRemoteSettingsState(prev => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        saveRemoteSourceSettings(resolved);
        return resolved;
      });
    },
    []
  );

  const remoteSettings = remoteSettingsState;
  const realtimeMode = realtimeModeState;
  const remoteSource = useMemo(() => {
    if (realtimeMode !== 'remote') return null;
    return {
      serverUrl: remoteSettings.serverUrl,
      sourceKey: remoteSettings.sourceKey,
      token: remoteSettings.token,
    };
  }, [realtimeMode, remoteSettings.serverUrl, remoteSettings.sourceKey, remoteSettings.token]);

  const remoteSourceId = useMemo(() => {
    if (realtimeMode !== 'remote') return null;
    const serverUrl = remoteSettings.serverUrl.trim();
    const sourceKey = remoteSettings.sourceKey.trim();
    if (!serverUrl || !sourceKey) return null;
    return `remote:${serverUrl}:${sourceKey}:${remoteSettings.token.trim()}`;
  }, [realtimeMode, remoteSettings.serverUrl, remoteSettings.sourceKey, remoteSettings.token]);

  // Realtime logs hook
  const handleNewEntries = useCallback((newEntries: LogEntry[]) => {
    setEntries(newEntries);
  }, []);

  const activeSourceId = realtimeMode === 'remote' ? remoteSourceId : localSourceId;
  
  const { isRunning, start, stop, clear } = useRealtimeLogs(
    realtimeConfig,
    handleNewEntries,
    {
      mode: realtimeMode,
      sourceId: activeSourceId,
      file: sourceFile,
      fileHandle: sourceFileHandle,
      remote: remoteSource,
      seedEntries: entries,
      seedCursor: sourceCursor,
    }
  );

  useEffect(() => {
    if (previousRealtimeModeRef.current === null) {
      previousRealtimeModeRef.current = realtimeMode;
      return;
    }

    if (previousRealtimeModeRef.current !== realtimeMode && isRunning) {
      stop();
    }
    previousRealtimeModeRef.current = realtimeMode;
  }, [realtimeMode, stop, isRunning]);

  // Save column config
  const setColumns = useCallback((newCols: ColumnConfig[] | ((prev: ColumnConfig[]) => ColumnConfig[])) => {
    setColumnsState(prev => {
      const cols = typeof newCols === 'function' ? newCols(prev) : newCols;
      saveColumns(cols);
      return cols;
    });
  }, []);

  const handleFilterRulesChange = useCallback((rules: FilterRule[]) => {
    setFilterRulesState(rules);
    saveFilterRules(rules);
  }, []);

  const handleHighlightRulesChange = useCallback((rules: HighlightRule[]) => {
    setHighlightRulesState(rules);
    saveHighlightRules(rules);
  }, []);

  const handleResetColumns = useCallback(() => {
    const defaults = resetColumns();
    setColumnsState(defaults);
  }, []);

  const remoteReady = useMemo(() => {
    if (realtimeMode !== 'remote') return false;
    return !!remoteSettings.serverUrl.trim() && !!remoteSettings.sourceKey.trim();
  }, [realtimeMode, remoteSettings.serverUrl, remoteSettings.sourceKey]);

  const canStartRealtime = realtimeMode === 'remote' ? remoteReady : !!sourceFileHandle;

  const handleToggleRealtime = useCallback(() => {
    if (!isRunning && !canStartRealtime) return;
    if (isRunning) stop();
    else start();
  }, [canStartRealtime, isRunning, start, stop]);
  
  const handleClearLogs = useCallback(() => {
    clear();
    setEntries([]);
  }, [clear]);

  const applyImportedFile = useCallback((file: File, text: string, fileHandle: RealtimeFileHandle | null) => {
    const parsed = parseLogs(text);
    setSourceFile(file);
    setSourceFileHandle(fileHandle);
    setSourceCursor(file.size);
    setLocalSourceId(`${file.name}:${file.lastModified}:${file.size}:${Date.now()}`);
    setEntries(parsed);
    setSelectedEntry(null);
    setTimeRange({ start: null, end: null, enabled: false });
  }, []);

  const filteredEntries = useMemo(() => {
    let result = entries;
    
    if (timeRange.enabled && (timeRange.start || timeRange.end)) {
      result = result.filter(entry => {
        const ts = entry.timestamp.getTime();
        if (timeRange.start && ts < timeRange.start.getTime()) return false;
        if (timeRange.end && ts > timeRange.end.getTime()) return false;
        return true;
      });
    }
    
    if (filterRules.some(r => r.enabled)) {
      result = filterLogs(result, filterRules);
    }
    
    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase();
      result = result.filter(e =>
        e.message.toLowerCase().includes(term) ||
        e.service.toLowerCase().includes(term) ||
        e.level.toLowerCase().includes(term) ||
        Object.values(e.fields).some(v => v.toLowerCase().includes(term))
      );
    }
    
    return result;
  }, [entries, filterRules, searchTerm, timeRange]);

  const stats: LogStats = useMemo(() => {
    const byLevel = {} as Record<string, number>;
    entries.forEach(e => {
      byLevel[e.level] = (byLevel[e.level] || 0) + 1;
    });
    return {
      total: entries.length,
      filtered: filteredEntries.length,
      byLevel,
    };
  }, [entries, filteredEntries]);

  const handleFileImport = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const input = event.target;

    if (isRunning) {
      stop();
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const text = String(e.target?.result ?? '');
      applyImportedFile(file, text, null);
      setSourceImportError(
        realtimeMode === 'remote'
          ? '已导入快照文件。当前为在线模式，请点“实时”连接在线源。'
          : '已导入文件。若要实时跟随，请再点“实时授权”。'
      );
    };
    reader.readAsText(file);
    input.value = '';
  }, [applyImportedFile, isRunning, realtimeMode, stop]);

  const handleRealtimeAuthorize = useCallback(async () => {
    const picker = (window as WindowWithFilePicker).showOpenFilePicker;
    if (!picker) {
      setSourceImportError('当前浏览器不支持实时授权，请使用 Chrome/Edge。');
      return;
    }

    try {
      const [handle] = await picker({ multiple: false });
      if (!handle) return;

      if (isRunning) {
        stop();
      }

      const file = await handle.getFile();
      const text = await file.text();
      applyImportedFile(file, text, handle);
      setSourceImportError(null);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      setSourceImportError('实时授权失败，请换个目录/文件后重试。');
      console.warn('Failed to pick realtime file:', error);
    }
  }, [applyImportedFile, isRunning, stop]);

  const realtimeButtonTitle = useMemo(() => {
    if (isRunning) {
      return '停止实时获取';
    }
    if (realtimeMode === 'remote') {
      return remoteReady ? '开始从在线源实时获取' : '请先填写在线服务地址和源ID';
    }
    if (sourceFileHandle) {
      return '开始从已选择文件实时获取';
    }
    if (sourceFile) {
      return '当前文件为兼容导入模式，无法实时跟随';
    }
    return '请先选择日志文件';
  }, [isRunning, realtimeMode, remoteReady, sourceFileHandle, sourceFile]);

  const clearSearch = () => setSearchTerm('');

  return (
    <div className="h-screen flex flex-col bg-gray-100">
      <header className="bg-white border-b border-gray-200 px-4 py-2 flex items-center gap-3 shrink-0">
        <div className="flex items-center gap-2 shrink-0">
          <FileText className="text-blue-600" size={20} />
          <h1 className="text-base font-semibold text-gray-800">日志审查</h1>
        </div>

        <div className="flex-1 max-w-xl">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="搜索日志内容..."
              className="w-full pl-9 pr-8 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {searchTerm && (
              <button
                onClick={clearSearch}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 px-2 py-1.5 bg-gray-100 rounded">
            <Cloud size={14} className="text-gray-500" />
            <select
              value={realtimeMode}
              onChange={(e) => setRealtimeMode(e.target.value as RealtimeMode)}
              className="text-xs bg-transparent text-gray-700 focus:outline-none"
              title="实时来源模式"
            >
              <option value="local">本地文件</option>
              <option value="remote">在线源</option>
            </select>
          </div>

          <TimeFilter timeRange={timeRange} onChange={setTimeRange} />

          <label className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 cursor-pointer transition-colors">
            <Upload size={16} />
            <span>{realtimeMode === 'remote' ? '导入快照' : '导入'}</span>
            <input type="file" accept=".log,.txt" onChange={handleFileImport} className="hidden" />
          </label>

          {realtimeMode === 'local' && (
            <button
              onClick={() => { void handleRealtimeAuthorize(); }}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 text-sm rounded transition-colors",
                sourceFileHandle ? "bg-green-600 text-white hover:bg-green-700" : "bg-amber-100 text-amber-700 hover:bg-amber-200"
              )}
              title={sourceImportError || "为当前文件授权实时读取（支持 Chrome/Edge）"}
            >
              <Upload size={16} />
              <span>{sourceFileHandle ? "已授权实时" : "实时授权"}</span>
            </button>
          )}

          <button
            onClick={() => setShowRules(!showRules)}
            className={cn(
              'flex items-center gap-1.5 px-3 py-1.5 text-sm rounded transition-colors',
              showRules ? 'bg-gray-200 text-gray-800' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            )}
          >
            <Settings size={16} />
            <span>规则</span>
          </button>

          {/* 实时按钮 */}
          <button
            onClick={handleToggleRealtime}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 text-sm rounded font-medium transition-colors",
              isRunning
                ? "bg-red-100 text-red-700 hover:bg-red-200"
                : canStartRealtime
                  ? "bg-green-100 text-green-700 hover:bg-green-200"
                  : sourceFile && realtimeMode === 'local'
                    ? "bg-amber-100 text-amber-700"
                    : "bg-gray-100 text-gray-400 cursor-not-allowed"
            )}
            title={realtimeButtonTitle}
            disabled={!isRunning && !canStartRealtime}
          >
            {isRunning ? <Pause size={16} /> : <Play size={16} />}
            <span>{isRunning ? "停止" : "实时"}</span>
          </button>
          
          {/* 自动滚动开关 */}
          <label 
            className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 text-sm rounded cursor-pointer transition-colors",
              autoScroll ? "bg-blue-100 text-blue-700" : "bg-gray-100 text-gray-600"
            )}
            title="自动滚动到底部"
          >
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
              className="w-4 h-4"
            />
            <span>自动滚动</span>
          </label>
          
          {/* 列配置开关 */}
          <button
            onClick={() => setShowColumnConfig(!showColumnConfig)}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 text-sm rounded transition-colors",
              showColumnConfig ? "bg-blue-100 text-blue-700" : "bg-gray-100 text-gray-600 hover:bg-gray-200"
            )}
          >
            <GripVertical size={16} />
            <span>列设置</span>
          </button>
          
          {/* 清空按钮 */}
          <button
            onClick={handleClearLogs}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-red-600 bg-red-50 hover:bg-red-100 rounded transition-colors"
            title="清空日志"
          >
            <Trash2 size={16} />
            <span>清空</span>
          </button>
        </div>
      </header>

      {realtimeMode === 'remote' && (
        <div className="bg-gray-50 border-b border-gray-200 px-4 py-2 flex flex-wrap items-center gap-2 text-xs shrink-0">
          <span className="text-gray-500 shrink-0">在线服务</span>
          <input
            type="text"
            value={remoteSettings.serverUrl}
            onChange={(e) => setRemoteSettings(prev => ({ ...prev, serverUrl: e.target.value }))}
            placeholder="http://127.0.0.1:8787 或 /api/v1/sources?token=xxx"
            className="w-56 px-2 py-1 border border-gray-300 rounded bg-white text-xs"
          />
          <span className="text-gray-500 shrink-0">源ID</span>
          <input
            type="text"
            value={remoteSettings.sourceKey}
            onChange={(e) => setRemoteSettings(prev => ({ ...prev, sourceKey: e.target.value }))}
            placeholder="prod-worker-1"
            className="w-40 px-2 py-1 border border-gray-300 rounded bg-white text-xs"
          />
          <span className="text-gray-500 shrink-0">Token</span>
          <input
            type="text"
            value={remoteSettings.token}
            onChange={(e) => setRemoteSettings(prev => ({ ...prev, token: e.target.value }))}
            placeholder="可选"
            className="w-36 px-2 py-1 border border-gray-300 rounded bg-white text-xs"
          />
          <span className={cn('text-xs', remoteReady ? 'text-green-600' : 'text-amber-600')}>
            {remoteReady ? '在线源配置已就绪' : '请填写服务地址和源ID'}
          </span>
        </div>
      )}

      {showStats && (
        <div className="bg-gray-50 border-b border-gray-200 px-4 py-1.5 flex items-center gap-4 text-xs shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="text-gray-500">模式:</span>
            <span className="font-medium">{realtimeMode === 'remote' ? '在线源' : '本地文件'}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-gray-500">总日志:</span>
            <span className="font-semibold">{stats.total.toLocaleString()}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-gray-500">已过滤:</span>
            <span className="font-semibold text-blue-600">{stats.filtered.toLocaleString()}</span>
          </div>
          {isRunning && (
            <div className="flex items-center gap-1.5">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
              </span>
              <span className="font-medium text-green-600">实时获取中</span>
            </div>
          )}
          {timeRange.enabled && (timeRange.start || timeRange.end) && (
            <div className="flex items-center gap-1.5">
              <Clock size={12} className="text-gray-400" />
              <span className="text-gray-500">时间:</span>
              <span className="font-medium text-blue-600">
                {timeRange.start?.toLocaleString('zh-CN') || '开始'} ~ {timeRange.end?.toLocaleString('zh-CN') || '结束'}
              </span>
            </div>
          )}
          {Object.entries(stats.byLevel).slice(0, 5).map(([level, count]) => (
            <div key={level} className="flex items-center gap-1">
              <span className="text-gray-500">{level}:</span>
              <span className="font-semibold">{count}</span>
            </div>
          ))}
          {sourceImportError && (
            <div className="text-amber-700 truncate" title={sourceImportError}>
              {sourceImportError}
            </div>
          )}
        </div>
      )}

      <div className="flex-1 flex overflow-hidden min-h-0">
        <div className="flex-1 flex flex-col min-w-0">
          <LogList
            entries={filteredEntries}
            highlightRules={highlightRules}
            selectedId={selectedEntry?.id || null}
            onSelect={setSelectedEntry}
            searchTerm={searchTerm}
            columns={columns}
            onColumnsChange={setColumns}
            onResetColumns={handleResetColumns}
            autoScroll={autoScroll}
            showColumnConfig={showColumnConfig}
          />
        </div>

        {showRules && (
          <div className="w-80 shrink-0">
            <RulePanel
              entries={entries}
              filterRules={filterRules}
              highlightRules={highlightRules}
              onFilterRulesChange={handleFilterRulesChange}
              onHighlightRulesChange={handleHighlightRulesChange}
            />
          </div>
        )}

        <div className={cn(
          'shrink-0 border-l border-gray-200 transition-all duration-300',
          selectedEntry ? 'w-80' : 'w-0 overflow-hidden'
        )}>
          <LogDetail entry={selectedEntry} onClose={() => setSelectedEntry(null)} />
        </div>
      </div>
    </div>
  );
}

export default App;
