import type { LogEntry, FilterRule, HighlightRule, RuleCondition } from '../types/log';

export function evaluateCondition(entry: LogEntry, condition: RuleCondition): boolean {
  let value: string;
  
  switch (condition.field) {
    case 'level':
      value = entry.level;
      break;
    case 'service':
      value = entry.service;
      break;
    case 'message':
      value = entry.message;
      break;
    case 'field':
      value = condition.fieldName ? entry.fields[condition.fieldName] || '' : '';
      break;
    default:
      return false;
  }

  switch (condition.operator) {
    case 'equals':
      return value === condition.value;
    case 'contains':
      return value.toLowerCase().includes(condition.value.toLowerCase());
    case 'regex':
      try {
        const regex = new RegExp(condition.value, 'i');
        return regex.test(value);
      } catch {
        return false;
      }
    case 'startsWith':
      return value.toLowerCase().startsWith(condition.value.toLowerCase());
    case 'endsWith':
      return value.toLowerCase().endsWith(condition.value.toLowerCase());
    default:
      return false;
  }
}

export function evaluateRule(entry: LogEntry, rule: FilterRule): boolean {
  if (!rule.enabled || rule.conditions.length === 0) return true;
  
  // 所有条件必须满足
  const allMatch = rule.conditions.every(condition => evaluateCondition(entry, condition));
  
  return rule.type === 'include' ? allMatch : !allMatch;
}

export function filterLogs(entries: LogEntry[], rules: FilterRule[]): LogEntry[] {
  if (rules.length === 0) return entries;
  
  return entries.filter(entry => {
    // 检查所有启用的规则
    const includeRules = rules.filter(r => r.enabled && r.type === 'include');
    const excludeRules = rules.filter(r => r.enabled && r.type === 'exclude');
    
    // 如果有包含规则，必须满足至少一个
    if (includeRules.length > 0) {
      const matchesInclude = includeRules.some(rule => evaluateRule(entry, rule));
      if (!matchesInclude) return false;
    }
    
    // 必须不满足所有排除规则
    const matchesExclude = excludeRules.some(rule => !evaluateRule(entry, rule));
    if (matchesExclude) return false;
    
    return true;
  });
}

export function getHighlightStyle(entry: LogEntry, rules: HighlightRule[]): React.CSSProperties {
  const style: React.CSSProperties = {};
  
  for (const rule of rules) {
    if (!rule.enabled) continue;
    
    if (evaluateCondition(entry, rule.condition)) {
      Object.assign(style, rule.style);
    }
  }
  
  return style;
}

export function createDefaultFilterRule(): FilterRule {
  return {
    id: `rule-${Date.now()}`,
    name: '新规则',
    enabled: true,
    type: 'include',
    conditions: [
      {
        field: 'level',
        operator: 'equals',
        value: 'ERROR'
      }
    ]
  };
}

export function createDefaultHighlightRule(): HighlightRule {
  return {
    id: `highlight-${Date.now()}`,
    name: '高亮规则',
    enabled: true,
    condition: {
      field: 'level',
      operator: 'equals',
      value: 'ERROR'
    },
    style: {
      backgroundColor: '#f8d7da',
      color: '#721c24',
      fontWeight: 'bold'
    }
  };
}
