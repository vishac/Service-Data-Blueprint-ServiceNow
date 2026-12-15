/** Small server-side input checks. The UI validated some of these; the API validated none. */

export const MAX_NAME_LENGTH = 200;

function isIsoDate(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v));
}

/** Returns an error message, or null when the start/end pair is acceptable. */
export function checkDateRange(start: unknown, end: unknown, startLabel = 'Start date', endLabel = 'End date'): string | null {
  if (start != null && start !== '' && !isIsoDate(start)) return `${startLabel} must be a valid YYYY-MM-DD date.`;
  if (end != null && end !== '' && !isIsoDate(end)) return `${endLabel} must be a valid YYYY-MM-DD date.`;
  if (isIsoDate(start) && isIsoDate(end) && Date.parse(end) < Date.parse(start)) {
    return `${endLabel} cannot be before ${startLabel.toLowerCase()}.`;
  }
  return null;
}

export function checkName(value: unknown, label = 'Name'): string | null {
  if (typeof value !== 'string' || !value.trim()) return `${label} is required.`;
  if (value.trim().length > MAX_NAME_LENGTH) return `${label} must be ${MAX_NAME_LENGTH} characters or fewer.`;
  return null;
}

/**
 * Validate a PATCH /projects/:id body against the project's current values
 * (so a lone startDate is still checked against the stored end date).
 */
export function validateProjectPatch(
  current: { startDate?: string; targetEndDate?: string },
  body: Record<string, unknown>,
): string | null {
  if (body.name !== undefined) {
    const err = checkName(body.name, 'Project name');
    if (err) return err;
  }
  if (body.budgetUsd !== undefined) {
    const n = Number(body.budgetUsd);
    if (!Number.isFinite(n) || n < 0) return 'Budget must be a number of 0 or more.';
  }
  const start = body.startDate !== undefined ? body.startDate : current.startDate;
  const end = body.targetEndDate !== undefined ? body.targetEndDate : current.targetEndDate;
  return checkDateRange(start, end, 'Start date', 'Target end date');
}
