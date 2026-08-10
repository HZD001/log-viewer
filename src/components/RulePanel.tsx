import { useMemo, useState } from 'react';
import type { FilterRule, HighlightRule, RuleCondition, LogEntry } from '../types/log';
import { Plus, Trash2, ChevronDown, ChevronRight, Edit2, Check, X } from 'lucide-react';
import cn from 'classnames';
import { filterLogs } from '../utils/ruleEngine';

interface RulePanelProps {
  entries: LogEntry[];
  filterRules: FilterRule[];
  highlightRules: HighlightRule[];
  onFilterRulesChange: (rules: FilterRule[]) => void;
  onHighlightRulesChange: (rules: HighlightRule[]) => void;
}

export function RulePanel({
  entries,
  filterRules,
  highlightRules,
  onFilterRulesChange,
  onHighlightRulesChange,
}: RulePanelProps) {
  const [activeTab, setActiveTab] = useState<'filter' | 'highlight'>('filter');
  const [expandedRules, setExpandedRules] = useState<Set<string>>(new Set());
  const [editingRule, setEditingRule] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const levelOptions = useMemo(() => {
    const fromLogs = Array.from(new Set(entries.map(e => e.level)));
    if (fromLogs.length > 0) {
      return fromLogs.sort();
    }
    return ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'];
  }, [entries]);

  const fieldNameOptions = useMemo(() => {
    const names = new Set<string>(['task']);
    for (const entry of entries) {
      Object.keys(entry.fields).forEach((name) => names.add(name));
    }
    return Array.from(names).sort();
  }, [entries]);

  const taskOptions = useMemo(() => {
    const tasks = new Set<string>();
    for (const entry of entries) {
      const task = entry.fields.task;
      if (task) {
        tasks.add(task);
      }
    }
    return Array.from(tasks).sort();
  }, [entries]);

  const fieldValueOptions = useMemo(() => {
    const result = new Map<string, string[]>();
    const temp = new Map<string, Set<string>>();
    for (const entry of entries) {
      for (const [key, value] of Object.entries(entry.fields)) {
        if (!value) continue;
        if (!temp.has(key)) {
          temp.set(key, new Set());
        }
        temp.get(key)?.add(value);
      }
    }
    for (const [key, values] of temp.entries()) {
      result.set(key, Array.from(values).sort().slice(0, 200));
    }
    return result;
  }, [entries]);

  const toggleExpand = (id: string) => {
    const newSet = new Set(expandedRules);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setExpandedRules(newSet);
  };

  const startEditingName = (rule: FilterRule | HighlightRule) => {
    setEditingRule(rule.id);
    setEditingName(rule.name);
  };

  const saveName = () => {
    if (!editingRule) return;
    if (activeTab === 'filter') {
      onFilterRulesChange(filterRules.map(r => r.id === editingRule ? { ...r, name: editingName } : r));
    } else {
      onHighlightRulesChange(highlightRules.map(r => r.id === editingRule ? { ...r, name: editingName } : r));
    }
    setEditingRule(null);
  };

  const addRule = () => {
    if (activeTab === 'filter') {
      const newRule: FilterRule = {
        id: `filter-${Date.now()}`,
        name: '新规则',
        enabled: true,
        type: 'include',
        conditions: [{ field: 'level', operator: 'equals', value: 'INFO' }],
      };
      onFilterRulesChange([...filterRules, newRule]);
      setExpandedRules(new Set([...expandedRules, newRule.id]));
    } else {
      const newRule: HighlightRule = {
        id: `highlight-${Date.now()}`,
        name: '新高亮',
        enabled: true,
        condition: { field: 'level', operator: 'equals', value: 'ERROR' },
        style: { backgroundColor: '#f8d7da', color: '#721c24' },
      };
      onHighlightRulesChange([...highlightRules, newRule]);
      setExpandedRules(new Set([...expandedRules, newRule.id]));
    }
  };

  const deleteRule = (id: string) => {
    if (activeTab === 'filter') onFilterRulesChange(filterRules.filter(r => r.id !== id));
    else onHighlightRulesChange(highlightRules.filter(r => r.id !== id));
  };

  const updateCondition = (ruleId: string, index: number, updates: Partial<RuleCondition>) => {
    onFilterRulesChange(filterRules.map(r => {
      if (r.id !== ruleId) return r;
      const newConditions = [...r.conditions];
      newConditions[index] = { ...newConditions[index], ...updates };
      return { ...r, conditions: newConditions };
    }));
  };

  const addCondition = (ruleId: string) => {
    onFilterRulesChange(filterRules.map(r => {
      if (r.id !== ruleId) return r;
      return { ...r, conditions: [...r.conditions, { field: 'message', operator: 'contains', value: '' }] };
    }));
  };

  const removeCondition = (ruleId: string, index: number) => {
    onFilterRulesChange(filterRules.map(r => {
      if (r.id !== ruleId) return r;
      return { ...r, conditions: r.conditions.filter((_, i) => i !== index) };
    }));
  };

  const getValueSuggestions = (condition: RuleCondition): string[] => {
    if (condition.field === 'level') {
      return levelOptions;
    }
    if (condition.field === 'field') {
      if (condition.fieldName === 'task') {
        return taskOptions;
      }
      if (condition.fieldName) {
        return fieldValueOptions.get(condition.fieldName) ?? [];
      }
    }
    return [];
  };

  const rules = activeTab === 'filter' ? filterRules : highlightRules;
  const activeFilterCount = filterRules.filter(rule => rule.enabled).length;
  const filteredCount = filterLogs(entries, filterRules).length;

  const describeCondition = (condition: RuleCondition) => {
    const fieldLabels: Record<RuleCondition['field'], string> = {
      level: '级别',
      service: '服务',
      message: '消息',
      field: condition.fieldName || '字段',
    };
    const operatorLabels: Record<RuleCondition['operator'], string> = {
      equals: '=',
      contains: '含',
      regex: '正则',
      startsWith: '开头',
      endsWith: '结尾',
    };
    return `${fieldLabels[condition.field]} ${operatorLabels[condition.operator]} ${condition.value || '(空)'}`;
  };

  const applyQuickFilter = (name: string, conditions: FilterRule['conditions']) => {
    onFilterRulesChange([{
      id: `filter-${Date.now()}`,
      name,
      enabled: true,
      type: 'include',
      conditions,
    }]);
    setActiveTab('filter');
  };

  return (
    <div className="h-full flex flex-col bg-white border-l border-gray-200">
      <div className="flex border-b border-gray-200">
        <button
          className={cn('flex-1 px-3 py-2 text-xs font-medium transition-colors',
            activeTab === 'filter' ? 'text-blue-600 border-b-2 border-blue-600 bg-blue-50' : 'text-gray-600 hover:text-gray-800')}
          onClick={() => setActiveTab('filter')}
        >
          过滤 ({filterRules.length})
        </button>
        <button
          className={cn('flex-1 px-3 py-2 text-xs font-medium transition-colors',
            activeTab === 'highlight' ? 'text-blue-600 border-b-2 border-blue-600 bg-blue-50' : 'text-gray-600 hover:text-gray-800')}
          onClick={() => setActiveTab('highlight')}
        >
          高亮 ({highlightRules.length})
        </button>
      </div>

      {activeTab === 'filter' && (
        <div className="p-2 border-b border-gray-200 bg-gray-50">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-medium text-gray-700">快捷过滤</span>
            <span className="text-[11px] text-gray-500">命中 {filteredCount.toLocaleString()} / {entries.length.toLocaleString()}</span>
          </div>
          <div className="grid grid-cols-2 gap-1">
            <button onClick={() => applyQuickFilter('错误日志', [{ field: 'level', operator: 'regex', value: '^(ERROR|FATAL)$' }])} className="px-2 py-1.5 text-xs text-left bg-white border border-gray-200 rounded hover:border-red-300 hover:bg-red-50">错误</button>
            <button onClick={() => applyQuickFilter('警告及以上', [{ field: 'level', operator: 'regex', value: '^(WARN|ERROR|FATAL)$' }])} className="px-2 py-1.5 text-xs text-left bg-white border border-gray-200 rounded hover:border-amber-300 hover:bg-amber-50">警告+</button>
            <button onClick={() => applyQuickFilter('异常与失败', [{ field: 'message', operator: 'regex', value: '异常|失败|错误|超时|缺失' }])} className="px-2 py-1.5 text-xs text-left bg-white border border-gray-200 rounded hover:border-orange-300 hover:bg-orange-50">异常/失败</button>
            <button onClick={() => applyQuickFilter('采集任务监控', [{ field: 'service', operator: 'equals', value: 'collect-task-monitor' }])} className="px-2 py-1.5 text-xs text-left bg-white border border-gray-200 rounded hover:border-blue-300 hover:bg-blue-50">任务监控</button>
            <button onClick={() => applyQuickFilter('上传相关', [{ field: 'service', operator: 'equals', value: 'collect-upload' }])} className="px-2 py-1.5 text-xs text-left bg-white border border-gray-200 rounded hover:border-green-300 hover:bg-green-50">上传相关</button>
          </div>
          <div className="flex items-center justify-between mt-1.5">
            <span className="text-[11px] text-gray-500">{activeFilterCount} 条启用规则</span>
            {filterRules.length > 0 && <button onClick={() => onFilterRulesChange([])} className="text-[11px] text-gray-500 hover:text-red-600">清空过滤</button>}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-auto p-2">
        <div className="space-y-2">
          {rules.map((rule) => (
            <div key={rule.id} className={cn('border rounded overflow-hidden',
              rule.enabled ? 'border-gray-200' : 'border-gray-100 opacity-60')}>
              <div className="flex items-center px-2 py-1.5 bg-gray-50 border-b border-gray-100">
                <button onClick={() => toggleExpand(rule.id)} className="p-0.5 hover:bg-gray-200 rounded mr-1">
                  {expandedRules.has(rule.id) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                <input type="checkbox" checked={rule.enabled} onChange={(e) => {
                  if (activeTab === 'filter') {
                    onFilterRulesChange(filterRules.map(r => r.id === rule.id ? { ...r, enabled: e.target.checked } : r));
                  } else {
                    onHighlightRulesChange(highlightRules.map(r => r.id === rule.id ? { ...r, enabled: e.target.checked } : r));
                  }
                }} className="mr-2" />
                {editingRule === rule.id ? (
                  <div className="flex items-center flex-1 min-w-0">
                    <input type="text" value={editingName} onChange={(e) => setEditingName(e.target.value)}
                      className="flex-1 min-w-0 px-1.5 py-0.5 text-xs border rounded" autoFocus />
                    <button onClick={saveName} className="p-0.5 text-green-600 ml-1"><Check size={12} /></button>
                    <button onClick={() => setEditingRule(null)} className="p-0.5 text-red-600 ml-0.5"><X size={12} /></button>
                  </div>
                ) : (
                  <>
                    <span className="flex-1 min-w-0 text-xs font-medium truncate pr-1 cursor-pointer" onClick={() => startEditingName(rule)} title={rule.name}>{rule.name}</span>
                    <button onClick={() => startEditingName(rule)} className="p-0.5 text-gray-400 hover:text-gray-600"><Edit2 size={10} /></button>
                  </>
                )}
                <button onClick={() => deleteRule(rule.id)} className="p-0.5 text-red-400 hover:text-red-600 ml-1" title="删除规则"><Trash2 size={12} /></button>
              </div>

              {!expandedRules.has(rule.id) && activeTab === 'filter' && (
                <div
                  className="px-8 pb-1.5 text-[11px] text-gray-500 truncate"
                  title={(rule as FilterRule).conditions.map(describeCondition).join(' 且 ')}
                >
                  {(rule as FilterRule).conditions.map(describeCondition).join(' 且 ')}
                </div>
              )}

              {expandedRules.has(rule.id) && activeTab === 'filter' && (
                <div className="p-2 space-y-2">
                  <div className="flex items-center">
                    <span className="text-xs text-gray-500 w-10">类型</span>
                    <select value={(rule as FilterRule).type} onChange={(e) => onFilterRulesChange(filterRules.map(r => r.id === rule.id ? { ...r, type: e.target.value as 'include' | 'exclude' } : r))}
                      className="text-xs border rounded px-1.5 py-1">
                      <option value="include">包含</option>
                      <option value="exclude">排除</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-xs text-gray-500">条件</div>
                    {(rule as FilterRule).conditions.map((condition, index) => (
                      <div key={index} className="flex flex-wrap items-center gap-1 p-1.5 bg-gray-50 rounded">
                        <select value={condition.field} onChange={(e) => updateCondition(rule.id, index, { field: e.target.value as RuleCondition['field'] })}
                          className="text-xs border rounded px-1 py-0.5 w-18">
                          <option value="level">级别</option>
                          <option value="service">服务</option>
                          <option value="message">消息</option>
                          <option value="field">字段</option>
                        </select>
                        {condition.field === 'field' && (
                          <div className="relative w-20">
                            <input
                              type="text"
                              list={`field-name-list-${rule.id}-${index}`}
                              value={condition.fieldName || ''}
                              onChange={(e) => updateCondition(rule.id, index, { fieldName: e.target.value })}
                              placeholder="字段名"
                              className="text-xs border rounded px-1 py-0.5 pr-5 w-full"
                            />
                            {!!condition.fieldName && (
                              <button
                                type="button"
                                onClick={() => updateCondition(rule.id, index, { fieldName: '' })}
                                className="absolute right-0.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                                title="清空字段名"
                              >
                                <X size={10} />
                              </button>
                            )}
                            <datalist id={`field-name-list-${rule.id}-${index}`}>
                              {fieldNameOptions.map((name) => (
                                <option key={name} value={name} />
                              ))}
                            </datalist>
                          </div>
                        )}
                        <select value={condition.operator} onChange={(e) => updateCondition(rule.id, index, { operator: e.target.value as RuleCondition['operator'] })}
                          className="text-xs border rounded px-1 py-0.5 w-18">
                          <option value="equals">等于</option>
                          <option value="contains">包含</option>
                          <option value="regex">正则</option>
                          <option value="startsWith">开头</option>
                          <option value="endsWith">结尾</option>
                        </select>
                        <div className="relative flex-1 min-w-[90px]">
                          <input
                            type="text"
                            list={`condition-value-list-${rule.id}-${index}`}
                            value={condition.value}
                            onChange={(e) => updateCondition(rule.id, index, { value: e.target.value })}
                            placeholder={condition.field === 'field' && condition.fieldName === 'task' ? '任务ID（可手写）' : '值'}
                            className="w-full text-xs border rounded px-1 py-0.5 pr-5"
                          />
                          {!!condition.value && (
                            <button
                              type="button"
                              onClick={() => updateCondition(rule.id, index, { value: '' })}
                              className="absolute right-0.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
                              title="清空条件值"
                            >
                              <X size={10} />
                            </button>
                          )}
                          <datalist id={`condition-value-list-${rule.id}-${index}`}>
                            {getValueSuggestions(condition).map((option) => (
                              <option key={option} value={option} />
                            ))}
                          </datalist>
                        </div>
                        <button onClick={() => removeCondition(rule.id, index)} className="p-0.5 text-red-400"><X size={10} /></button>
                      </div>
                    ))}
                    <button onClick={() => addCondition(rule.id)} className="text-xs text-blue-600 flex items-center gap-1 py-0.5">
                      <Plus size={12} /> 添加条件
                    </button>
                  </div>
                </div>
              )}

              {expandedRules.has(rule.id) && activeTab === 'highlight' && (
                <div className="p-2 space-y-2">
                  <div className="flex items-center gap-1">
                    <select value={(rule as HighlightRule).condition.field} onChange={(e) => onHighlightRulesChange(highlightRules.map(r => r.id === rule.id ? { ...r, condition: { ...r.condition, field: e.target.value as RuleCondition['field'] } } : r))}
                      className="text-xs border rounded px-1 py-0.5 w-18">
                      <option value="level">级别</option>
                      <option value="service">服务</option>
                      <option value="message">消息</option>
                      <option value="field">字段</option>
                    </select>
                    <select value={(rule as HighlightRule).condition.operator} onChange={(e) => onHighlightRulesChange(highlightRules.map(r => r.id === rule.id ? { ...r, condition: { ...r.condition, operator: e.target.value as RuleCondition['operator'] } } : r))}
                      className="text-xs border rounded px-1 py-0.5 w-18">
                      <option value="equals">等于</option>
                      <option value="contains">包含</option>
                      <option value="regex">正则</option>
                    </select>
                    <input type="text" value={(rule as HighlightRule).condition.value} onChange={(e) => onHighlightRulesChange(highlightRules.map(r => r.id === rule.id ? { ...r, condition: { ...r.condition, value: e.target.value } } : r))}
                      placeholder="值" className="flex-1 min-w-[60px] text-xs border rounded px-1 py-0.5" />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-gray-500">样式</span>
                    <input type="color" value={(rule as HighlightRule).style.backgroundColor || '#ffffff'} onChange={(e) => onHighlightRulesChange(highlightRules.map(r => r.id === rule.id ? { ...r, style: { ...r.style, backgroundColor: e.target.value } } : r))}
                      className="w-6 h-6 rounded cursor-pointer border-0" />
                    <input type="color" value={(rule as HighlightRule).style.color || '#000000'} onChange={(e) => onHighlightRulesChange(highlightRules.map(r => r.id === rule.id ? { ...r, style: { ...r.style, color: e.target.value } } : r))}
                      className="w-6 h-6 rounded cursor-pointer border-0" />
                  </div>
                </div>
              )}
            </div>
          ))}
          {rules.length === 0 && <div className="text-center text-gray-400 py-4 text-xs">暂无规则</div>}
        </div>
      </div>

      <div className="p-2 border-t border-gray-200 bg-gray-50">
        <button onClick={addRule} className="w-full flex items-center justify-center gap-1 px-3 py-1.5 bg-blue-600 text-white text-xs rounded hover:bg-blue-700">
          <Plus size={14} /> 添加{activeTab === 'filter' ? '过滤' : '高亮'}
        </button>
      </div>
    </div>
  );
}
