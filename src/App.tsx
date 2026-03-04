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
import { Upload, Search, Settings, FileText, X, Clock, Play, Pause, Trash2, GripVertical, Cloud, Github, BookOpen } from 'lucide-react';
import cn from 'classnames';

const SAMPLE_LOGS = '';
const GITHUB_REPO_URL = (import.meta.env.VITE_GITHUB_REPO as string | undefined) || 'https://github.com/HZD001/log-viewer';

type OpenFilePicker = (options?: {
  multiple?: boolean;
}) => Promise<RealtimeFileHandle[]>;

type WindowWithFilePicker = Window & {
  showOpenFilePicker?: OpenFilePicker;
};

function trimValue(rawValue: string): string {
  return rawValue.trim().replace(/^[`"' ]+|[`"', ]+$/g, '');
}

function parseAgentPasteValues(rawText: string): Partial<RemoteSourceSettings> {
  const text = rawText.trim();
  if (!text) return {};

  let serverUrl = '';
  let sourceKey = '';
  let token = '';

  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const pick = (...keys: string[]) =>
      keys
        .map((key) => parsed[key])
        .find((value) => typeof value === 'string' && String(value).trim()) as string | undefined;

    serverUrl = trimValue(pick('serverUrl', 'server', 'sourcesUrl', '在线服务') ?? '');
    sourceKey = trimValue(pick('sourceKey', 'sourceId', 'source', '源ID') ?? '');
    token = trimValue(pick('token', 'viewerToken', '访问Token') ?? '');
  } catch {
    const lines = text.split(/\r?\n/);
    const extractValue = (patterns: RegExp[]) => {
      for (const line of lines) {
        for (const pattern of patterns) {
          const match = line.match(pattern);
          if (match?.[1]) return trimValue(match[1]);
        }
      }
      return '';
    };

    serverUrl = extractValue([
      /(?:在线服务|serverUrl|sourcesUrl|server)\s*[:：=]\s*(.+)$/i,
    ]);
    sourceKey = extractValue([
      /(?:源ID|sourceId|sourceKey|source)\s*[:：=]\s*(.+)$/i,
    ]);
    token = extractValue([
      /(?:Token|viewerToken)\s*[:：=]\s*(.+)$/i,
    ]);
  }

  if (serverUrl) {
    try {
      const parsedServer = new URL(serverUrl);
      const queryToken = trimValue(String(parsedServer.searchParams.get('token') ?? ''));
      if (!token && queryToken) {
        token = queryToken;
      }
    } catch {
      // noop
    }
  }

  return { serverUrl, sourceKey, token };
}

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
  const [showAgentGuide, setShowAgentGuide] = useState(false);
  const [showRemoteConfigHelp, setShowRemoteConfigHelp] = useState(false);
  const [showAgentPastePanel, setShowAgentPastePanel] = useState(false);
  const [agentPasteText, setAgentPasteText] = useState('');
  const [remoteGuideMessage, setRemoteGuideMessage] = useState<string | null>(null);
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

  const applyAgentPaste = useCallback(() => {
    const parsed = parseAgentPasteValues(agentPasteText);
    if (!parsed.serverUrl && !parsed.sourceKey && !parsed.token) {
      setRemoteGuideMessage('未识别到有效配置，请粘贴 agent 控制台输出或 JSON。');
      return;
    }

    setRemoteSettings((prev) => ({
      serverUrl: parsed.serverUrl || prev.serverUrl,
      sourceKey: parsed.sourceKey || prev.sourceKey,
      token: parsed.token || prev.token,
    }));

    setRemoteGuideMessage('已自动填充在线服务/源ID/Token。');
  }, [agentPasteText, setRemoteSettings]);

  useEffect(() => {
    if (!showAgentGuide) return;

    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowAgentGuide(false);
      }
    };

    window.addEventListener('keydown', onKeydown);
    return () => window.removeEventListener('keydown', onKeydown);
  }, [showAgentGuide]);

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

          <button
            onClick={() => setShowAgentGuide(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded transition-colors"
            title="查看 Agent 使用教程"
          >
            <BookOpen size={16} />
            <span>Agent教程</span>
          </button>

          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-gray-700 bg-gray-100 hover:bg-gray-200 rounded transition-colors"
            title="打开 GitHub 仓库"
          >
            <Github size={16} />
            <span>GitHub</span>
          </a>
        </div>
      </header>

      {realtimeMode === 'remote' && (
        <div className="bg-gray-50 border-b border-gray-200 px-4 py-2 text-xs shrink-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-gray-700">在线源配置</span>
            <button
              onClick={() => setShowRemoteConfigHelp((prev) => !prev)}
              className="px-2 py-1 rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
            >
              {showRemoteConfigHelp ? '收起说明' : '配置说明'}
            </button>
            <button
              onClick={() => setShowAgentPastePanel((prev) => !prev)}
              className="px-2 py-1 rounded bg-blue-50 text-blue-700 hover:bg-blue-100"
            >
              {showAgentPastePanel ? '收起粘贴区' : '粘贴 Agent 输出自动填充'}
            </button>
            <span className={cn('text-xs', remoteReady ? 'text-green-600' : 'text-amber-600')}>
              {remoteReady ? '在线源配置已就绪' : '请填写在线服务和源ID'}
            </span>
            {remoteGuideMessage && (
              <span className="text-xs text-blue-700">{remoteGuideMessage}</span>
            )}
          </div>

          <div className="grid gap-2 md:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="text-gray-500">在线服务</span>
              <input
                type="text"
                value={remoteSettings.serverUrl}
                onChange={(e) => {
                  setRemoteGuideMessage(null);
                  setRemoteSettings(prev => ({ ...prev, serverUrl: e.target.value }));
                }}
                placeholder="http://127.0.0.1:8787 或 /api/v1/sources?token=xxx"
                className="w-full px-2 py-1 border border-gray-300 rounded bg-white text-xs"
              />
              <span className="text-[11px] text-gray-400">配置位置：agent/config.local.json 的 server</span>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-gray-500">源ID</span>
              <input
                type="text"
                value={remoteSettings.sourceKey}
                onChange={(e) => {
                  setRemoteGuideMessage(null);
                  setRemoteSettings(prev => ({ ...prev, sourceKey: e.target.value }));
                }}
                placeholder="mt-multi-collect"
                className="w-full px-2 py-1 border border-gray-300 rounded bg-white text-xs"
              />
              <span className="text-[11px] text-gray-400">配置位置：agent/config.local.json 的 source（或 --source）</span>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-gray-500">Token（可选）</span>
              <input
                type="text"
                value={remoteSettings.token}
                onChange={(e) => {
                  setRemoteGuideMessage(null);
                  setRemoteSettings(prev => ({ ...prev, token: e.target.value }));
                }}
                placeholder="agent 输出的 viewer token"
                className="w-full px-2 py-1 border border-gray-300 rounded bg-white text-xs"
              />
              <span className="text-[11px] text-gray-400">配置位置：agent 启动日志中的 Token 行</span>
            </label>
          </div>

          {showRemoteConfigHelp && (
            <div className="rounded border border-indigo-200 bg-indigo-50/60 px-3 py-2 text-xs text-indigo-900 leading-5">
              <p><strong>谁来配置源ID：</strong>在日志机器上配置 Agent（`agent/config.local.json` 的 `source` 或 `--source`）。</p>
              <p><strong>网页里填什么：</strong>在线服务、源ID、Token 三项都填 Agent 启动后打印的“front-end paste values”。</p>
              <p><strong>匹配规则：</strong>前端“源ID”必须与 Agent 的 `source` 完全一致，否则看不到日志。</p>
            </div>
          )}

          {showAgentPastePanel && (
            <div className="rounded border border-blue-200 bg-blue-50/60 px-3 py-2 space-y-2">
              <p className="text-xs text-blue-900">粘贴 Agent 控制台输出（支持整段文本或 JSON），点击“解析并填充”。</p>
              <textarea
                value={agentPasteText}
                onChange={(e) => {
                  setRemoteGuideMessage(null);
                  setAgentPasteText(e.target.value);
                }}
                placeholder={'[agent] front-end paste values:\n[agent]   在线服务: http://127.0.0.1:8787/api/v1/sources?token=xxx\n[agent]   源ID: mt-multi-collect\n[agent]   Token: xxx'}
                className="w-full min-h-24 px-2 py-1 border border-blue-200 rounded bg-white text-xs font-mono"
              />
              <div className="flex items-center gap-2">
                <button
                  onClick={applyAgentPaste}
                  className="px-2.5 py-1 rounded bg-blue-600 text-white hover:bg-blue-700"
                >
                  解析并填充
                </button>
                <button
                  onClick={() => {
                    setAgentPasteText('');
                    setRemoteGuideMessage(null);
                  }}
                  className="px-2.5 py-1 rounded bg-white text-blue-700 border border-blue-300 hover:bg-blue-100"
                >
                  清空
                </button>
              </div>
            </div>
          )}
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

      {showAgentGuide && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setShowAgentGuide(false)}>
          <div
            className="w-full max-w-3xl max-h-[85vh] overflow-auto bg-white rounded-lg shadow-xl border border-gray-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 bg-white border-b border-gray-200 px-5 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen size={18} className="text-indigo-600" />
                <h2 className="text-base font-semibold text-gray-800">Agent 使用教程</h2>
              </div>
              <button
                onClick={() => setShowAgentGuide(false)}
                className="p-1.5 rounded text-gray-500 hover:text-gray-700 hover:bg-gray-100"
                aria-label="关闭教程"
              >
                <X size={16} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-4 text-sm text-gray-700 leading-6">
              <div>
                <h3 className="font-semibold text-gray-900">1. 启动实时服务（服务端）</h3>
                <pre className="mt-2 bg-gray-900 text-gray-100 rounded p-3 overflow-auto text-xs"><code>npm run realtime:server</code></pre>
              </div>

              <div>
                <h3 className="font-semibold text-gray-900">2. 配置 Agent（日志所在机器）</h3>
                <p className="mt-1 text-gray-600">默认读取 <code>agent/config.local.json</code>。在线服务和源ID都在这里配：</p>
                <pre className="mt-2 bg-gray-900 text-gray-100 rounded p-3 overflow-auto text-xs"><code>{`{
  "file": "/Users/xxx/.../{latest}/collect.log",
  "server": "http://127.0.0.1:8787",
  "source": "mt-multi-collect"
}`}</code></pre>
                <p className="mt-1 text-gray-600"><code>{'{latest}'}</code> 会自动选最新日期目录。</p>
              </div>

              <div>
                <h3 className="font-semibold text-gray-900">3. 启动 Agent</h3>
                <pre className="mt-2 bg-gray-900 text-gray-100 rounded p-3 overflow-auto text-xs"><code>npm run realtime:agent</code></pre>
                <p className="mt-1 text-gray-600">或显式指定配置文件：</p>
                <pre className="mt-2 bg-gray-900 text-gray-100 rounded p-3 overflow-auto text-xs"><code>npm run realtime:agent -- --config ./agent/config.json</code></pre>
              </div>

              <div>
                <h3 className="font-semibold text-gray-900">4. 前端连接在线源</h3>
                <div className="mt-1 text-gray-600 space-y-1">
                  <p>Agent 启动后会打印“前端可粘贴配置”，字段一一对应：</p>
                  <p><code>在线服务</code> ← agent 输出的“在线服务”</p>
                  <p><code>源ID</code> ← agent 的 <code>source</code>（必须完全一致）</p>
                  <p><code>Token</code> ← agent 输出的 Token（可选）</p>
                  <p>页面切到 <code>在线源</code> 填完后，点 <code>实时</code>。</p>
                </div>
              </div>

              <div>
                <h3 className="font-semibold text-gray-900">5. 常见问题</h3>
                <ul className="list-disc pl-5 space-y-1 text-gray-600">
                  <li><code>401 Unauthorized</code>：检查 token 是否过期，重启 Agent 重新获取。</li>
                  <li>没有新日志：确认 file 路径存在且目标进程仍在写入。</li>
                  <li>线上地址正常但没数据：确认服务端可访问、端口放行、source 一致。</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
