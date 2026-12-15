import type { Request, Response, NextFunction } from 'express';
import type { RolePermissions } from '../types/enterprise.ts';
import { requireAuth, requirePermission, AuthenticatedRequest } from './enterpriseRoutes.ts';

/**
 * Access policy for the CMDB / PDI / simulation / AI routes defined directly in server.ts.
 * Those routes predate the enterprise router and had no authentication at all, so anyone who
 * could reach the server could read CMDB data, write to the connected ServiceNow instance
 * (provision-execute) or consume external AI quota.
 *
 * Returns:
 *  - 'public'     no session needed
 *  - 'auth'       any signed-in, MFA-verified, approved user
 *  - a permission key from ROLE_PERMISSIONS_MATRIX that the user's role must hold
 *  - null         path is not one of the guarded legacy routes (let it fall through)
 */
export type LegacyRouteRequirement = 'public' | 'auth' | keyof RolePermissions | null;

const GUARDED_PREFIXES = [
  '/api/v1/cmdb/',
  '/api/v1/csdm/',
  '/api/v1/events/',
  '/api/v1/blast-radius/',
  '/api/v1/simulation/',
  '/api/v1/governance/state',
  '/api/v1/governance/review-decisions',
  '/api/v1/governance/remediate-',
  '/api/v1/pdi/',
  '/api/v1/ai/',
  '/api/v1/assurance/',
];

export function legacyRouteRequirement(method: string, rawPath: string): LegacyRouteRequirement {
  // Express matches routes case-insensitively (/API/v1/PDI/status reaches /api/v1/pdi/status),
  // so the policy must too, or changing the case of the path skips the guard.
  const path = rawPath.toLowerCase().replace(/\/+$/, '') || '/';
  const m = method.toUpperCase();

  if (path === '/api/health') return 'public';
  if (!GUARDED_PREFIXES.some((p) => path.startsWith(p) || `${path}/` === p)) return null;

  // Browser redirect from ServiceNow after OAuth consent: carries no bearer token,
  // protected instead by the one-time `state` value issued by /pdi/oauth/url.
  if (path === '/api/v1/pdi/oauth/callback') return 'public';

  const isRead = m === 'GET' || m === 'HEAD';

  if (path.startsWith('/api/v1/simulation/')) return 'canRunChaos';
  if (path.startsWith('/api/v1/governance/')) return isRead ? 'auth' : 'canRemediateIre';
  if (path === '/api/v1/pdi/provision-execute' || path === '/api/v1/pdi/provision-preview') return 'canProvisionPdi';
  if (
    path === '/api/v1/pdi/connect' ||
    path === '/api/v1/pdi/disconnect' ||
    path === '/api/v1/pdi/oauth/url' ||
    path === '/api/v1/pdi/oauth/exchange-code' ||
    path === '/api/v1/pdi/oauth/token' ||
    path === '/api/v1/pdi/confirm-framework'
  ) {
    return 'canConfigureServiceNowInstances';
  }
  if (path === '/api/v1/pdi/auto-connect' || path === '/api/v1/pdi/test-connection') return 'auth';
  if (path.startsWith('/api/v1/pdi/')) return isRead ? 'auth' : 'canManageCmdbAndPdi';
  // CI Intel handles role-specific deterministic RBAC filtering & conditional AI gating internally so viewers still get deterministic read-only guidance on assigned projects.
  if (path.startsWith('/api/v1/ai/ci-intel/')) return 'auth';
  if (path.startsWith('/api/v1/ai/')) return isRead ? 'auth' : 'canRunAiAdvisor';
  if (path.startsWith('/api/v1/cmdb/')) return isRead ? 'auth' : 'canManageCmdbAndPdi';
  if (path === '/api/v1/assurance/consent' && !isRead) return 'canManageBenchmarkConsent';
  // Checking a pack file changes nothing: any signed-in user may do it.
  if (path === '/api/v1/assurance/evidence-pack/verify') return 'auth';
  if (path.startsWith('/api/v1/assurance/')) return isRead ? 'auth' : 'canManageCmdbAndPdi';
  return 'auth';
}

/** Express middleware enforcing legacyRouteRequirement. Mount before the legacy routes. */
export function legacyRouteGuard(req: Request, res: Response, next: NextFunction) {
  const requirement = legacyRouteRequirement(req.method, req.path);
  if (requirement === null || requirement === 'public') {
    next();
    return;
  }
  requireAuth(req as AuthenticatedRequest, res, () => {
    if (requirement === 'auth') {
      next();
      return;
    }
    requirePermission(requirement)(req as AuthenticatedRequest, res, next);
  });
}
