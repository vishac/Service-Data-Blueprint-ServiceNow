/** CSV export of backlog items, shared by the server export route and the page's filtered export. */
import type { BacklogItemRecord } from '../types/enterprise';

export const CSV_COLUMNS: (keyof BacklogItemRecord)[] = [
  'id',
  'title',
  'description',
  'type',
  'priority',
  'status',
  'owner',
  'targetQuarter',
  'theme',
  'tags',
  'sourceLabel',
  'sourceUrl',
  'createdAt',
  'updatedAt',
];

/** One CSV cell. Values starting with = + - @ or a control character are prefixed with ' so a
 * spreadsheet never runs them as a formula. */
export function csvCell(value: unknown): string {
  let s = Array.isArray(value) ? value.join('; ') : value === undefined || value === null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function backlogToCsv(list: readonly Partial<BacklogItemRecord>[]): string {
  const rows = [CSV_COLUMNS.join(',')];
  for (const it of list) rows.push(CSV_COLUMNS.map((c) => csvCell((it as any)[c])).join(','));
  return rows.join('\r\n') + '\r\n';
}

