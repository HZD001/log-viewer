import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ListFilter, X } from 'lucide-react';
import cn from 'classnames';
import type { LogLevel } from '../types/log';
import { getLevelBgColor, getLevelColor } from '../utils/logParser';

interface LevelFilterProps {
  availableLevels: LogLevel[];
  selectedLevels: LogLevel[];
  counts: Partial<Record<LogLevel, number>>;
  onChange: (levels: LogLevel[]) => void;
}

const DEFAULT_LEVEL_ORDER: LogLevel[] = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'];
const PROBLEM_LEVELS: LogLevel[] = ['FATAL', 'ERROR', 'WARN'];

function sortLevels(levels: LogLevel[]): LogLevel[] {
  return [...levels].sort((a, b) => {
    const aIndex = DEFAULT_LEVEL_ORDER.indexOf(a);
    const bIndex = DEFAULT_LEVEL_ORDER.indexOf(b);
    return (aIndex === -1 ? 99 : aIndex) - (bIndex === -1 ? 99 : bIndex);
  });
}

export function LevelFilter({ availableLevels, selectedLevels, counts, onChange }: LevelFilterProps) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [dropdownPos, setDropdownPos] = useState({ top: 0, left: 0 });
  const sortedLevels = sortLevels(availableLevels.length > 0 ? availableLevels : DEFAULT_LEVEL_ORDER);
  const selectedSet = new Set(selectedLevels);
  const hasSelection = selectedLevels.length > 0;

  useEffect(() => {
    if (!isOpen) return;

    const updateDropdownPosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const panelWidth = 260;
      const gap = 8;
      const nextLeft = Math.min(
        Math.max(gap, rect.left),
        Math.max(gap, window.innerWidth - panelWidth - gap)
      );
      setDropdownPos({
        top: rect.bottom + gap,
        left: nextLeft,
      });
    };

    updateDropdownPosition();
    window.addEventListener('resize', updateDropdownPosition);
    window.addEventListener('scroll', updateDropdownPosition, true);
    return () => {
      window.removeEventListener('resize', updateDropdownPosition);
      window.removeEventListener('scroll', updateDropdownPosition, true);
    };
  }, [isOpen]);

  const toggleLevel = (level: LogLevel) => {
    if (selectedSet.has(level)) {
      onChange(selectedLevels.filter((item) => item !== level));
      return;
    }
    onChange(sortLevels([...selectedLevels, level]));
  };

  const applyPreset = (levels: LogLevel[]) => {
    const nextLevels = sortLevels(levels.filter((level) => sortedLevels.includes(level)));
    onChange(nextLevels);
    setIsOpen(false);
  };

  const getDisplayText = () => {
    if (!hasSelection) return '全部级别';
    if (selectedLevels.length <= 2) return selectedLevels.join('/');
    return `${selectedLevels.length}个级别`;
  };

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        onClick={() => setIsOpen((prev) => !prev)}
        className={cn(
          'h-8 inline-flex items-center gap-1.5 px-2.5 rounded border text-xs transition-colors',
          hasSelection
            ? 'bg-rose-50 border-rose-300 text-rose-700'
            : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
        )}
      >
        <ListFilter size={14} />
        <span className="max-w-[120px] truncate">{getDisplayText()}</span>
        <ChevronDown size={14} className={cn('transition-transform', isOpen && 'rotate-180')} />
      </button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />

          <div
            className="fixed w-[260px] bg-white rounded-lg shadow-lg border border-gray-200 z-50 overflow-hidden"
            style={{ top: `${dropdownPos.top}px`, left: `${dropdownPos.left}px` }}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
              <span className="font-medium text-gray-800">级别筛选</span>
              <button
                onClick={() => onChange([])}
                className="flex items-center gap-1 px-2 py-1 text-xs text-gray-500 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
              >
                <X size={13} /> 清除
              </button>
            </div>

            <div className="p-3 border-b border-gray-100">
              <div className="text-xs text-gray-500 mb-2">快速选择</div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  onClick={() => applyPreset(['ERROR', 'FATAL'])}
                  className="px-2 py-1.5 text-xs text-left text-gray-700 hover:bg-gray-100 rounded transition-colors"
                >
                  错误
                </button>
                <button
                  onClick={() => applyPreset(PROBLEM_LEVELS)}
                  className="px-2 py-1.5 text-xs text-left text-gray-700 hover:bg-gray-100 rounded transition-colors"
                >
                  警告+
                </button>
                <button
                  onClick={() => {
                    onChange([]);
                    setIsOpen(false);
                  }}
                  className="px-2 py-1.5 text-xs text-left text-gray-700 hover:bg-gray-100 rounded transition-colors"
                >
                  全部
                </button>
              </div>
            </div>

            <div className="p-2 space-y-1">
              {sortedLevels.map((level) => (
                <label
                  key={level}
                  className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-gray-50 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedSet.has(level)}
                    onChange={() => toggleLevel(level)}
                    className="w-3.5 h-3.5 text-rose-600 rounded focus:ring-rose-500"
                  />
                  <span
                    className="px-1.5 py-0.5 text-xs font-bold rounded min-w-[52px] text-center"
                    style={{ color: getLevelColor(level), backgroundColor: getLevelBgColor(level) }}
                  >
                    {level}
                  </span>
                  <span className="ml-auto text-xs tabular-nums text-gray-500">
                    {(counts[level] ?? 0).toLocaleString()}
                  </span>
                </label>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
