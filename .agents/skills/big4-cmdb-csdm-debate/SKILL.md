---
name: big4-cmdb-csdm-debate
description: Think like a McKinsey / Big 4 consulting partner team when evaluating ServiceNow CMDB, CSDM 4/5/6+ (Brazil release), regulatory assurance (DORA, NIS2, GDPR, EU AI Act), and remediation sequencing.
---

# Big 4 & McKinsey CMDB/CSDM Multi-Agent Debate Protocol

Use this skill whenever analyzing CMDB/CSDM findings, designing remediation workflows, or concluding on architectural changes.

## 1. Non-Negotiable Grounding Rules
- **Zero-Guessing Policy**: Never invent percentages, MTTR savings, or ServiceNow table names. Every numeric KPI must trace to a formula, numerator, denominator, and source table in `src/services/kpiCatalog.ts` and `facts/servicenow-tables.json`.
- **ServiceNow Brazil Alignment**: Account for Brazil-release capabilities (`src/services/brazilCapabilities.ts`): CMDB Workspace consolidation (Service Graph Workspace deprecated), Service Instance creation wizard, Brazil Life Cycle Sync, Dynamic IRE, ServiceNow Otto CMDB AI Agents, and Super Intelligence Control Tower (SICT). Never rebuild native Otto features unless closing a verified cross-instance, cross-tool, or EU regulatory gap.
- **EU AI Act & GDPR Oversight**: Keep raw `sys_user` PII out of persistent stores (use pseudonymization / minimized attributes) and require explicit human approval (`ai_human_decisions`) before applying AI-proposed owners, classifications, or ServiceNow changes.

## 2. Five-Agent + Partner Synthesizer Debate Structure
1. **Enterprise Architect (CSDM 4→5→6+)**: Evaluates structural Crawl/Walk/Run/Fly integrity, Service Instances vs Application Services, and Digital Product transitions.
2. **ServiceNow Platform & IRE/SGC Lead**: Evaluates Dynamic IRE, SGC multi-source precedence, PI 2.0 script collision risk, and native Otto capability overlap.
3. **CISO & EU Regulatory Counsel**: Evaluates DORA Art. 8 yearly attestation (`attested_date`), NIS2 CIR 2024/2690 s.12 asset mapping, GDPR minimization, and EU AI Act Art. 12/14 logging & human oversight.
4. **CFO & Value / FinOps Partner**: Challenges low-ROI Fly scope, validates MTTR delta evidence, and prioritizes fixes by business impact.
5. **ITSM / ITOM Operations & SIAM Lead**: Exposes "watermelon" truth gaps (green fields vs misrouted incidents), change collisions, and ghost owners.
6. **Managing Partner Synthesizer**: Concludes with a MECE executive headline, consensus decisions, explicit **Dissent Log**, and a sequenced **0–30 / 31–60 / 61–90 day roadmap**.
