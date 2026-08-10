import { useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { LogEntry, HighlightRule, ColumnConfig } from '../types/log';
import { formatTimestamp, getLevelColor, getLevelBgColor } from '../utils/logParser';
import { getHighlightStyle } from '../utils/ruleEngine';
import { getSearchHighlightTerms } from '../utils/searchQuery';
import { X, Eye, EyeOff, RotateCcw } from 'lucide-react';
import cn from 'classnames';

interface LogListProps {
  entries: LogEntry[];
  highlightRules: HighlightRule[];
  selectedId: string | null;
  onSelect: (entry: LogEntry) => void;
  searchTerm: string;
  columns: ColumnConfig[];
  onColumnsChange: (cols: ColumnConfig[] | ((prev: ColumnConfig[]) => ColumnConfig[])) => void;
  onResetColumns: () => void;
  autoScroll: boolean;
  onAutoScrollChange?: (enabled: boolean) => void;
  showColumnConfig: boolean;
}

const ROW_HEIGHT = 28;
const OVERSCAN = 10;
const MIN_COLUMN_WIDTH = 50;

function getAllFieldNames(entries: LogEntry[]): string[] {
  const fields = new Set<string>();
  entries.forEach(e => Object.keys(e.fields).forEach(f => fields.add(f)));
  return Array.from(fields).sort();
}

export function LogList({ 
  entries, 
  highlightRules, 
  selectedId, 
  onSelect, 
  searchTerm,
  columns,
  onColumnsChange,
  onResetColumns,
  autoScroll,
  onAutoScrollChange,
  showColumnConfig,
}: LogListProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [horizontalScrollLeft, setHorizontalScrollLeft] = useState(0);
  const [tableViewportWidth, setTableViewportWidth] = useState(0);
  const [autoFitColumns, setAutoFitColumns] = useState(true);
  const [resizingColumnId, setResizingColumnId] = useState<string | null>(null);
  const columnResizeRef = useRef<{ id: string; startX: number; startWidth: number } | null>(null);

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const enabledColumns = useMemo(() => columns.filter(c => c.enabled), [columns]);
  const allFieldNames = useMemo(() => getAllFieldNames(entries), [entries]);

  const { resolvedColumns, tableWidth } = useMemo(() => {
    const baseColumns = enabledColumns.map((col) => ({
      ...col,
      width: Math.max(MIN_COLUMN_WIDTH, col.width),
    }));
    const baseTotalWidth = baseColumns.reduce((sum, col) => sum + col.width, 0);

    if (baseColumns.length === 0) {
      return { resolvedColumns: [] as Array<ColumnConfig & { renderWidth: number }>, tableWidth: 0 };
    }

    if (!autoFitColumns || tableViewportWidth <= 0 || baseTotalWidth >= tableViewportWidth) {
      return {
        resolvedColumns: baseColumns.map((col) => ({ ...col, renderWidth: col.width })),
        tableWidth: Math.max(baseTotalWidth, tableViewportWidth),
      };
    }

    const extraWidth = tableViewportWidth - baseTotalWidth;
    const stretchableIndexes = baseColumns
      .map((col, index) => (col.type === 'message' || col.type === 'field' ? index : -1))
      .filter((index) => index >= 0);
    const targetIndexes = stretchableIndexes.length > 0
      ? stretchableIndexes
      : [baseColumns.length - 1];
    const targetIndexSet = new Set(targetIndexes);
    const baseExtra = Math.floor(extraWidth / targetIndexes.length);
    let remainder = extraWidth % targetIndexes.length;

    const nextColumns = baseColumns.map((col, index) => {
      if (!targetIndexSet.has(index)) {
        return { ...col, renderWidth: col.width };
      }
      const addition = baseExtra + (remainder > 0 ? 1 : 0);
      if (remainder > 0) {
        remainder -= 1;
      }
      return { ...col, renderWidth: col.width + addition };
    });

    return { resolvedColumns: nextColumns, tableWidth: tableViewportWidth };
  }, [enabledColumns, autoFitColumns, tableViewportWidth]);

  // 检测用户滚动位置（仅更新 isAtBottom 状态，不改变 autoScroll）
  useEffect(() => {
    const element = parentRef.current;
    if (!element) return;

    let rafId: number | null = null;
    let lastScrollLeft = element.scrollLeft;

    const handleScroll = () => {
      if (rafId !== null) return;

      rafId = requestAnimationFrame(() => {
        rafId = null;

        const nextScrollLeft = element.scrollLeft;
        if (lastScrollLeft !== nextScrollLeft) {
          lastScrollLeft = nextScrollLeft;
          setHorizontalScrollLeft(nextScrollLeft);
        }

        const { scrollTop, scrollHeight, clientHeight } = element;
        const nextIsAtBottom = scrollHeight - scrollTop - clientHeight < 24;
        setIsAtBottom((prev) => (prev === nextIsAtBottom ? prev : nextIsAtBottom));
      });
    };

    handleScroll();
    element.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      element.removeEventListener('scroll', handleScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [entries.length]);

  useEffect(() => {
    const element = parentRef.current;
    if (!element) return;

    const updateWidth = () => setTableViewportWidth(element.clientWidth);
    updateWidth();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidth);
      return () => window.removeEventListener('resize', updateWidth);
    }

    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, [entries.length]);

  const scrollToBottom = useCallback(() => {
    if (entries.length === 0) return;
    virtualizer.scrollToIndex(entries.length - 1, { align: 'end' });
  }, [entries.length, virtualizer]);

  // 自动滚动到底部（开启时始终滚动）
  useEffect(() => {
    if (!autoScroll || entries.length === 0) return;
    scrollToBottom();
  }, [entries.length, autoScroll, scrollToBottom]);

  // 当手动开启自动滚动时，滚动到底部
  useEffect(() => {
    if (autoScroll && entries.length > 0) {
      scrollToBottom();
      setIsAtBottom(true);
    }
  }, [autoScroll, entries.length, scrollToBottom]);

  const highlightText = (text: string, search: string): React.ReactNode => {
    if (!search.trim()) return text;
    const terms = getSearchHighlightTerms(search)
      .sort((a, b) => b.length - a.length)
      .map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (terms.length === 0) return text;
    const parts = text.split(new RegExp(`(${terms.join('|')})`, 'gi'));
    return parts.map((part, i) =>
      terms.some(term => new RegExp(`^${term}$`, 'i').test(part))
        ? <mark key={i} className="bg-yellow-300 text-black px-0.5 rounded">{part}</mark>
        : part
    );
  };

  const renderCell = (entry: LogEntry, col: ColumnConfig): React.ReactNode => {
    switch (col.type) {
      case 'timestamp':
        return (
          <span className="text-gray-600 whitespace-nowrap tabular-nums">
            {formatTimestamp(entry.timestamp)}
          </span>
        );
      case 'level':
        return (
          <span
            className="inline-block px-1.5 py-0.5 text-xs font-bold rounded whitespace-nowrap"
            style={{
              color: getLevelColor(entry.level),
              backgroundColor: getLevelBgColor(entry.level),
            }}
          >
            {highlightText(entry.level, searchTerm)}
          </span>
        );
      case 'service':
        return (
          <span className="text-purple-700 truncate" title={entry.service}>
            {highlightText(entry.service, searchTerm)}
          </span>
        );
      case 'message':
        return (
          <span className="truncate" title={entry.message}>
            {highlightText(entry.message, searchTerm)}
          </span>
        );
      case 'field': {
        const value = col.fieldName ? entry.fields[col.fieldName] : '';
        return (
          <span className="text-gray-700 truncate" title={value}>
            {value ? highlightText(value, searchTerm) : '-'}
          </span>
        );
      }
      default:
        return null;
    }
  };

  const addFieldColumn = (fieldName: string) => {
    const newCol: ColumnConfig = {
      id: `col-field-${fieldName}-${Date.now()}`,
      type: 'field',
      label: fieldName,
      fieldName,
      width: 120,
      enabled: true,
    };
    onColumnsChange([...columns, newCol]);
  };

  const removeColumn = (colId: string) => {
    onColumnsChange(columns.filter(c => c.id !== colId));
  };

  const toggleColumn = (colId: string) => {
    onColumnsChange(columns.map(c => 
      c.id === colId ? { ...c, enabled: !c.enabled } : c
    ));
  };

  const resizeColumn = useCallback((colId: string, newWidth: number) => {
    onColumnsChange(currentColumns => currentColumns.map(c =>
      c.id === colId ? { ...c, width: Math.max(MIN_COLUMN_WIDTH, newWidth) } : c
    ));
  }, [onColumnsChange]);

  const handleColumnResizeStart = useCallback((event: React.PointerEvent<HTMLDivElement>, col: ColumnConfig & { renderWidth: number }) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    columnResizeRef.current = { id: col.id, startX: event.clientX, startWidth: col.renderWidth };
    setResizingColumnId(col.id);
  }, []);

  const handleColumnResizeKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>, col: ColumnConfig & { renderWidth: number }) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    resizeColumn(col.id, col.renderWidth + direction * 20);
  }, [resizeColumn]);

  useEffect(() => {
    if (!resizingColumnId) return;

    const handlePointerMove = (event: PointerEvent) => {
      const resize = columnResizeRef.current;
      if (!resize) return;
      resizeColumn(resize.id, resize.startWidth + event.clientX - resize.startX);
    };

    const handlePointerUp = () => {
      columnResizeRef.current = null;
      setResizingColumnId(null);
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
  }, [resizingColumnId, resizeColumn]);

  if (entries.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-gray-500 text-sm">
        暂无日志数据
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-white">
      {/* Header */}
      <div className="border-b border-gray-200 bg-gray-50 text-xs font-medium text-gray-600 shrink-0 overflow-hidden">
        <div
          className="flex items-center"
          style={{
            width: tableWidth > 0 ? `${tableWidth}px` : '100%',
            minWidth: '100%',
            transform: `translateX(-${horizontalScrollLeft}px)`,
          }}
        >
          {resolvedColumns.map((col) => (
            <div
              key={col.id}
              className="relative flex items-center px-2 py-1.5 border-r border-gray-200 shrink-0 overflow-visible"
              style={{ width: col.renderWidth }}
            >
              <span className="min-w-0 flex-1 truncate">{col.label}</span>
              {col.type === 'field' && (
                <button
                  onClick={() => removeColumn(col.id)}
                  className="ml-1 p-0.5 hover:bg-gray-200 rounded opacity-50 hover:opacity-100"
                >
                  <X size={10} />
                </button>
              )}
              <div
                role="separator"
                aria-label={`调整${col.label}列宽`}
                aria-orientation="vertical"
                aria-valuemin={MIN_COLUMN_WIDTH}
                aria-valuenow={Math.round(col.renderWidth)}
                tabIndex={0}
                onPointerDown={(event) => handleColumnResizeStart(event, col)}
                onKeyDown={(event) => handleColumnResizeKeyDown(event, col)}
                className={cn(
                  'group absolute inset-y-0 -right-1 z-10 hidden w-2 cursor-col-resize items-center justify-center outline-none focus:bg-blue-50 md:flex',
                  resizingColumnId === col.id && 'bg-blue-50'
                )}
                title="拖动调整列宽"
              >
                <span className="h-5 w-0.5 rounded-full bg-gray-300 opacity-0 transition-opacity group-hover:opacity-100 group-active:bg-blue-500" />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Column Config Panel */}
      {showColumnConfig && (
        <div className="px-3 py-2 bg-gray-100 border-b border-gray-200 text-xs shrink-0">
          <div className="flex items-start gap-4">
            {/* Existing columns */}
            <div className="flex-1">
              <div className="font-medium text-gray-600 mb-1.5">显示列（点击切换）</div>
              <div className="flex flex-wrap gap-1.5">
                {columns.map(col => (
                  <button
                    key={col.id}
                    onClick={() => toggleColumn(col.id)}
                    className={cn(
                      "flex items-center gap-1 px-2 py-1 rounded border transition-colors",
                      col.enabled 
                        ? "bg-white border-gray-300 text-gray-800" 
                        : "bg-gray-200 border-gray-200 text-gray-400"
                    )}
                  >
                    {col.enabled ? <Eye size={10} /> : <EyeOff size={10} />}
                    <span>{col.label}</span>
                    {col.type === 'field' && (
                      <span 
                        onClick={(e) => { e.stopPropagation(); removeColumn(col.id); }}
                        className="ml-1 text-red-400 hover:text-red-600"
                      >
                        <X size={10} />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
            
            {/* Add field column */}
            {allFieldNames.length > 0 && (
              <div className="w-40">
                <div className="font-medium text-gray-600 mb-1.5">添加字段</div>
                <select
                  onChange={(e) => { if (e.target.value) { addFieldColumn(e.target.value); e.target.value = ''; } }}
                  className="w-full px-2 py-1 border border-gray-300 rounded text-xs bg-white"
                  value=""
                >
                  <option value="">选择字段...</option>
                  {allFieldNames.map(f => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
          
          {/* Column width & reset */}
          <div className="mt-2 pt-2 border-t border-gray-200">
            <div className="flex items-center justify-between mb-1.5">
              <div className="flex items-center gap-3">
                <span className="font-medium text-gray-600">调整列宽</span>
                <label className="flex items-center gap-1 text-gray-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoFitColumns}
                    onChange={(e) => setAutoFitColumns(e.target.checked)}
                    className="w-3.5 h-3.5"
                  />
                  <span>自适应填充</span>
                </label>
              </div>
              <button
                onClick={onResetColumns}
                className="flex items-center gap-1 px-2 py-1 text-red-600 hover:bg-red-50 rounded transition-colors"
                title="恢复默认列配置"
              >
                <RotateCcw size={12} />
                恢复默认
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {enabledColumns.map(col => (
                <div key={col.id} className="flex items-center gap-1">
                  <span className="text-gray-500">{col.label}:</span>
                  <input
                    type="number"
                    value={col.width}
                    onChange={(e) => resizeColumn(col.id, parseInt(e.target.value) || MIN_COLUMN_WIDTH)}
                    className="w-14 px-1 py-0.5 border border-gray-300 rounded text-xs"
                    min={MIN_COLUMN_WIDTH}
                    max={1600}
                  />
                  <span className="text-gray-400">px</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Log List */}
      <div className="flex-1 relative min-h-0">
        <div ref={parentRef} className="log-scroll-area h-full overflow-auto">
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: tableWidth > 0 ? `${tableWidth}px` : '100%',
              minWidth: '100%',
              position: 'relative',
            }}
          >
            {virtualItems.map((virtualItem) => {
              const entry = entries[virtualItem.index];
              const highlightStyle = getHighlightStyle(entry, highlightRules);
              const isSelected = selectedId === entry.id;

              return (
                <div
                  key={entry.id}
                  ref={virtualizer.measureElement}
                  data-index={virtualItem.index}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    height: `${virtualItem.size}px`,
                    transform: `translateY(${virtualItem.start}px)`,
                  }}
                  className={cn(
                    'flex items-center border-b border-gray-100 cursor-pointer text-xs font-mono hover:bg-blue-50 transition-colors',
                    isSelected && 'bg-blue-100 hover:bg-blue-100'
                  )}
                  onClick={() => onSelect(entry)}
                >
                  {resolvedColumns.map(col => (
                    <div
                      key={col.id}
                      className="px-2 py-1 border-r border-gray-100 shrink-0 overflow-hidden"
                      style={{ 
                        width: col.renderWidth,
                        ...((col.type === 'message' || col.type === 'field') ? highlightStyle : {}),
                      }}
                    >
                      {renderCell(entry, col)}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>

        <div className="absolute bottom-4 right-4 z-20 pointer-events-none flex flex-col gap-2">
          <button
            onClick={() => {
              onAutoScrollChange?.(!autoScroll);
              if (!autoScroll) {
                scrollToBottom();
                setIsAtBottom(true);
              }
            }}
            className={`pointer-events-auto px-3 py-1.5 text-white text-xs rounded shadow-lg transition-colors ${
              autoScroll ? 'bg-green-600 hover:bg-green-700' : 'bg-gray-600 hover:bg-gray-700'
            }`}
          >
            {autoScroll ? '✓ 自动滚动' : '自动滚动'}
          </button>
          {!isAtBottom && (
            <button
              onClick={() => {
                scrollToBottom();
                setIsAtBottom(true);
              }}
              className="pointer-events-auto px-3 py-1.5 bg-blue-600 text-white text-xs rounded shadow-lg hover:bg-blue-700 transition-colors"
            >
              滚动到底部
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
