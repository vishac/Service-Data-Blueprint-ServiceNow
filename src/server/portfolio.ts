/**
 * Engagement portfolio routes: the internal, cross-customer delivery view and its PDF / Excel
 * exports.
 *
 * - Access: signed-in admin or project manager (canViewPortfolio), checked on the server.
 * - Scope: admins see every project; a project manager sees the projects they manage, created or
 *   are a member of (the same rule as GET /projects). On PostgreSQL the request snapshot is already
 *   limited to the caller's tenants by RLS; this filter narrows it to projects.
 * - Exports are built on the server from the same report object as the page, with the same
 *   filters and each export writes an audit entry (format, filters, counts).
 * - Read-only. Nothing here writes project data or calls ServiceNow.
 */
import express from 'express';
import { enterpriseDb } from './database.ts';
import {
  canAccessProject,
  getClientIp,
  isDemoLoginEnabled,
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from './enterpriseRoutes.ts';
import { buildPortfolio, isoDay, normaliseFilters, type PortfolioReport } from '../services/portfolioReport.ts';
import { buildPortfolioPdf, buildPortfolioXlsx, exportFileName } from './portfolioExport.ts';

export function portfolioForRequest(req: AuthenticatedRequest, now = new Date()): PortfolioReport {
  const state = enterpriseDb.getState();
  const user = req.authUser!;
  const projects = state.projects.filter((p) => canAccessProject(user, p.id));
  const ids = new Set(projects.map((p) => p.id));
  const customerIds = new Set(projects.map((p) => p.customerId));
  const inScope = <T extends { projectId: string }>(rows: T[] | undefined) => (rows || []).filter((r) => ids.has(r.projectId));
  return buildPortfolio(
    {
      customers: state.customers.filter((c) => customerIds.has(c.id)),
      projects,
      members: inScope(state.project_members),
      charters: inScope(state.project_charters),
      milestones: inScope(state.project_milestones),
      sprints: inScope(state.sprints),
      stories: inScope(state.stories),
      risks: inScope(state.project_risks),
      actions: inScope(state.action_plans),
      users: state.users.map((u) => ({ id: u.id, fullName: u.fullName })),
    },
    normaliseFilters(req.query as Record<string, unknown>),
    isoDay(now),
  );
}

export function createPortfolioRouter(): express.Router {
  const router = express.Router();
  const guard = [requireAuth, requirePermission('canViewPortfolio')] as const;

  router.get('/portfolio', ...guard, (req: AuthenticatedRequest, res) => {
    const report = portfolioForRequest(req);
    res.json({ success: true, data: report, meta: { generatedAt: new Date().toISOString(), demoLogin: isDemoLoginEnabled() } });
  });

  router.get('/portfolio/export', ...guard, async (req: AuthenticatedRequest, res) => {
    const format = String(req.query.format || '');
    if (format !== 'pdf' && format !== 'xlsx') {
      res.status(400).json({ success: false, field: 'format', message: 'format must be pdf or xlsx.' });
      return;
    }
    const user = req.authUser!;
    const now = new Date();
    const report = portfolioForRequest(req, now);
    const meta = { generatedAt: now, generatedBy: `${user.fullName} (${user.email})` };
    try {
      const buf = format === 'pdf' ? await buildPortfolioPdf(report, meta) : await buildPortfolioXlsx(report, meta);
      enterpriseDb.appendAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'PORTFOLIO_EXPORTED',
        entityType: 'portfolio',
        entityId: format,
        details: {
          format,
          filters: report.filters,
          engagements: report.kpis.engagements,
          customers: report.kpis.customers,
          risks: report.risks.length,
          demoEngagements: report.kpis.demoEngagements,
          bytes: buf.length,
        },
        ipAddress: getClientIp(req),
      });
      res.setHeader(
        'Content-Type',
        format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${exportFileName(report, format)}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buf);
    } catch (err) {
      console.error('[portfolio] export failed:', err);
      res.status(500).json({ success: false, message: 'The export could not be built. Nothing was downloaded.' });
    }
  });

  return router;
}
