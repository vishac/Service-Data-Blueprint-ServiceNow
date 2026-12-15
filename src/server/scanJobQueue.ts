/**
 * Bounded-Concurrency Async Scan Job Queue for Per-Project & Multi-Instance Telemetry.
 * - Max 1 concurrent scan per ServiceNow instanceId (avoids overloading target PDIs).
 * - Max 3 concurrent scans process-wide.
 * - Executes inside enterpriseDb.runInActorStorage(actorId, ...) so PostgreSQL RLS transactions commit cleanly.
 */
import type { ScanJobRecord, ServiceNowInstanceRecord } from '../types/platform.ts';
import type { MinedInstanceSnapshot } from './instanceMinerHelper.ts';
import { enterpriseDb, newUuid } from './database.ts';
import {
  mineInstanceLive,
  recordZeroCopyProjectRun,
  resolveInstanceAuthHeader,
  resolveProjectInstanceBinding,
} from './multiInstance.ts';
import { runStatelessZeroCopyAssessment } from './zeroCopyEngine.ts';

type CachedScanHook = (params: {
  instance: ServiceNowInstanceRecord;
  projectId: string;
  snapshot: MinedInstanceSnapshot;
}) => void | Promise<void>;

let onCachedScanCompletedHook: CachedScanHook | null = null;

export function setScanJobCompletionHook(hook: CachedScanHook | null) {
  onCachedScanCompletedHook = hook;
}

const MAX_GLOBAL_CONCURRENCY = 3;
const runningJobIds = new Set<string>();
const runningInstanceIds = new Set<string>();
const pendingQueue: Array<{ jobId: string; instanceId: string; actorId: string; fetchImpl?: typeof fetch }> = [];
const cancelledJobIds = new Set<string>();
const terminalJobIds = new Set<string>();
const completionWaiters = new Map<string, Array<() => void>>();

function notifyWaiters(jobId: string) {
  terminalJobIds.add(jobId);
  const list = completionWaiters.get(jobId);
  if (list) {
    completionWaiters.delete(jobId);
    for (const resolve of list) resolve();
  }
}

export function waitForScanJob(jobId: string, timeoutMs = 5000): Promise<void> {
  if (terminalJobIds.has(jobId) && !runningJobIds.has(jobId)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(), timeoutMs);
    const arr = completionWaiters.get(jobId) || [];
    arr.push(() => {
      clearTimeout(timer);
      resolve();
    });
    completionWaiters.set(jobId, arr);
  });
}

function updateJobRecord(jobId: string, patch: Partial<ScanJobRecord>) {
  const state = enterpriseDb.getState();
  const list = (state.scan_jobs ||= []);
  const idx = list.findIndex((j) => j.id === jobId);
  if (idx >= 0) {
    list[idx] = {
      ...list[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    enterpriseDb.save();
  }
}

function drainQueue() {
  if (!enterpriseDb.pgStore()) return;
  if (runningJobIds.size >= MAX_GLOBAL_CONCURRENCY) return;
  for (let i = 0; i < pendingQueue.length; i++) {
    if (runningJobIds.size >= MAX_GLOBAL_CONCURRENCY) break;
    const item = pendingQueue[i];
    if (cancelledJobIds.has(item.jobId)) {
      pendingQueue.splice(i, 1);
      i--;
      notifyWaiters(item.jobId);
      continue;
    }
    if (runningInstanceIds.has(item.instanceId)) continue;

    pendingQueue.splice(i, 1);
    i--;
    runningJobIds.add(item.jobId);
    runningInstanceIds.add(item.instanceId);

    void executeJob(item.jobId, item.instanceId, item.actorId, item.fetchImpl)
      .catch((err) => {
        console.warn(`[scanJobQueue] executeJob error for ${item.jobId}:`, err?.message || err);
      })
      .finally(() => {
        runningJobIds.delete(item.jobId);
        runningInstanceIds.delete(item.instanceId);
        notifyWaiters(item.jobId);
        drainQueue();
      });
  }
}

async function executeJob(
  jobId: string,
  instanceId: string,
  actorId: string,
  fetchImpl?: typeof fetch,
): Promise<void> {
  if (!enterpriseDb.pgStore()) return;
  try {
    await enterpriseDb.runInActorStorage(actorId, async () => {
    const state = enterpriseDb.getState();
    const job = (state.scan_jobs || []).find((j) => j.id === jobId);
    if (!job || cancelledJobIds.has(jobId) || job.status === 'cancelled') {
      if (job) {
        updateJobRecord(jobId, {
          status: 'cancelled',
          stageLabel: 'Cancelled before start',
          completedAt: new Date().toISOString(),
        });
      }
      return;
    }

    const startedAt = new Date().toISOString();
    updateJobRecord(jobId, {
      status: 'running',
      progressPercent: 10,
      stageLabel: 'Resolving project instance binding & credentials',
      startedAt,
    });

    try {
      const binding = resolveProjectInstanceBinding(job.projectId, instanceId);
      if (!binding.ok || !binding.instance || !binding.project) {
        updateJobRecord(jobId, {
          status: 'failed',
          progressPercent: 100,
          stageLabel: 'Failed',
          errorMessage: binding.error || 'Instance binding unavailable.',
          completedAt: new Date().toISOString(),
        });
        return;
      }

      const { project, instance, scopeFilter } = binding;
      const scopeLabel = scopeFilter?.summaryLabel || 'Whole ServiceNow Instance';
      let totalApiCalls = 0;
      let totalRows = 0;
      let latestScanRunId: string | null = null;

      if (job.jobType === 'cached_scan' || job.jobType === 'dual_benchmark') {
        if (cancelledJobIds.has(jobId)) {
          updateJobRecord(jobId, {
            status: 'cancelled',
            stageLabel: 'Cancelled by operator',
            completedAt: new Date().toISOString(),
          });
          return;
        }
        updateJobRecord(jobId, {
          progressPercent: 25,
          stageLabel: `Mining scoped CMDB tables (${scopeLabel})`,
        });
        const res = await mineInstanceLive({
          instance,
          actorId,
          projectId: project.id,
          scopeFilter,
          fetchImpl,
          onProgress: (pct, label) => {
            const scaled = job.jobType === 'dual_benchmark' ? Math.round(pct * 0.5) : pct;
            updateJobRecord(jobId, { progressPercent: Math.min(95, scaled), stageLabel: label });
          },
        });
        if (!res.success) {
          updateJobRecord(jobId, {
            status: 'failed',
            progressPercent: 100,
            stageLabel: 'Cached scan failed',
            errorMessage: res.error || 'Cached topology scan failed.',
            completedAt: new Date().toISOString(),
          });
          return;
        }
        totalApiCalls += res.benchmark?.apiCallsCount || 0;
        totalRows += res.benchmark?.rowsTransferred || 0;
        latestScanRunId = res.scanRun?.id || null;
        if (res.snapshot && onCachedScanCompletedHook) {
          await Promise.resolve(
            onCachedScanCompletedHook({
              instance,
              projectId: project.id,
              snapshot: res.snapshot,
            }),
          ).catch(() => undefined);
        }
      }

      if (job.jobType === 'zero_copy' || job.jobType === 'dual_benchmark') {
        if (cancelledJobIds.has(jobId)) {
          updateJobRecord(jobId, {
            status: 'cancelled',
            stageLabel: 'Cancelled by operator',
            completedAt: new Date().toISOString(),
          });
          return;
        }
        updateJobRecord(jobId, {
          progressPercent: job.jobType === 'dual_benchmark' ? 65 : 35,
          stageLabel: `Running Stateless Zero-Copy pushdown (${scopeLabel})`,
        });
        const auth = await resolveInstanceAuthHeader(instance, fetchImpl);
        if (!auth.ok || !auth.authHeader) {
          updateJobRecord(jobId, {
            status: 'failed',
            progressPercent: 100,
            stageLabel: 'Zero-Copy authentication failed',
            errorMessage: auth.error || 'Authentication failed.',
            completedAt: new Date().toISOString(),
          });
          return;
        }
        const tableExceptions = (enterpriseDb.getState().customer_table_exceptions || []).filter(
          (e) => e.customerId === project.customerId && (!e.projectId || e.projectId === project.id),
        );
        const zcSnap = await runStatelessZeroCopyAssessment({
          baseUrl: instance.instanceUrl,
          authHeader: auth.authHeader,
          version: instance.releaseFamily || 'Brazil',
          csdmConfirmation: {
            confirmedVersion: instance.csdmVersion,
            confirmedBy: actorId,
            confirmedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
          },
          tableExceptions,
          scopeFilter,
          fetchImpl,
        });
        const zcRun = recordZeroCopyProjectRun({
          customerId: project.customerId,
          projectId: project.id,
          instanceId: instance.id,
          snapshot: zcSnap,
          scopeSummaryLabel: scopeLabel,
          actorId,
        });
        totalApiCalls += zcSnap.benchmark.apiCallsCount;
        totalRows += zcSnap.benchmark.rowsTransferred;
        latestScanRunId = zcRun.id;
      }

      updateJobRecord(jobId, {
        status: 'completed',
        progressPercent: 100,
        stageLabel: 'Completed',
        apiCallsCount: totalApiCalls,
        rowsTransferred: totalRows,
        scanRunId: latestScanRunId,
        completedAt: new Date().toISOString(),
      });
    } catch (err: any) {
      updateJobRecord(jobId, {
        status: 'failed',
        progressPercent: 100,
        stageLabel: 'Failed',
        errorMessage: err?.message || 'Unexpected error during project telemetry scan.',
        completedAt: new Date().toISOString(),
      });
    }
  });
  } catch (err: any) {
    if (!cancelledJobIds.has(jobId)) {
      console.warn(`[scanJobQueue] executeJob ${jobId} failed:`, err?.message || err);
    }
  }
}

export function enqueueProjectScanJob(params: {
  projectId: string;
  instanceId?: string | null;
  jobType: 'cached_scan' | 'zero_copy' | 'dual_benchmark';
  actorId: string;
  fetchImpl?: typeof fetch;
}): { ok: true; job: ScanJobRecord } | { ok: false; statusCode: number; error: string } {
  const binding = resolveProjectInstanceBinding(params.projectId, params.instanceId);
  if (!binding.ok || !binding.instance || !binding.project) {
    return {
      ok: false,
      statusCode: binding.statusCode || 400,
      error: binding.error || 'No ServiceNow instance bound to project.',
    };
  }

  const now = new Date().toISOString();
  const job: ScanJobRecord = {
    id: newUuid(),
    customerId: binding.project.customerId,
    projectId: binding.project.id,
    instanceId: binding.instance.id,
    jobType: params.jobType,
    status: 'queued',
    progressPercent: 0,
    stageLabel: 'Queued for ServiceNow execution',
    scopeSummaryLabel: binding.scopeFilter?.summaryLabel || 'Whole ServiceNow Instance',
    apiCallsCount: 0,
    rowsTransferred: 0,
    errorMessage: null,
    scanRunId: null,
    startedAt: null,
    completedAt: null,
    createdBy: params.actorId,
    createdAt: now,
    updatedAt: now,
  };

  const state = enterpriseDb.getState();
  const list = (state.scan_jobs ||= []);
  list.unshift(job);
  if (list.length > 500) list.length = 500;
  enterpriseDb.save();

  pendingQueue.push({
    jobId: job.id,
    instanceId: binding.instance.id,
    actorId: params.actorId,
    fetchImpl: params.fetchImpl,
  });
  setTimeout(() => drainQueue(), 30).unref();

  return { ok: true, job };
}

export function getProjectScanJob(projectId: string, jobId: string): ScanJobRecord | null {
  return (
    (enterpriseDb.getState().scan_jobs || []).find(
      (j) => j.id === jobId && j.projectId === projectId,
    ) || null
  );
}

export function listProjectScanJobs(projectId: string): ScanJobRecord[] {
  return (enterpriseDb.getState().scan_jobs || [])
    .filter((j) => j.projectId === projectId)
    .slice(0, 30);
}

export function cancelProjectScanJob(projectId: string, jobId: string): ScanJobRecord | null {
  const state = enterpriseDb.getState();
  const idx = (state.scan_jobs || []).findIndex(
    (j) => j.id === jobId && j.projectId === projectId,
  );
  if (idx < 0) return null;
  const current = state.scan_jobs![idx];
  if (current.status === 'completed' || current.status === 'failed' || current.status === 'cancelled') {
    return current;
  }
  cancelledJobIds.add(jobId);
  const now = new Date().toISOString();
  state.scan_jobs![idx] = {
    ...current,
    status: 'cancelled',
    stageLabel: 'Cancelled by operator',
    completedAt: now,
    updatedAt: now,
  };
  enterpriseDb.save();
  if (!runningJobIds.has(jobId)) {
    notifyWaiters(jobId);
  }
  return state.scan_jobs![idx];
}
