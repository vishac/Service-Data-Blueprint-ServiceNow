/**
 * Guard for form/button actions that call the API:
 *  - ignores repeat calls with the same key while the first is still running (double-click
 *    on "Add Risk" / "Add Milestone" / "Save Story" used to create duplicate records);
 *  - catches failures and tells the user, instead of leaving an unhandled promise rejection
 *    and a form that silently does nothing.
 */
const inFlight = new Set<string>();

export type ErrorNotifier = (message: string) => void;

let notifyError: ErrorNotifier = (message) => {
  if (typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(message);
};

export function setErrorNotifier(fn: ErrorNotifier) {
  notifyError = fn;
}

export async function runGuarded(
  key: string,
  action: () => Promise<unknown>,
  label = 'Save',
): Promise<boolean> {
  if (inFlight.has(key)) return false;
  inFlight.add(key);
  try {
    await action();
    return true;
  } catch (err) {
    console.error(`${label} failed:`, err);
    notifyError(`${label} failed: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  } finally {
    inFlight.delete(key);
  }
}

export function isGuardedActionRunning(key: string): boolean {
  return inFlight.has(key);
}
