import { useState, useEffect, useRef } from 'react';
import { Calendar, X, ChevronDown } from 'lucide-react';
import cn from 'classnames';

export interface TimeRange {
  start: Date | null;
  end: Date | null;
  enabled: boolean;
}

interface TimeFilterProps {
  timeRange: TimeRange;
  onChange: (range: TimeRange) => void;
}

const PRESET_RANGES = [
  { label: '最近5分钟', minutes: 5 },
  { label: '最近15分钟', minutes: 15 },
  { label: '最近30分钟', minutes: 30 },
  { label: '最近1小时', minutes: 60 },
  { label: '最近2小时', minutes: 120 },
  { label: '最近3小时', minutes: 180 },
  { label: '最近6小时', minutes: 360 },
  { label: '最近12小时', minutes: 720 },
  { label: '最近24小时', minutes: 1440 },
];

type DatePreset = 'thisHour' | 'lastHour' | 'today' | 'yesterday';

export function TimeFilter({ timeRange, onChange }: TimeFilterProps) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [dropdownPos, setDropdownPos] = useState({ top: 0, left: 0 });

  const dateToInput = (date: Date | null): string => {
    if (!date) return '';
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hour = String(date.getHours()).padStart(2, '0');
    const minute = String(date.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day}T${hour}:${minute}`;
  };

  const inputToDate = (str: string): Date | null => {
    if (!str) return null;
    const date = new Date(str);
    return isNaN(date.getTime()) ? null : date;
  };

  useEffect(() => {
    if (!isOpen) return;

    const updateDropdownPosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const panelWidth = 320;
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

  const handleStartChange = (value: string) => {
    const date = inputToDate(value);
    onChange({ ...timeRange, start: date, enabled: true });
  };

  const handleEndChange = (value: string) => {
    const date = inputToDate(value);
    onChange({ ...timeRange, end: date, enabled: true });
  };

  const applyPreset = (minutes: number) => {
    const end = new Date();
    const start = new Date(end.getTime() - minutes * 60 * 1000);
    onChange({ start, end, enabled: true });
    setIsOpen(false);
  };

  const applyDatePreset = (preset: DatePreset) => {
    const now = new Date();
    let start: Date;
    let end: Date;

    switch (preset) {
      case 'thisHour':
        start = new Date(now);
        start.setMinutes(0, 0, 0);
        end = now;
        break;
      case 'lastHour':
        start = new Date(now);
        start.setHours(start.getHours() - 1, 0, 0, 0);
        end = new Date(start);
        end.setMinutes(59, 59, 999);
        break;
      case 'yesterday':
        start = new Date(now);
        start.setDate(start.getDate() - 1);
        start.setHours(0, 0, 0, 0);
        end = new Date(start);
        end.setHours(23, 59, 59, 999);
        break;
      case 'today':
      default:
        start = new Date(now);
        start.setHours(0, 0, 0, 0);
        end = now;
        break;
    }

    onChange({ start, end, enabled: true });
    setIsOpen(false);
  };

  const clearFilter = () => {
    onChange({ start: null, end: null, enabled: false });
    setIsOpen(false);
  };

  const toggleEnabled = () => {
    onChange({ ...timeRange, enabled: !timeRange.enabled });
  };

  const getDisplayText = (): string => {
    if (!timeRange.enabled || (!timeRange.start && !timeRange.end)) {
      return '全部时间';
    }
    if (timeRange.start && timeRange.end) {
      return `${dateToInput(timeRange.start).replace('T', ' ')} ~ ${dateToInput(timeRange.end).replace('T', ' ')}`;
    }
    if (timeRange.start) {
      return `${dateToInput(timeRange.start).replace('T', ' ')} 之后`;
    }
    return `${dateToInput(timeRange.end).replace('T', ' ')} 之前`;
  };

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        onClick={() => setIsOpen(!isOpen)}
        className={cn(
          'h-8 inline-flex items-center gap-1.5 px-2.5 rounded border text-xs transition-colors',
          timeRange.enabled
            ? 'bg-blue-50 border-blue-300 text-blue-700'
            : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
        )}
      >
        <Calendar size={14} />
        <span className="max-w-[200px] truncate">{getDisplayText()}</span>
        <ChevronDown size={14} className={cn('transition-transform', isOpen && 'rotate-180')} />
      </button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
          
          <div
            className="fixed w-80 bg-white rounded-lg shadow-lg border border-gray-200 z-50 overflow-hidden"
            style={{ top: `${dropdownPos.top}px`, left: `${dropdownPos.left}px` }}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
              <span className="font-medium text-gray-800">时间筛选</span>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={timeRange.enabled}
                  onChange={toggleEnabled}
                  className="w-4 h-4 text-blue-600 rounded focus:ring-blue-500"
                />
                <span className="text-sm text-gray-600">启用</span>
              </label>
            </div>

            <div className="p-3 border-b border-gray-100">
              <div className="text-xs text-gray-500 mb-2">按日期</div>
              <div className="grid grid-cols-2 gap-1.5 mb-3">
                <button
                  onClick={() => applyDatePreset('today')}
                  className="px-2 py-1.5 text-xs text-left text-gray-700 hover:bg-gray-100 rounded transition-colors"
                >
                  今天
                </button>
                <button
                  onClick={() => applyDatePreset('yesterday')}
                  className="px-2 py-1.5 text-xs text-left text-gray-700 hover:bg-gray-100 rounded transition-colors"
                >
                  昨天
                </button>
                <button
                  onClick={() => applyDatePreset('thisHour')}
                  className="px-2 py-1.5 text-xs text-left text-gray-700 hover:bg-gray-100 rounded transition-colors"
                >
                  本小时
                </button>
                <button
                  onClick={() => applyDatePreset('lastHour')}
                  className="px-2 py-1.5 text-xs text-left text-gray-700 hover:bg-gray-100 rounded transition-colors"
                >
                  上一小时
                </button>
              </div>

              <div className="text-xs text-gray-500 mb-2">按最近时间</div>
              <div className="grid grid-cols-2 gap-1.5">
                {PRESET_RANGES.map(({ label, minutes }) => (
                  <button
                    key={minutes}
                    onClick={() => applyPreset(minutes)}
                    className="px-2 py-1.5 text-xs text-left text-gray-700 hover:bg-gray-100 rounded transition-colors"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-3 space-y-3">
              <div className="text-xs text-gray-500">自定义范围</div>
              
              <div className="space-y-2">
                <div>
                  <label className="text-xs text-gray-500 block mb-1">开始时间</label>
                  <input
                    type="datetime-local"
                    value={dateToInput(timeRange.start)}
                    onChange={(e) => handleStartChange(e.target.value)}
                    className="w-full text-sm border border-gray-300 rounded px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                
                <div>
                  <label className="text-xs text-gray-500 block mb-1">结束时间</label>
                  <input
                    type="datetime-local"
                    value={dateToInput(timeRange.end)}
                    onChange={(e) => handleEndChange(e.target.value)}
                    className="w-full text-sm border border-gray-300 rounded px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between px-3 py-2 bg-gray-50 border-t border-gray-100">
              <button
                onClick={clearFilter}
                className="flex items-center gap-1 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 rounded transition-colors"
              >
                <X size={14} /> 清除
              </button>
              
              <button
                onClick={() => setIsOpen(false)}
                className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 transition-colors"
              >
                确定
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
