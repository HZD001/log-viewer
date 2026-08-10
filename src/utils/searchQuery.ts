import type { LogEntry } from '../types/log';

export interface SearchQuery {
  terms: string[];
  excludedTerms: string[];
  qualifiers: Array<{ field: string; values: string[]; excluded: boolean }>;
}

const TOKEN_PATTERN = /-?(?:[A-Za-z_][\w.-]*:)?(?:"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|\S+)/g;

function unquote(value: string): string {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1).replace(/\\([\\"'])/g, '$1');
  }
  return value;
}

export function parseSearchQuery(rawQuery: string): SearchQuery {
  const query: SearchQuery = { terms: [], excludedTerms: [], qualifiers: [] };
  const tokens = rawQuery.match(TOKEN_PATTERN) ?? [];

  for (const rawToken of tokens) {
    const excluded = rawToken.startsWith('-');
    const token = excluded ? rawToken.slice(1) : rawToken;
    if (!token) continue;

    const qualifierMatch = token.match(/^([A-Za-z_][\w.-]*):(.*)$/s);
    if (!qualifierMatch) {
      const value = unquote(token).trim();
      if (value) (excluded ? query.excludedTerms : query.terms).push(value);
      continue;
    }

    const [, field, rawValue] = qualifierMatch;
    const values = rawValue
      .split(',')
      .map(value => unquote(value).trim())
      .filter(Boolean);
    if (values.length > 0) query.qualifiers.push({ field: field.toLowerCase(), values, excluded });
  }

  return query;
}

function getFieldValue(entry: LogEntry, field: string): string {
  switch (field) {
    case 'level':
      return entry.level;
    case 'service':
    case 'module':
      return entry.service;
    case 'message':
    case 'msg':
    case 'text':
      return entry.message;
    default:
      return Object.entries(entry.fields).find(([key]) => key.toLowerCase() === field)?.[1] ?? '';
  }
}

function matchesValue(entry: LogEntry, field: string, expected: string): boolean {
  const actual = getFieldValue(entry, field).toLowerCase();
  const wanted = expected.toLowerCase();
  if (field === 'level') return actual === wanted;
  return actual.includes(wanted);
}

function getSearchableText(entry: LogEntry): string {
  return [
    entry.level,
    entry.service,
    entry.message,
    ...Object.entries(entry.fields).flat(),
  ].join(' ').toLowerCase();
}

export function matchesSearchQuery(entry: LogEntry, rawQuery: string): boolean {
  const query = parseSearchQuery(rawQuery);
  const searchableText = getSearchableText(entry);

  if (query.terms.some(term => !searchableText.includes(term.toLowerCase()))) return false;
  if (query.excludedTerms.some(term => searchableText.includes(term.toLowerCase()))) return false;

  for (const qualifier of query.qualifiers) {
    const matches = qualifier.values.some(value => matchesValue(entry, qualifier.field, value));
    if (qualifier.excluded ? matches : !matches) return false;
  }

  return true;
}

export function getSearchHighlightTerms(rawQuery: string): string[] {
  const query = parseSearchQuery(rawQuery);
  return [
    ...query.terms,
    ...query.qualifiers.flatMap(qualifier => qualifier.values),
  ].filter(Boolean);
}
