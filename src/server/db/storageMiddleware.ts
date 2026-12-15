/**
 * Gives every /api request its own tenant-scoped snapshot (PostgreSQL backend only) and writes
 * the request's changes before the response leaves. If the write fails, the client gets the
 * error (403 tenant isolation, 409 conflict, 500 otherwise) instead of the handler's success body.
 *
 * The caller is identified from the bearer token only to choose which tenants to load. This
 * does not authenticate anyone: the routes still run requireAuth / legacyRouteGuard as before
 * and the response is refused if the user they resolve is not the one the snapshot was loaded for.
 */
import type { Request, Response, NextFunction } from 'express';
import { verifySessionToken } from '../totp.ts';
import { enterpriseDb } from '../database.ts';
import { storageContext, StorageRequestContext } from './context.ts';

function callerUserId(req: Request): string | null {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return null;
  try {
    const payload = verifySessionToken(h.slice(7).trim());
    return payload && payload.mfaVerified && typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

export function storageRequestMiddleware() {
  return async (req: Request, res: Response, next: NextFunction) => {
    const pg = enterpriseDb.pgStore();
    if (!pg) return next(); // JSON backend: nothing to scope
    const p = req.path.toLowerCase();
    if (!p.startsWith('/api/') || p.startsWith('/api/health')) return next();

    const userId = callerUserId(req);
    let ctx: StorageRequestContext;
    try {
      ctx = { snapshot: await pg.load(userId), userId };
    } catch (err) {
      console.error('[db] load failed:', (err as Error).message);
      res.status(503).json({ success: false, message: 'Database unavailable. Try again shortly.' });
      return;
    }

    const origSend = res.send.bind(res);
    let handled = false;
    const fail = (status: number, message: string) => {
      res.status(status);
      res.type('application/json');
      return origSend(JSON.stringify({ success: false, message }));
    };
    (res as any).send = (body?: unknown) => {
      if (handled) return origSend(body as any);
      handled = true;
      const authUser = (req as any).authUser as { id?: string } | undefined;
      if (authUser?.id && authUser.id !== ctx.userId) {
        console.error('[db] session user and storage scope disagree; refusing response');
        return fail(500, 'Session scope mismatch.');
      }
      pg.flush(ctx.snapshot)
        .then((wrote) => {
          if (wrote) enterpriseDb.refreshGlobalCacheSoon();
          origSend(body as any);
        })
        .catch((err: any) => {
          const status = typeof err?.status === 'number' ? err.status : 500;
          if (status === 500) console.error('[db] write failed:', err?.message || err);
          fail(status, status === 500 ? 'Saving failed. Nothing was changed.' : String(err.message));
        });
      return res;
    };

    storageContext.run(ctx, () => next());
  };
}
