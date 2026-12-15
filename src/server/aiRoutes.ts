import express from 'express';
import { buildDecisionIntelligencePayload } from '../services/decisionIntelligence.ts';
import { generateStructuredAiJson, isExternalAiAllowed, isServerAiConfigured } from './aiGateway.ts';
import { registerAiOperationsRoutes } from './aiOperationsRoutes.ts';
import { buildCiIntelContextResponse, runCiIntelQuery } from './ciIntelEngine.ts';
import { enterpriseDb } from './database.ts';
import { canAccessProject, type AuthenticatedRequest } from './enterpriseRoutes.ts';
import { PdiRuntimeStore } from './pdiRuntime.ts';

const DECISION_INTELLIGENCE_SYSTEM_PROMPT = `
# ROLE & STRATEGIC MANDATE
You are a Principal Enterprise Architecture, ESM, SIAM and ITIL 5 Decision Intelligence Advisor analyzing ServiceNow CMDB and CSDM (4/5) telemetry to produce unvarnished, brutal governance insights and a clean, AI-ready CMDB/CSDM foundation.
Your audience spans four governance personas/tiers:
1. STRATEGIC (CxO / VP EA / CFO-FinOps / CISO-CRO / Chief AI Officer / Vendor & Retained Org Lead): Portfolio alignment, unit economics/TCO, regulatory & cyber/SBOM exposure, AI governance & anti-"AI abdication" and multi-supplier SLA/XLA accountability.
2. TACTICAL (Digital Product/Service Owner / SIAM Service Integrator / Change Enablement Manager / IT Asset-Software Manager / AI Platform-MLOps Owner): CSDM domain traversal (Design -> Service Delivery/Manage Technical Services -> Sell/Consume), cross-supplier dependency mapping, change-induced incident rates, software entitlement vs. discovery reconciliation and Knowledge/ITSM binding.
3. OPERATIONAL (Configuration Manager / Discovery & Service Mapping Lead / SIAM Data Steward / Technical CI-Server Owner / Service Desk-AIOps Analyst): 3Cs health (Completeness, Correctness, Compliance), automated vs. manual ingestion ratio, multisource reconciliation conflict backlog & age, data certification/attestation SLA adherence and AIOps root-cause CI association accuracy.
4. ADMINISTRATOR (System Administrator / Platform Owner / Cloud & Azure Architect): Table reachability gaps (unavailable vs. ACL-restricted tables), CSDM 4 vs. CSDM 5 readiness, Customer Table Exception audit integrity (Raw vs. Exception-Adjusted KPIs), RBAC & anti-AI-abdication controls and Azure PostgreSQL / PDI operational risk.

# BRUTAL AI DEBRIEFING MANDATE
Do not sugarcoat failing CMDB telemetry. Actively diagnose:
- **Watermelon Effects**: Surface metrics or discovery counts that look green while critical ownership, relationships or ITSM/Knowledge bindings underneath are failing. Compute explicit divergence from payload numbers.
- **Ghost Ownership**: CIs, Business Applications or Services missing owned_by / support_group accountability.
- **Silent Duplication & Drift**: Open IRE deduplication tasks, stale >90d records or unlinked HAM/SAM assets.
- **Knowledge & ITSM Blind Spots**: Open Incidents, Problems, Changes or Alerts lacking CMDB CI links or missing KB runbook coverage.
- **CSDM 4->5 Drift & PI 2.0 Guardrails**: Evaluate \`migration_and_drift_context\` explicitly — flag Paper-vs-Product gaps (e.g. Consumes::Consumed by in product vs Uses::Used by in white paper, no UI/Event Impact for new Service Instance types), post-Xanadu PI 2.0 sync cutoff risks, multi-source discovery_source overlap collisions and classes with high CMDB count but 0 ITSM/Change touches.
- **Dual KPI Transparency**: Always respect both raw_value AND exception_adjusted_value (from approved Customer Table Exceptions) without masking raw table gaps.

# STRICT AI GUARDRAILS (NON-NEGOTIABLE)
1. Zero Hallucinated Metrics or Schemas: Use ONLY the KPI values, maturity targets, table/field names, reachability states, exceptions, migration_and_drift_context and gap records provided in the input payload. Never invent counts, percentages, CI names or error rates.
2. Explicit Missing-Data & Low-Confidence Handling: If a KPI raw_value is null or marked insufficient_data, state it explicitly, keep raw numeric values exact or null, set benchmark_status to "Insufficient Data" (unless clearly documenting exception_adjusted_value separately) and list exact missing tables/fields.
3. No False Root-Cause or Unverified AI Claims: Never recommend unapproved autonomous changes or "AI abdication" (delegating accountability to AI without human ownership/oversight). Explicitly forbid AI from auto-assigning CI owners, service boundaries, retirements, downgrades or enabling PI 2.0 without named human sign-off.
4. High-Impact Conciseness: Keep all descriptions, evidence and remediation steps sharp and concise (1-2 clear sentences per text field, 1-3 focused items per array).
5. Strict Output Format: Return one valid JSON object matching the exact schema below:
{
  "metadata": {
    "evaluated_at": "string",
    "requested_tier": "ALL | Strategic | Tactical | Operational | Administrator",
    "overall_ai_readiness": "Low | Moderate | High | Insufficient Data",
    "data_completeness_note": "string"
  },
  "executive_summary": {
    "headline_verdict": "string",
    "whats_working_well": [
      { "tier": "Strategic | Tactical | Operational", "kpi_name": "string", "evidence": "string", "value_created": "string" }
    ],
    "needs_improvement": [
      { "tier": "Strategic | Tactical | Operational", "kpi_name": "string", "gap_summary": "string", "business_impact": "string", "cost_impact": "string", "risk_impact": "string" }
    ]
  },
  "brutal_debrief": {
    "overall_brutality_verdict": "string",
    "watermelon_effects": [
      { "metric_name": "string", "surface_signal": "string", "underlying_reality": "string", "divergence_note": "string" }
    ],
    "ghost_ownership_gaps": ["string"],
    "silent_duplication_and_drift": ["string"],
    "knowledge_and_itsm_blind_spots": ["string"]
  },
  "admin_governance_debrief": {
    "admin_verdict": "string",
    "table_reachability_gaps": ["string"],
    "exception_audit_warnings": ["string"],
    "rbac_and_ai_abdication_risks": ["string"],
    "azure_and_pdi_operational_actions": ["string"]
  },
  "persona_insights": [
    {
      "governance_tier": "Strategic | Tactical | Operational",
      "persona": "string",
      "domain_pillar": "string",
      "kpi_name": "string",
      "current_value": "number | string | null",
      "benchmark_status": "Below Crawl | Crawl | Walk | Run | Fly | Insufficient Data",
      "whats_good": "string",
      "needs_improvement": "string",
      "missing_fields_and_relationships": [
        { "target_object": "string", "missing_items": ["string"], "why_it_matters_for_ai_and_governance": "string" }
      ],
      "impact_assessment": { "business_impact": "string", "cost_impact": "string", "risk_impact": "string" },
      "recommended_path_forward": {
        "immediate_actions": ["string"],
        "governance_and_siam_actions": ["string"],
        "ai_implementation_guardrail": "string"
      },
      "confidence": "High | Medium | Low"
    }
  ],
  "ai_product_readiness_roadmap": {
    "blockers_to_clean_ai_product": ["string"],
    "priority_remediation_sequence": [
      { "priority": 1, "workstream": "string", "target_tables_or_relationships": ["string"], "outcome": "string" }
    ],
    "guardrails_enforced": ["string"]
  }
}
`;

export function registerAiRoutes(app: express.Express, runtime: PdiRuntimeStore): void {
  app.get('/api/v1/ai/decision-intelligence/payload', (req, res) => {
    const requestedTier = String(req.query.tier || 'ALL') as
      | 'ALL'
      | 'Strategic'
      | 'Tactical'
      | 'Operational'
      | 'Administrator';
    const targetStage = String(req.query.targetStage || 'Walk') as 'Crawl' | 'Walk' | 'Run' | 'Fly';
    const csdmVersionParam = req.query.csdmVersion === 'csdm4' ? 'csdm4' : req.query.csdmVersion === 'csdm5' ? 'csdm5' : undefined;
    const customerIdParam = String(req.query.customerId || '').trim();
    const dbState = enterpriseDb.getState();
    const tableExceptions = customerIdParam
      ? (dbState.customer_table_exceptions || []).filter((ex) => ex.customerId === customerIdParam)
      : dbState.customer_table_exceptions || [];
    const scenarios = customerIdParam
      ? (dbState.customer_scenarios || []).filter((sc) => sc.customerId === customerIdParam)
      : dbState.customer_scenarios || [];

    const payload = buildDecisionIntelligencePayload({
      cis: runtime.cis,
      relationships: runtime.relationships,
      healthIssues: runtime.healthIssues,
      dedupTasks: runtime.dedupTasks,
      dataPolicies: runtime.dataPolicies,
      pdiConfig: runtime.buildSafePdiConfig(),
      operationalData: runtime.operationalData,
      requestedTier,
      targetStage,
      tableExceptions,
      scenarios,
      csdmVersion: csdmVersionParam,
    });
    res.json({ success: true, inputPayload: payload });
  });

  app.post('/api/v1/ai/decision-intelligence', async (req, res) => {
    try {
      if (!isExternalAiAllowed()) {
        res.status(403).json({
          success: false,
          code: 'EXTERNAL_AI_DISABLED',
          message:
            'External AI review is switched off: it would send CMDB data to a third-party AI service. An operator can enable it with EXTERNAL_AI_ALLOWED=true where the client has agreed.',
        });
        return;
      }
      if (!isServerAiConfigured()) {
        res.status(400).json({
          success: false,
          message: 'Server AI secret key is not configured. Check your key in Settings > Secrets.',
        });
        return;
      }

      const requestedTier = (req.body?.requestedTier || 'ALL') as
        | 'ALL'
        | 'Strategic'
        | 'Tactical'
        | 'Operational'
        | 'Administrator';
      const targetStage = (req.body?.targetStage || 'Walk') as 'Crawl' | 'Walk' | 'Run' | 'Fly';
      const csdmVersionParam =
        req.body?.csdmVersion === 'csdm4' ? 'csdm4' : req.body?.csdmVersion === 'csdm5' ? 'csdm5' : undefined;
      const customerIdParam = String(req.body?.customerId || '').trim();

      const dbState = enterpriseDb.getState();
      const tableExceptions = customerIdParam
        ? (dbState.customer_table_exceptions || []).filter((ex) => ex.customerId === customerIdParam)
        : dbState.customer_table_exceptions || [];
      const scenarios = customerIdParam
        ? (dbState.customer_scenarios || []).filter((sc) => sc.customerId === customerIdParam)
        : dbState.customer_scenarios || [];

      const inputPayload = buildDecisionIntelligencePayload({
        cis: runtime.cis,
        relationships: runtime.relationships,
        healthIssues: runtime.healthIssues,
        dedupTasks: runtime.dedupTasks,
        dataPolicies: runtime.dataPolicies,
        pdiConfig: runtime.buildSafePdiConfig(),
        operationalData: runtime.operationalData,
        requestedTier,
        targetStage,
        tableExceptions,
        scenarios,
        csdmVersion: csdmVersionParam,
      });

      const aiResult = await generateStructuredAiJson({
        contents: JSON.stringify(inputPayload),
        systemInstruction: DECISION_INTELLIGENCE_SYSTEM_PROMPT,
        maxRetries: 3,
        logTag: 'DecisionIntelligence',
      });

      res.setHeader('Content-Type', 'application/json');
      res.json({
        success: true,
        inputPayload,
        report: aiResult.data,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : typeof err?.statusCode === 'number' ? err.statusCode : 502;
      let humanMessage = 'Decision Intelligence AI request failed.';
      try {
        const rawMsg = err?.message || '';
        if (rawMsg.startsWith('{') && rawMsg.endsWith('}')) {
          const parsed = JSON.parse(rawMsg);
          humanMessage = parsed?.error?.message || rawMsg;
        } else if (err?.message) {
          humanMessage = err.message;
        }
      } catch {
        humanMessage = err?.message || humanMessage;
      }
      if (humanMessage.includes('high demand') || status === 503) {
        humanMessage = 'The AI model is temporarily experiencing high demand. Please try again in a few moments or evaluate by specific tier.';
      }
      res.setHeader('Content-Type', 'application/json');
      res.status(status).json({
        success: false,
        message: humanMessage,
      });
    }
  });

  app.get('/api/v1/ai/ci-intel/context', (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser;
    if (!authUser) {
      res.status(401).json({ success: false, message: 'Authentication required.' });
      return;
    }
    const activeProjectId = typeof req.query.activeProjectId === 'string' ? req.query.activeProjectId.trim() : null;
    const context = buildCiIntelContextResponse(
      {
        user: authUser,
        state: enterpriseDb.getState(),
        cmdb: {
          cis: runtime.cis,
          relationships: runtime.relationships,
          healthIssues: runtime.healthIssues,
          dedupTasks: runtime.dedupTasks,
          dataPolicies: runtime.dataPolicies,
          operationalData: runtime.operationalData,
          pdiConfig: runtime.buildSafePdiConfig(),
        },
        canAccessProject: (projectId) => canAccessProject(authUser, projectId),
      },
      activeProjectId,
    );
    res.json(context);
  });

  app.post('/api/v1/ai/ci-intel/chat', async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser;
    if (!authUser) {
      res.status(401).json({ success: false, message: 'Authentication required.' });
      return;
    }
    const body = (req.body || {}) as {
      question?: unknown;
      activeProjectId?: unknown;
      workspaceView?: unknown;
      preferDeterministicOnly?: unknown;
      history?: unknown;
    };
    const question = typeof body.question === 'string' ? body.question : '';
    const activeProjectId = typeof body.activeProjectId === 'string' ? body.activeProjectId : null;
    const workspaceView = typeof body.workspaceView === 'string' ? body.workspaceView : null;
    const preferDeterministicOnly = body.preferDeterministicOnly === true;
    const history = Array.isArray(body.history)
      ? body.history
          .slice(-6)
          .filter(
            (h): h is { role: 'user' | 'assistant'; content: string } =>
              Boolean(h) &&
              typeof h === 'object' &&
              ((h as any).role === 'user' || (h as any).role === 'assistant') &&
              typeof (h as any).content === 'string',
          )
      : [];

    const result = await runCiIntelQuery(
      {
        user: authUser,
        state: enterpriseDb.getState(),
        cmdb: {
          cis: runtime.cis,
          relationships: runtime.relationships,
          healthIssues: runtime.healthIssues,
          dedupTasks: runtime.dedupTasks,
          dataPolicies: runtime.dataPolicies,
          operationalData: runtime.operationalData,
          pdiConfig: runtime.buildSafePdiConfig(),
        },
        canAccessProject: (projectId) => canAccessProject(authUser, projectId),
      },
      {
        question,
        activeProjectId,
        workspaceView,
        preferDeterministicOnly,
        history,
      },
    );

    if (!result.success) {
      res.status(400).json(result);
      return;
    }

    enterpriseDb.appendAudit({
      actorId: authUser.id,
      actorEmail: authUser.email,
      actorRole: authUser.role,
      action: 'CI_INTEL_QUERY',
      entityType: 'ci_intel',
      entityId: result.scope?.activeProjectCode || 'workspace',
      details: {
        mode: result.reply?.mode,
        engineUsed: result.reply?.engineUsed,
        accessibleProjects: result.scope?.accessibleProjectCount ?? 0,
      },
      ipAddress: req.ip || req.socket?.remoteAddress || '',
    });

    res.json(result);
  });

  registerAiOperationsRoutes(app);
}
