import { AsyncLocalStorage } from 'node:async_hooks';
import type { Snapshot } from './pgStore.ts';

/** Per-request storage context: the caller's tenant-scoped snapshot. */
export interface StorageRequestContext {
  snapshot: Snapshot;
  userId: string | null;
}

export const storageContext = new AsyncLocalStorage<StorageRequestContext>();

/** Per-request impersonation attribution so every audit entry logs who performed actions on behalf of a user. */
export const auditActorContext = new AsyncLocalStorage<{
  impersonatedBy: { id: string; email: string; role: string };
}>();
