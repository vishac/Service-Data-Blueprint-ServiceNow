/**
 * Safe Structured Project Scope Filter Compiler for Shared ServiceNow Instances.
 * Compiles validated field filters (Company, Domain, Business Service, CI Classes, Environment)
 * into clean ServiceNow encoded queries without permitting script or operator injection.
 */
import type { ProjectScopeFilter } from '../types/platform.ts';

export interface CompiledScopeFilter {
  isFiltered: boolean;
  summaryLabel: string;
  ciEncodedQuery: string;
  relEncodedQuery: string;
  taskEncodedQuery: string;
  incidentEncodedQuery: string;
}

const SAFE_VALUE_RE = /[\^=\r\n\t<>;"'`\\]/g;
const SAFE_CLASS_RE = /^[a-z][a-z0-9_]{1,63}$/i;
const SAFE_PREDICATE_CLAUSE_RE = /^([a-z][a-z0-9_.]{1,60})(=|!=|LIKE|STARTSWITH|ENDSWITH|IN|ISEMPTY|ISNOTEMPTY)([a-zA-Z0-9_.,*\-@ :/()-]{0,120})$/;

export function sanitizeSnFilterValue(raw: unknown): string {
  return String(raw || '')
    .replace(SAFE_VALUE_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

export function normalizeProjectScopeFilter(raw?: Partial<ProjectScopeFilter> | null): ProjectScopeFilter {
  const mode = raw?.mode === 'structured' ? 'structured' : 'all';
  const companyName = sanitizeSnFilterValue(raw?.companyName);
  const sysDomain = sanitizeSnFilterValue(raw?.sysDomain);
  const businessServiceName = sanitizeSnFilterValue(raw?.businessServiceName);
  const environment = sanitizeSnFilterValue(raw?.environment);
  const ciClasses = Array.isArray(raw?.ciClasses)
    ? Array.from(
        new Set(
          raw!.ciClasses
            .map((c) => String(c || '').trim().toLowerCase())
            .filter((c) => SAFE_CLASS_RE.test(c)),
        ),
      ).slice(0, 25)
    : [];

  let customPredicate = '';
  if (typeof raw?.customPredicate === 'string' && raw.customPredicate.trim()) {
    const clauses = raw.customPredicate
      .split('^')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 6);
    const safeClauses: string[] = [];
    for (const c of clauses) {
      const m = SAFE_PREDICATE_CLAUSE_RE.exec(c);
      if (m) {
        const [, field, op, val] = m;
        // Reject javascript: or gs. script constructs inside values
        if (!/javascript:|gs\.|eval\(/i.test(val)) {
          safeClauses.push(`${field}${op}${val}`);
        }
      }
    }
    customPredicate = safeClauses.join('^');
  }

  const hasStructured = Boolean(
    companyName || sysDomain || businessServiceName || ciClasses.length > 0 || environment || customPredicate,
  );

  return {
    mode: mode === 'structured' && hasStructured ? 'structured' : 'all',
    ...(companyName ? { companyName } : {}),
    ...(sysDomain ? { sysDomain } : {}),
    ...(businessServiceName ? { businessServiceName } : {}),
    ...(environment ? { environment } : {}),
    ...(ciClasses.length > 0 ? { ciClasses } : {}),
    ...(customPredicate ? { customPredicate } : {}),
  };
}

export function compileProjectScopeFilter(raw?: Partial<ProjectScopeFilter> | null): CompiledScopeFilter {
  const f = normalizeProjectScopeFilter(raw);
  if (f.mode !== 'structured') {
    return {
      isFiltered: false,
      summaryLabel: 'Whole ServiceNow Instance',
      ciEncodedQuery: '',
      relEncodedQuery: '',
      taskEncodedQuery: '',
      incidentEncodedQuery: '',
    };
  }

  const ciParts: string[] = [];
  const relParts: string[] = [];
  const taskParts: string[] = [];
  const incidentParts: string[] = [];
  const labels: string[] = [];

  if (f.companyName) {
    ciParts.push(`company.name=${f.companyName}`);
    relParts.push(`parent.company.name=${f.companyName}^ORchild.company.name=${f.companyName}`);
    taskParts.push(`cmdb_ci.company.name=${f.companyName}`);
    incidentParts.push(`company.name=${f.companyName}^ORcmdb_ci.company.name=${f.companyName}`);
    labels.push(`Company: ${f.companyName}`);
  }
  if (f.sysDomain) {
    ciParts.push(`sys_domain.name=${f.sysDomain}`);
    taskParts.push(`sys_domain.name=${f.sysDomain}`);
    incidentParts.push(`sys_domain.name=${f.sysDomain}`);
    labels.push(`Domain: ${f.sysDomain}`);
  }
  if (f.environment) {
    ciParts.push(`environment=${f.environment}`);
    taskParts.push(`cmdb_ci.environment=${f.environment}`);
    labels.push(`Env: ${f.environment}`);
  }
  if (f.ciClasses && f.ciClasses.length > 0) {
    ciParts.push(`sys_class_nameIN${f.ciClasses.join(',')}`);
    taskParts.push(`cmdb_ci.sys_class_nameIN${f.ciClasses.join(',')}`);
    labels.push(`Classes: ${f.ciClasses.slice(0, 3).join(', ')}${f.ciClasses.length > 3 ? ` +${f.ciClasses.length - 3}` : ''}`);
  }
  if (f.businessServiceName) {
    // Include either the service itself or CIs tied via name/support/service reference
    ciParts.push(`name=${f.businessServiceName}^ORu_business_service.name=${f.businessServiceName}`);
    incidentParts.push(`business_service.name=${f.businessServiceName}^ORcmdb_ci.name=${f.businessServiceName}`);
    labels.push(`Service: ${f.businessServiceName}`);
  }
  if (f.customPredicate) {
    ciParts.push(f.customPredicate);
    labels.push(`Filter: ${f.customPredicate}`);
  }

  return {
    isFiltered: ciParts.length > 0 || incidentParts.length > 0,
    summaryLabel: labels.length > 0 ? labels.join(' · ') : 'Whole ServiceNow Instance',
    ciEncodedQuery: ciParts.join('^'),
    relEncodedQuery: relParts.join('^'),
    taskEncodedQuery: taskParts.join('^'),
    incidentEncodedQuery: incidentParts.join('^'),
  };
}

export function combineSnQueries(...parts: Array<string | undefined | null>): string {
  return parts
    .map((p) => String(p || '').trim().replace(/^\^+|\^+$/g, ''))
    .filter(Boolean)
    .join('^');
}
