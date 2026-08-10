import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { LogList } from './components/LogList';
import { LogDetail } from './components/LogDetail';
import { RulePanel } from './components/RulePanel';
import { TimeFilter, type TimeRange } from './components/TimeFilter';
import { LevelFilter } from './components/LevelFilter';
import { useRealtimeLogs, type RealtimeConfig, type RealtimeFileHandle } from './hooks/useRealtimeLogs';
import { parseLogs } from './utils/logParser';
import { filterLogs, createDefaultHighlightRule } from './utils/ruleEngine';
import { matchesSearchQuery } from './utils/searchQuery';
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
  loadRightPanelWidth,
  saveRightPanelWidth,
  loadRemoteSourceSettings,
  saveRemoteSourceSettings,
  type RealtimeMode,
  type RemoteSourceSettings,
} from './utils/storage';
import type { LogEntry, FilterRule, HighlightRule, LogStats, ColumnConfig, LogLevel } from './types/log';
import { DEFAULT_COLUMNS } from './types/log';
import { Upload, Search, Settings, FileText, X, Clock, Play, Pause, Trash2, GripVertical, Cloud, Github, BookOpen, MoreHorizontal, UploadCloud } from 'lucide-react';
import cn from 'classnames';

const SAMPLE_LOGS = '';
const GITHUB_REPO_URL = (import.meta.env.VITE_GITHUB_REPO as string | undefined) || 'https://github.com/HZD001/log-viewer';
const DEFAULT_RIGHT_PANEL_WIDTH = 360;
const MIN_RIGHT_PANEL_WIDTH = 280;
const MAX_RIGHT_PANEL_WIDTH = 1000;

function clampRightPanelWidth(width: number): number {
  const viewportMax = Math.max(MIN_RIGHT_PANEL_WIDTH, Math.min(MAX_RIGHT_PANEL_WIDTH, window.innerWidth - 320));
  return Math.min(viewportMax, Math.max(MIN_RIGHT_PANEL_WIDTH, Math.round(width)));
}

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
  const [rightPanelTab, setRightPanelTab] = useState<'none' | 'rules' | 'detail'>('none');
  const [rightPanelWidth, setRightPanelWidth] = useState(() =>
    clampRightPanelWidth(loadRightPanelWidth() ?? DEFAULT_RIGHT_PANEL_WIDTH)
  );
  const [isResizingRightPanel, setIsResizingRightPanel] = useState(false);
  const rightPanelWidthRef = useRef(rightPanelWidth);
  const resizingRightPanelRef = useRef(false);
  const [showAgentGuide, setShowAgentGuide] = useState(false);
  const [showRemoteConfigModal, setShowRemoteConfigModal] = useState(false);
  const [showCompactActions, setShowCompactActions] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [agentPasteText, setAgentPasteText] = useState('');
  const [remoteGuideMessage, setRemoteGuideMessage] = useState<string | null>(null);
  const [showStats] = useState(true);
  const [timeRange, setTimeRange] = useState<TimeRange>({
    start: null,
    end: null,
    enabled: false,
  });
  const [selectedLevels, setSelectedLevels] = useState<LogLevel[]>([]);
  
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
  const dragDepthRef = useRef(0);

  const setRealtimeMode = useCallback((mode: RealtimeMode) => {
    setRealtimeModeState(mode);
    saveRealtimeMode(mode);
  }, []);

  const handleRealtimeModeChange = useCallback((mode: RealtimeMode) => {
    setRealtimeMode(mode);
    setShowCompactActions(false);
    if (mode !== 'remote') {
      setShowRemoteConfigModal(false);
      setRemoteGuideMessage(null);
    }
  }, [setRealtimeMode]);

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
    setSelectedEntry(null);
    setRightPanelTab('none');
  }, [clear]);

  const handleSelectEntry = useCallback((entry: LogEntry) => {
    setSelectedEntry(entry);
    setRightPanelTab('detail');
  }, []);

  const applyImportedFile = useCallback((file: File, text: string, fileHandle: RealtimeFileHandle | null) => {
    const parsed = parseLogs(text);
    setSourceFile(file);
    setSourceFileHandle(fileHandle);
    setSourceCursor(file.size);
    setLocalSourceId(`${file.name}:${file.lastModified}:${file.size}:${Date.now()}`);
    setEntries(parsed);
    setSelectedEntry(null);
    setTimeRange({ start: null, end: null, enabled: false });
    setSelectedLevels([]);
    return parsed.length;
  }, []);

  const filteredEntries = useMemo(() => {
    let result = entries;

    if (selectedLevels.length > 0) {
      const levelSet = new Set(selectedLevels);
      result = result.filter(entry => levelSet.has(entry.level));
    }
    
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
    
    if (searchTerm.trim()) result = result.filter(entry => matchesSearchQuery(entry, searchTerm));
    
    return result;
  }, [entries, filterRules, searchTerm, selectedLevels, timeRange]);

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

  const queryMatchCount = useMemo(
    () => searchTerm.trim() ? entries.filter(entry => matchesSearchQuery(entry, searchTerm)).length : entries.length,
    [entries, searchTerm]
  );

  const availableLevels = useMemo(() => {
    return Array.from(new Set(entries.map((entry) => entry.level)));
  }, [entries]);

  const importLogFile = useCallback((file: File, origin: 'button' | 'drop' = 'button') => {
    if (isRunning) {
      stop();
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const text = String(e.target?.result ?? '');
      const parsedCount = applyImportedFile(file, text, null);
      const actionText = origin === 'drop' ? '拖入' : '导入';
      setSourceImportError(
        parsedCount === 0
          ? '文件读取成功，但未识别到可解析的日志记录。'
          : realtimeMode === 'remote'
            ? `已${actionText} ${parsedCount} 条快照日志。当前为在线模式，请点“实时”连接在线源。`
            : `已${actionText} ${parsedCount} 条日志。本地实时授权暂不可用，请使用在线源模式。`
      );
    };
    reader.readAsText(file);
  }, [applyImportedFile, isRunning, realtimeMode, stop]);

  const handleFileImport = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    importLogFile(file, 'button');
    event.target.value = '';
  }, [importLogFile]);

  useEffect(() => {
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');

    const setDragging = (next: boolean) => {
      dragDepthRef.current = next ? 1 : 0;
      setIsDraggingFiles(next);
    };

    const handleDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingFiles(true);
    };

    const handleDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy';
      }
    };

    const handleDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setDragging(false);
      }
    };

    const handleDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);

      const file = event.dataTransfer?.files?.[0];
      if (file) {
        importLogFile(file, 'drop');
      }
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', handleDrop);

    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('drop', handleDrop);
    };
  }, [importLogFile]);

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
    return '本地实时授权暂不可用，请切换在线源模式';
  }, [isRunning, realtimeMode, remoteReady, sourceFileHandle, sourceFile]);

  const clearSearch = () => setSearchTerm('');

  const toggleDetailPanel = useCallback(() => {
    if (!selectedEntry) return;
    setRightPanelTab((prev) => (prev === 'detail' ? 'none' : 'detail'));
  }, [selectedEntry]);

  const handleRightPanelResizeStart = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    resizingRightPanelRef.current = true;
    setIsResizingRightPanel(true);
  }, []);

  const handleRightPanelResizeKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const direction = event.key === 'ArrowLeft' ? 1 : -1;
    const nextWidth = clampRightPanelWidth(rightPanelWidthRef.current + direction * 20);
    rightPanelWidthRef.current = nextWidth;
    setRightPanelWidth(nextWidth);
    saveRightPanelWidth(nextWidth);
  }, []);

  useEffect(() => {
    if (!isResizingRightPanel) return;

    const handlePointerMove = (event: PointerEvent) => {
      if (!resizingRightPanelRef.current) return;
      const nextWidth = clampRightPanelWidth(window.innerWidth - event.clientX);
      rightPanelWidthRef.current = nextWidth;
      setRightPanelWidth(nextWidth);
    };

    const handlePointerUp = () => {
      if (!resizingRightPanelRef.current) return;
      resizingRightPanelRef.current = false;
      saveRightPanelWidth(rightPanelWidthRef.current);
      setIsResizingRightPanel(false);
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);

    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [isResizingRightPanel]);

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
    if (!showAgentGuide && !showRemoteConfigModal && !showCompactActions) return;

    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowAgentGuide(false);
        setShowRemoteConfigModal(false);
        setShowCompactActions(false);
      }
    };

    window.addEventListener('keydown', onKeydown);
    return () => window.removeEventListener('keydown', onKeydown);
  }, [showAgentGuide, showRemoteConfigModal, showCompactActions]);

  return (
    <div className="h-screen flex flex-col bg-gray-100">
      {isDraggingFiles && (
        <div className="fixed inset-0 z-[60] pointer-events-none flex items-center justify-center bg-blue-950/35 backdrop-blur-[1px]">
          <div className="flex flex-col items-center gap-2 rounded-lg border border-blue-200 bg-white px-5 py-4 shadow-xl">
            <UploadCloud size={28} className="text-blue-600" />
            <div className="text-sm font-medium text-gray-800">松开即可导入日志文件</div>
            <div className="text-xs text-gray-500">支持 .log / .txt</div>
          </div>
        </div>
      )}

      <header className="relative bg-white border-b border-gray-200 px-4 py-2.5 shrink-0">
        <div className="overflow-x-auto">
          <div className="flex items-center gap-2 min-w-full w-max">
            <div className="flex items-center gap-2 shrink-0 pr-1">
              <FileText className="text-blue-600" size={20} />
              <h1 className="text-base font-semibold text-gray-800">日志审查</h1>
            </div>

            <div className="h-8 inline-flex items-center gap-1 px-2.5 bg-gray-100 rounded text-xs shrink-0">
              <Cloud size={14} className="text-gray-500" />
              <select
                value={realtimeMode}
                onChange={(e) => handleRealtimeModeChange(e.target.value as RealtimeMode)}
                className="text-xs bg-transparent text-gray-700 focus:outline-none"
                title="实时来源模式"
              >
                <option value="local">本地文件</option>
                <option value="remote">在线源</option>
              </select>
            </div>

            <div className="relative h-8 w-[320px] shrink-0">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="搜索关键词，或输入 level:ERROR service:collect-upload shopId:216..."
                className="h-8 w-full pl-9 pr-8 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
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

            <div className="shrink-0">
              <TimeFilter timeRange={timeRange} onChange={setTimeRange} />
            </div>

            <div className="shrink-0">
              <LevelFilter
                availableLevels={availableLevels}
                selectedLevels={selectedLevels}
                counts={stats.byLevel}
                onChange={setSelectedLevels}
              />
            </div>

            {realtimeMode === 'remote' && (
              <button
                onClick={() => setShowRemoteConfigModal(true)}
                className={cn(
                  'h-8 inline-flex items-center px-2.5 text-xs rounded border transition-colors shrink-0',
                  remoteReady
                    ? 'border-green-300 text-green-700 bg-green-50 hover:bg-green-100'
                    : 'border-amber-300 text-amber-700 bg-amber-50 hover:bg-amber-100'
                )}
              >
                在线配置
              </button>
            )}

            <label className="h-8 inline-flex items-center gap-1.5 px-2.5 bg-blue-600 text-white text-xs rounded hover:bg-blue-700 cursor-pointer transition-colors shrink-0">
              <Upload size={14} />
              <span>{realtimeMode === 'remote' ? '导入快照' : '导入文件'}</span>
              <input type="file" accept=".log,.txt" onChange={handleFileImport} className="hidden" />
            </label>

            {realtimeMode === 'local' && (
              <>
                {/* 实时授权功能暂时下线，保留占位提示 */}
              <span
                className="h-8 inline-flex items-center px-2.5 text-xs rounded bg-gray-100 text-gray-500 shrink-0"
                title="实时授权功能暂不可用"
              >
                实时授权暂不可用
              </span>
              </>
            )}

            <button
              onClick={handleToggleRealtime}
              className={cn(
                "h-8 inline-flex items-center gap-1.5 px-2.5 text-xs rounded font-medium transition-colors shrink-0",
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
              {isRunning ? <Pause size={14} /> : <Play size={14} />}
              <span>{isRunning ? "停止" : "实时"}</span>
            </button>

            <label
              className={cn(
                "hidden md:inline-flex h-8 items-center gap-1.5 px-2.5 text-xs rounded cursor-pointer transition-colors shrink-0",
                autoScroll ? "bg-blue-100 text-blue-700" : "bg-gray-100 text-gray-600"
              )}
              title="自动滚动到底部"
            >
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
                className="w-3.5 h-3.5"
              />
              <span>自动滚动</span>
            </label>

            <button
              onClick={() => setShowColumnConfig(!showColumnConfig)}
              className={cn(
                "hidden md:inline-flex h-8 items-center gap-1.5 px-2.5 text-xs rounded transition-colors shrink-0",
                showColumnConfig ? "bg-blue-100 text-blue-700" : "bg-gray-100 text-gray-600 hover:bg-gray-200"
              )}
            >
              <GripVertical size={14} />
              <span>列设置</span>
            </button>

            <button
              onClick={() => setRightPanelTab((prev) => (prev === 'rules' ? 'none' : 'rules'))}
              className={cn(
                'hidden md:inline-flex h-8 items-center gap-1.5 px-2.5 text-xs rounded transition-colors shrink-0',
                rightPanelTab === 'rules' ? 'bg-indigo-100 text-indigo-700' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              )}
            >
              <Settings size={14} />
              <span>规则面板</span>
            </button>

            <button
              onClick={toggleDetailPanel}
              disabled={!selectedEntry}
              className={cn(
                'hidden md:inline-flex h-8 items-center gap-1.5 px-2.5 text-xs rounded transition-colors shrink-0',
                !selectedEntry && 'bg-gray-100 text-gray-400 cursor-not-allowed',
                selectedEntry && rightPanelTab === 'detail' && 'bg-indigo-100 text-indigo-700',
                selectedEntry && rightPanelTab !== 'detail' && 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              )}
            >
              <FileText size={14} />
              <span>详情面板</span>
            </button>

            <button
              onClick={handleClearLogs}
              className="hidden md:inline-flex h-8 items-center gap-1.5 px-2.5 text-xs text-red-600 bg-red-50 hover:bg-red-100 rounded transition-colors shrink-0"
              title="清空日志"
            >
              <Trash2 size={14} />
              <span>清空</span>
            </button>

            <button
              onClick={() => setShowAgentGuide(true)}
              className="hidden md:inline-flex h-8 items-center gap-1.5 px-2.5 text-xs text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded transition-colors shrink-0 ml-auto"
              title="查看在线源教程"
            >
              <BookOpen size={14} />
              <span>在线源教程</span>
            </button>

            <button
              onClick={() => setShowCompactActions((prev) => !prev)}
              className="md:hidden h-8 inline-flex items-center gap-1 px-2.5 text-xs text-gray-700 bg-gray-100 hover:bg-gray-200 rounded transition-colors shrink-0 ml-auto"
              title="更多操作"
            >
              <MoreHorizontal size={14} />
              <span>更多</span>
            </button>

            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="hidden md:inline-flex h-8 items-center gap-1.5 px-2.5 text-xs text-gray-700 bg-gray-100 hover:bg-gray-200 rounded transition-colors shrink-0"
              title="打开 GitHub 仓库"
            >
              <Github size={14} />
              <span>GitHub</span>
            </a>
          </div>
        </div>

        {showCompactActions && (
          <>
            <button
              type="button"
              className="fixed inset-0 z-40 md:hidden cursor-default"
              onClick={() => setShowCompactActions(false)}
              aria-label="关闭更多操作菜单"
            />
            <div className="absolute right-4 top-full mt-2 z-50 md:hidden w-56 rounded-lg border border-gray-200 bg-white shadow-lg p-1.5 space-y-1">
              <button
                onClick={() => {
                  setAutoScroll((prev) => !prev);
                  setShowCompactActions(false);
                }}
                className="w-full h-8 px-2 text-left text-xs rounded hover:bg-gray-100 text-gray-700"
              >
                自动滚动：{autoScroll ? '开' : '关'}
              </button>
              <button
                onClick={() => {
                  setShowColumnConfig((prev) => !prev);
                  setShowCompactActions(false);
                }}
                className="w-full h-8 px-2 text-left text-xs rounded hover:bg-gray-100 text-gray-700"
              >
                列设置
              </button>
              <button
                onClick={() => {
                  setRightPanelTab((prev) => (prev === 'rules' ? 'none' : 'rules'));
                  setShowCompactActions(false);
                }}
                className="w-full h-8 px-2 text-left text-xs rounded hover:bg-gray-100 text-gray-700"
              >
                规则面板
              </button>
              <button
                onClick={() => {
                  toggleDetailPanel();
                  setShowCompactActions(false);
                }}
                disabled={!selectedEntry}
                className={cn(
                  'w-full h-8 px-2 text-left text-xs rounded',
                  !selectedEntry && 'text-gray-400 cursor-not-allowed',
                  selectedEntry && 'hover:bg-gray-100 text-gray-700'
                )}
              >
                详情面板
              </button>
              <button
                onClick={() => {
                  handleClearLogs();
                  setShowCompactActions(false);
                }}
                className="w-full h-8 px-2 text-left text-xs rounded hover:bg-red-50 text-red-600"
              >
                清空
              </button>
              <button
                onClick={() => {
                  setShowAgentGuide(true);
                  setShowCompactActions(false);
                }}
                className="w-full h-8 px-2 text-left text-xs rounded hover:bg-indigo-50 text-indigo-700"
              >
                在线源教程
              </button>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noreferrer"
                onClick={() => setShowCompactActions(false)}
                className="w-full h-8 px-2 inline-flex items-center text-xs rounded hover:bg-gray-100 text-gray-700"
              >
                GitHub
              </a>
            </div>
          </>
        )}
      </header>

      {showStats && (
        <div className="bg-gray-50 border-b border-gray-200 px-4 py-1.5 flex flex-wrap items-center gap-2 text-xs shrink-0">
          <span className="px-2 py-0.5 rounded bg-white border border-gray-200 text-gray-700">
            模式：{realtimeMode === 'remote' ? '在线源' : '本地文件'}
          </span>
          <span className="px-2 py-0.5 rounded bg-white border border-gray-200 text-gray-700">
            总日志：<strong>{stats.total.toLocaleString()}</strong>
          </span>
          <span className="px-2 py-0.5 rounded bg-white border border-gray-200 text-blue-700">
            已过滤：<strong>{stats.filtered.toLocaleString()}</strong>
          </span>
          {searchTerm.trim() && (
            <span className="px-2 py-0.5 rounded bg-white border border-gray-200 text-amber-700">
              查询命中：<strong>{queryMatchCount.toLocaleString()}</strong>
            </span>
          )}
          {realtimeMode === 'remote' && (
            <button
              onClick={() => setShowRemoteConfigModal(true)}
              className={cn(
                'px-2 py-0.5 rounded border',
                remoteReady
                  ? 'border-green-300 text-green-700 bg-green-50'
                  : 'border-amber-300 text-amber-700 bg-amber-50'
              )}
            >
              {remoteReady ? '在线配置已完成' : '在线配置待完善'}
            </button>
          )}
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
          {selectedLevels.length > 0 && (
            <div className="flex items-center gap-1.5">
              <span className="text-gray-500">级别:</span>
              <span className="font-medium text-rose-600">{selectedLevels.join('/')}</span>
            </div>
          )}
          {Object.entries(stats.byLevel).slice(0, 5).map(([level, count]) => (
            <span key={level} className="text-gray-600">
              {level}:{count}
            </span>
          ))}
          {sourceImportError && (
            <div className="text-amber-700 truncate max-w-[50vw]" title={sourceImportError}>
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
            onSelect={handleSelectEntry}
            searchTerm={searchTerm}
            columns={columns}
            onColumnsChange={setColumns}
            onResetColumns={handleResetColumns}
            autoScroll={autoScroll}
            onAutoScrollChange={setAutoScroll}
            showColumnConfig={showColumnConfig}
          />
        </div>

        <div
          className={cn(
            'relative shrink-0 border-l border-gray-200 bg-white',
            !isResizingRightPanel && 'transition-all duration-200',
            rightPanelTab === 'none' ? 'w-0 overflow-hidden' : 'w-[92vw] md:w-[var(--right-panel-width)]'
          )}
          style={{ '--right-panel-width': `${rightPanelWidth}px` } as React.CSSProperties}
        >
          {rightPanelTab !== 'none' && (
            <div className="h-full min-h-0 flex flex-col">
              <div
                role="separator"
                aria-label="调整右侧面板宽度"
                aria-orientation="vertical"
                aria-valuemin={MIN_RIGHT_PANEL_WIDTH}
                aria-valuemax={clampRightPanelWidth(MAX_RIGHT_PANEL_WIDTH)}
                aria-valuenow={rightPanelWidth}
                tabIndex={0}
                onPointerDown={handleRightPanelResizeStart}
                onKeyDown={handleRightPanelResizeKeyDown}
                className="group absolute inset-y-0 -left-1 z-10 hidden w-2 cursor-col-resize items-center justify-center outline-none focus:bg-blue-50 md:flex"
                title="拖动调整侧栏宽度"
              >
                <span className="h-10 w-0.5 rounded-full bg-gray-300 opacity-0 transition-opacity group-hover:opacity-100 group-active:bg-blue-500" />
              </div>
              <div className="h-10 px-2 border-b border-gray-200 bg-gray-50 flex items-center justify-between">
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setRightPanelTab('rules')}
                    className={cn(
                      'px-2 py-1 rounded text-xs',
                      rightPanelTab === 'rules' ? 'bg-white text-indigo-700 border border-indigo-200' : 'text-gray-600 hover:bg-white'
                    )}
                  >
                    规则
                  </button>
                  <button
                    onClick={() => selectedEntry && setRightPanelTab('detail')}
                    disabled={!selectedEntry}
                    className={cn(
                      'px-2 py-1 rounded text-xs',
                      !selectedEntry && 'text-gray-400 cursor-not-allowed',
                      selectedEntry && rightPanelTab === 'detail' && 'bg-white text-indigo-700 border border-indigo-200',
                      selectedEntry && rightPanelTab !== 'detail' && 'text-gray-600 hover:bg-white'
                    )}
                  >
                    详情
                  </button>
                </div>
                <button
                  onClick={() => setRightPanelTab('none')}
                  className="p-1 rounded text-gray-500 hover:text-gray-700 hover:bg-white"
                  title="关闭侧栏"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="flex-1 min-h-0">
                {rightPanelTab === 'rules' ? (
                  <RulePanel
                    entries={entries}
                    filterRules={filterRules}
                    highlightRules={highlightRules}
                    onFilterRulesChange={handleFilterRulesChange}
                    onHighlightRulesChange={handleHighlightRulesChange}
                  />
                ) : (
                  <LogDetail
                    entry={selectedEntry}
                    onClose={() => {
                      setSelectedEntry(null);
                      setRightPanelTab('none');
                    }}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {showRemoteConfigModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setShowRemoteConfigModal(false)}>
          <div
            className="w-full max-w-2xl max-h-[85vh] overflow-auto bg-white rounded-lg shadow-xl border border-gray-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 bg-white border-b border-gray-200 px-5 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cloud size={16} className="text-blue-600" />
                <h2 className="text-base font-semibold text-gray-800">在线源配置</h2>
              </div>
              <button
                onClick={() => setShowRemoteConfigModal(false)}
                className="p-1.5 rounded text-gray-500 hover:text-gray-700 hover:bg-gray-100"
                aria-label="关闭在线源配置"
              >
                <X size={16} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-4 text-sm text-gray-700 leading-6">
              <div className="rounded border border-indigo-200 bg-indigo-50/60 px-3 py-2 text-xs text-indigo-900 leading-5">
                <p><strong>配置位置：</strong>日志机器上的 <code>agent/config.local.json</code> 里配置 <code>server</code> 和 <code>source</code>。</p>
                <p><strong>页面填写：</strong>把 Agent 启动后打印的 “front-end paste values” 填到下面。</p>
                <p><strong>关键规则：</strong>前端的源ID必须与 Agent 的 <code>source</code> 完全一致。</p>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-gray-600">在线服务</span>
                  <input
                    type="text"
                    value={remoteSettings.serverUrl}
                    onChange={(e) => {
                      setRemoteGuideMessage(null);
                      setRemoteSettings((prev) => ({ ...prev, serverUrl: e.target.value }));
                    }}
                    placeholder="http://127.0.0.1:8787 或 /api/v1/sources?token=xxx"
                    className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs"
                  />
                  <span className="text-[11px] text-gray-400">来源：agent/config.local.json 的 server</span>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-gray-600">源ID</span>
                  <input
                    type="text"
                    value={remoteSettings.sourceKey}
                    onChange={(e) => {
                      setRemoteGuideMessage(null);
                      setRemoteSettings((prev) => ({ ...prev, sourceKey: e.target.value }));
                    }}
                    placeholder="mt-multi-collect"
                    className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs"
                  />
                  <span className="text-[11px] text-gray-400">来源：agent/config.local.json 的 source（或 --source）</span>
                </label>

                <label className="flex flex-col gap-1 md:col-span-2">
                  <span className="text-gray-600">Token（可选）</span>
                  <input
                    type="text"
                    value={remoteSettings.token}
                    onChange={(e) => {
                      setRemoteGuideMessage(null);
                      setRemoteSettings((prev) => ({ ...prev, token: e.target.value }));
                    }}
                    placeholder="agent 输出的 viewer token"
                    className="w-full px-2 py-1.5 border border-gray-300 rounded bg-white text-xs"
                  />
                  <span className="text-[11px] text-gray-400">来源：agent 启动日志里的 Token 行</span>
                </label>
              </div>

              <div className="rounded border border-blue-200 bg-blue-50/60 px-3 py-2 space-y-2">
                <p className="text-xs text-blue-900">粘贴 Agent 控制台输出（整段文本或 JSON），自动解析填充：</p>
                <textarea
                  value={agentPasteText}
                  onChange={(e) => {
                    setRemoteGuideMessage(null);
                    setAgentPasteText(e.target.value);
                  }}
                  placeholder={'[agent] front-end paste values:\n[agent]   在线服务: http://127.0.0.1:8787/api/v1/sources?token=xxx\n[agent]   源ID: mt-multi-collect\n[agent]   Token: xxx'}
                  className="w-full min-h-24 px-2 py-1 border border-blue-200 rounded bg-white text-xs font-mono"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={applyAgentPaste}
                    className="px-2.5 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 text-xs"
                  >
                    解析并填充
                  </button>
                  <button
                    onClick={() => {
                      setAgentPasteText('');
                      setRemoteGuideMessage(null);
                    }}
                    className="px-2.5 py-1 rounded bg-white text-blue-700 border border-blue-300 hover:bg-blue-100 text-xs"
                  >
                    清空粘贴区
                  </button>
                  {remoteGuideMessage && <span className="text-xs text-blue-700">{remoteGuideMessage}</span>}
                </div>
              </div>

              <div className="flex items-center justify-end">
                <button
                  onClick={() => setShowRemoteConfigModal(false)}
                  className="px-3 py-1.5 rounded bg-gray-800 text-white hover:bg-black text-xs"
                >
                  完成
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showAgentGuide && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setShowAgentGuide(false)}>
          <div
            className="w-full max-w-3xl max-h-[85vh] overflow-auto bg-white rounded-lg shadow-xl border border-gray-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 bg-white border-b border-gray-200 px-5 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen size={18} className="text-indigo-600" />
                <h2 className="text-base font-semibold text-gray-800">在线源教程</h2>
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
