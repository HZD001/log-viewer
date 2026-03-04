import type { LogEntry } from '../types/log';
import { formatTimestamp, getLevelColor } from '../utils/logParser';
import { X } from 'lucide-react';

interface LogDetailProps {
  entry: LogEntry | null;
  onClose: () => void;
}

export function LogDetail({ entry, onClose }: LogDetailProps) {
  if (!entry) {
    return (
      <div className="h-full flex items-center justify-center text-gray-400 bg-gray-50 text-sm">
        选择日志查看详情
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-gray-50 border-l border-gray-200">
      <div className="flex items-center justify-between px-3 py-2 bg-white border-b border-gray-200 shrink-0">
        <h3 className="font-medium text-sm text-gray-800">日志详情</h3>
        <button onClick={onClose} className="p-1 hover:bg-gray-100 rounded">
          <X size={16} />
        </button>
      </div>

      <div className="flex-1 overflow-auto p-3 space-y-3 text-xs">
        <div className="bg-white rounded p-3 shadow-sm">
          <h4 className="text-xs font-medium text-gray-500 mb-2">基本信息</h4>
          <div className="space-y-1.5">
            <div className="flex">
              <span className="w-14 text-gray-500 shrink-0">时间</span>
              <span className="font-mono">{formatTimestamp(entry.timestamp)}</span>
            </div>
            <div className="flex">
              <span className="w-14 text-gray-500 shrink-0">级别</span>
              <span
                className="font-bold px-1.5 rounded text-xs"
                style={{ color: getLevelColor(entry.level), backgroundColor: `${getLevelColor(entry.level)}15` }}
              >
                {entry.level}
              </span>
            </div>
            <div className="flex">
              <span className="w-14 text-gray-500 shrink-0">服务</span>
              <span className="text-purple-600">{entry.service}</span>
            </div>
          </div>
        </div>

        <div className="bg-white rounded p-3 shadow-sm">
          <h4 className="text-xs font-medium text-gray-500 mb-2">消息</h4>
          <p className="whitespace-pre-wrap break-all">{entry.message}</p>
        </div>

        {Object.keys(entry.fields).length > 0 && (
          <div className="bg-white rounded p-3 shadow-sm">
            <h4 className="text-xs font-medium text-gray-500 mb-2">字段</h4>
            <div className="space-y-1">
              {Object.entries(entry.fields).map(([key, value]) => (
                <div key={key} className="flex">
                  <span className="w-20 text-gray-500 shrink-0 truncate" title={key}>{key}</span>
                  <span className="font-mono break-all bg-gray-100 px-1.5 py-0.5 rounded flex-1">
                    {value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="bg-gray-800 rounded p-3 shadow-sm">
          <h4 className="text-xs font-medium text-gray-400 mb-2">原始日志</h4>
          <pre className="text-xs text-gray-300 whitespace-pre-wrap break-all font-mono">
            {entry.raw}
          </pre>
        </div>
      </div>
    </div>
  );
}
