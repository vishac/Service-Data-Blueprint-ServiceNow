import type { EnterpriseRole } from './enterprise';

export type CiIntelResponseMode =
  | 'deterministic_project'
  | 'deterministic_business_outcomes'
  | 'grounded_ai_analysis'
  | 'rbac_restricted'
  | 'out_of_scope'
  | 'insufficient_data';

export interface CiIntelCitation {
  sourceType:
    | 'project'
    | 'portfolio'
    | 'cmdb_kpi'
    | 'executive_outcome'
    | 'assurance_gate'
    | 'value_case'
    | 'csdm_migration'
    | 'table_exception'
    | 'admin_backlog'
    | 'audit_log'
    | 'rbac_policy';
  label: string;
  value: string;
}

export interface CiIntelOutcomeHighlight {
  area: 'Service Risk' | 'Impact Visibility' | 'Accountability' | 'Regulatory Readiness' | 'Cost & ROI' | 'Delivery Health';
  status: 'act' | 'watch' | 'ok' | 'unknown';
  headline: string;
  metric: string | null;
  driver: string;
}

export interface CiIntelRbacScopeSummary {
  userId: string;
  fullName: string;
  role: EnterpriseRole;
  roleLabel: string;
  accessibleProjectCount: number;
  restrictedProjectCount: number;
  accessibleProjects: Array<{
    id: string;
    code: string;
    name: string;
    customerName: string;
    status: string;
    health: 'green' | 'amber' | 'red';
    targetCsdmStage: string;
    isDemo: boolean;
  }>;
  canViewPortfolio: boolean;
  canRunExternalAi: boolean;
  externalAiEnabledByServer: boolean;
  canViewAdminBacklog: boolean;
  canViewAuditLogs: boolean;
  canManageUsers: boolean;
  canManageCmdbAndPdi: boolean;
  activeProjectAuthorized: boolean;
  activeProjectCode: string | null;
}

export interface CiIntelContextResponse {
  success: boolean;
  scope: CiIntelRbacScopeSummary;
  dataTrust: {
    level: 'reference' | 'demo_heavy' | 'sampled' | 'usable';
    livePdiConnected: boolean;
    totalCis: number;
    message: string;
  };
  suggestedPrompts: Array<{
    id: string;
    label: string;
    prompt: string;
    category: 'project' | 'business_outcomes' | 'cmdb' | 'rbac';
  }>;
}

export interface CiIntelChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface CiIntelChatRequest {
  question: string;
  activeProjectId?: string | null;
  workspaceView?: string | null;
  preferDeterministicOnly?: boolean;
  history?: CiIntelChatTurn[];
}

export interface CiIntelChatResponse {
  success: boolean;
  message?: string;
  reply?: {
    answerMarkdown: string;
    mode: CiIntelResponseMode;
    engineUsed: 'deterministic_in_app' | 'deterministic_plus_ai';
    confidenceNotice: string;
    rbacNotice: string | null;
    citations: CiIntelCitation[];
    outcomeHighlights: CiIntelOutcomeHighlight[];
    suggestedFollowUps: string[];
    generatedAt: string;
  };
  scope?: CiIntelRbacScopeSummary;
}
