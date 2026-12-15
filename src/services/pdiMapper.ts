import {
  CiCategory,
  CiRelationship,
  CiStatus,
  ConfigurationItem,
  CsdmDomain,
  DataManagerAction,
  DataManagerPolicy,
  DeDuplicationTask,
  DiscoveredRelType,
  HealthIssueItem,
  PdiOperationalData,
  PdiTableModule,
  RelationshipType,
  ServiceNowAlert,
  ServiceNowAsset,
  ServiceNowChange,
  ServiceNowDiscoveryStatus,
  ServiceNowDuplicateAuditRow,
  ServiceNowIncident,
  ServiceNowIreIdentifierInfo,
  ServiceNowKnowledgeArticle,
  ServiceNowLicense,
  ServiceNowLifeCycleMappingInfo,
  ServiceNowLocation,
  ServiceNowProblem,
  ServiceNowReconciliationRuleInfo,
  ServiceNowSoftwareInstall,
  ServiceNowSubscriberRecord,
} from '../types/csdm';
import {
  CatalogTableKind,
  CSDM4_TABLES,
  CSDM5_TABLES,
  CSDM5_INDICATOR_TABLES,
  detectCsdmFrameworkFromTables,
  getCatalogForVersion,
  SERVICENOW_CORE_TABLES,
  SERVICENOW_SCAN_CATALOG,
  TableCatalogEntry,
} from '../data/csdmCatalogs';
import {
  isPiiFieldName,
  looksLikeEmailOrPhone,
  scrubPiiText,
} from './piiMasking';

export interface PdiMapperSecurityOptions {
  pseudonymizeUser?: (rawIdentifier: string) => string;
}

export {
  CSDM4_TABLES,
  CSDM5_TABLES,
  CSDM5_INDICATOR_TABLES,
  detectCsdmFrameworkFromTables,
  getCatalogForVersion,
  SERVICENOW_CORE_TABLES,
  SERVICENOW_SCAN_CATALOG,
};
export type { CatalogTableKind, TableCatalogEntry };

export interface ServiceNowRawRecord {
  [key: string]: unknown;
}

export function inferModuleForTable(tableName: string): PdiTableModule {
  const known = SERVICENOW_SCAN_CATALOG.find((t) => t.name === tableName);
  if (known) return known.module;
  if (tableName.startsWith('u_')) return 'custom';
  if (
    tableName === 'core_company' ||
    tableName.startsWith('cmn_') ||
    tableName === 'sys_user' ||
    tableName === 'sys_user_group' ||
    tableName === 'cmdb_group' ||
    tableName === 'ast_contract' ||
    tableName.startsWith('life_cycle_') ||
    tableName.startsWith('cmdb_model') ||
    tableName.includes('product_model')
  ) {
    return 'csdm_foundation';
  }
  if (tableName.startsWith('sn_gf_') || tableName.startsWith('sn_align_') || tableName === 'dmn_demand' || tableName === 'pm_project') {
    return 'csdm_ideation';
  }
  if (
    tableName.startsWith('sn_sbom') ||
    tableName.includes('_ai') ||
    tableName === 'alm_ai_system_digital_asset' ||
    tableName === 'cmdb_ci_sdlc_component'
  ) {
    return 'sbom_ai';
  }
  if (tableName === 'kb_knowledge' || tableName.startsWith('kb_')) return 'knowledge';
  if (tableName.startsWith('cmdb_sam') || tableName.startsWith('samp_') || tableName.includes('license') || tableName === 'cmdb_ci_spkg') return 'sam';
  if (tableName.startsWith('alm_') || tableName === 'fm_expense_line') return 'ham';
  if (tableName.startsWith('em_')) return 'itom_event';
  if (tableName.startsWith('discovery_') || tableName === 'sys_object_source') return 'discovery';
  if (tableName === 'incident' || tableName === 'change_request' || tableName === 'problem' || tableName === 'cmdb_ci_outage' || tableName === 'contract_sla') return 'itsm';
  if (
    tableName.includes('dup') ||
    tableName.includes('data_management') ||
    tableName.includes('health') ||
    tableName.includes('precedence') ||
    tableName.includes('reconciliation') ||
    tableName.startsWith('sn_getwell') ||
    tableName === 'cert_task'
  ) {
    return 'ire_governance';
  }
  return 'csdm_cmdb';
}

export function snDisplay(rec: ServiceNowRawRecord, field: string): string {
  const val = rec[field];
  if (val === null || val === undefined) return '';
  if (typeof val === 'object' && val !== null) {
    const obj = val as { display_value?: unknown; value?: unknown };
    if (obj.display_value !== undefined && obj.display_value !== null && obj.display_value !== '') {
      return String(obj.display_value);
    }
    if (obj.value !== undefined && obj.value !== null) {
      return String(obj.value);
    }
    return '';
  }
  return String(val);
}

export function snValue(rec: ServiceNowRawRecord, field: string): string {
  const val = rec[field];
  if (val === null || val === undefined) return '';
  if (typeof val === 'object' && val !== null) {
    const obj = val as { value?: unknown; display_value?: unknown };
    if (obj.value !== undefined && obj.value !== null && obj.value !== '') {
      return String(obj.value);
    }
    if (obj.display_value !== undefined && obj.display_value !== null) {
      return String(obj.display_value);
    }
    return '';
  }
  return String(val);
}

export function formatServiceNowVersion(props: {
  buildName?: string;
  buildTag?: string;
  war?: string;
}): string {
  const rawName = (props.buildName || '').trim();
  const rawTag = (props.buildTag || '').trim();
  const rawWar = (props.war || '').trim();

  let releaseName = rawName;
  if (!releaseName && rawTag) {
    const tagLower = rawTag.toLowerCase();
    const knownReleases: [string, string][] = [
      ['brazil', 'Brazil'],
      ['australia', 'Australia'],
      ['zurich', 'Zurich'],
      ['yokohama', 'Yokohama'],
      ['xanadu', 'Xanadu'],
      ['washington', 'Washington DC'],
      ['vancouver', 'Vancouver'],
      ['utah', 'Utah'],
      ['tokyo', 'Tokyo'],
    ];
    for (const [needle, label] of knownReleases) {
      if (tagLower.includes(needle)) {
        releaseName = label;
        break;
      }
    }
    if (!releaseName) {
      const m = rawTag.match(/glide-([a-z]+)-/i);
      if (m?.[1]) {
        releaseName = m[1].charAt(0).toUpperCase() + m[1].slice(1);
      }
    }
  }

  let patchLabel = '';
  const tagSource = `${rawTag} ${rawWar}`;
  const patchMatch = tagSource.match(/patch(\d+)/i);
  const hotfixMatch = tagSource.match(/hotfix(\d+)/i);
  if (patchMatch?.[1]) {
    patchLabel = `Patch ${patchMatch[1]}`;
  }
  if (hotfixMatch?.[1]) {
    patchLabel = patchLabel ? `${patchLabel} Hotfix ${hotfixMatch[1]}` : `Hotfix ${hotfixMatch[1]}`;
  }

  if (releaseName) {
    return `ServiceNow ${releaseName}${patchLabel ? ` ${patchLabel}` : ''}`;
  }
  if (rawTag) {
    return `ServiceNow (${rawTag})`;
  }
  return 'ServiceNow Instance (Release Verified)';
}

function mapOperationalStatus(statusText: string): CiStatus {
  const s = statusText.toLowerCase();
  if (s.includes('non-operational') || s.includes('retired') || s.includes('absent') || s === '2' || s === '6') {
    return 'offline';
  }
  if (s.includes('repair') || s.includes('maintenance') || s === '3' || s === '4') {
    return 'maintenance';
  }
  if (s.includes('degraded')) return 'degraded';
  if (s.includes('critical') || s.includes('down')) return 'critical';
  return 'operational';
}

function mapCriticality(critText: string): ConfigurationItem['criticality'] {
  const c = critText.trim().toLowerCase();
  if (!c) return 'unspecified';
  if (c.includes('1') || c.includes('most') || c.includes('mission')) return 'mission_critical';
  if (c.includes('2') || c.includes('somewhat') || c.includes('business')) return 'business_critical';
  if (c.includes('3') || c.includes('less') || c.includes('operational')) return 'operational';
  if (c.includes('4') || c.includes('non') || c.includes('low')) return 'non_critical';
  return 'operational';
}

function mapEnvironment(envText: string): ConfigurationItem['environment'] {
  const e = envText.trim().toLowerCase();
  if (!e) return 'unspecified';
  if (e.includes('prod')) return 'production';
  if (e.includes('stag') || e.includes('qa') || e.includes('test') || e.includes('uat')) return 'staging';
  if (e.includes('dev') || e.includes('sandbox')) return 'development';
  if (e.includes('dr') || e.includes('disaster')) return 'dr';
  return 'unspecified';
}

export function classifyTableDefaults(tableName: string, rawClass: string): {
  domain: CsdmDomain;
  category: CiCategory;
  tier: number;
} {
  const cls = rawClass.toLowerCase();
  if (tableName === 'cmdb_ci_service_business' || cls.includes('service_business')) {
    return { domain: 'sell_consume', category: 'business_service', tier: 1 };
  }
  if (tableName === 'service_offering' || cls.includes('service_offering')) {
    return { domain: 'sell_consume', category: 'business_service_offering', tier: 1 };
  }
  if (
    tableName === 'cmdb_ci_business_app' ||
    cls.includes('business_app') ||
    cls.includes('business_capability') ||
    cls.includes('business_process')
  ) {
    return { domain: 'design', category: 'business_application', tier: 2 };
  }
  if (tableName === 'cmdb_ci_information_object' || cls.includes('information_object')) {
    return { domain: 'design', category: 'information_object', tier: 2 };
  }
  if (
    tableName === 'cmdb_ci_sdlc_component' ||
    tableName === 'cmdb_ci_appl_ai_application' ||
    tableName === 'alm_ai_system_digital_asset' ||
    tableName === 'cmdb_ci_function_ai' ||
    cls.includes('sdlc_component') ||
    cls.includes('ai_system_digital_asset') ||
    cls.includes('_ai')
  ) {
    return { domain: 'design', category: 'application_model', tier: 2 };
  }
  if (
    tableName === 'cmdb_ci_service_technical' ||
    cls.includes('service_technical') ||
    cls === 'cmdb_ci_service'
  ) {
    return { domain: 'manage_technical_services', category: 'technical_service', tier: 3 };
  }
  if (cls.includes('query_based_service')) {
    return { domain: 'manage_technical_services', category: 'dynamic_ci_group', tier: 3 };
  }
  if (
    tableName === 'cmdb_ci_service_discovered' ||
    tableName === 'cmdb_ci_data_service_instance' ||
    tableName === 'cmdb_ci_network_service_instance' ||
    tableName === 'cmdb_ci_facility_service_instance' ||
    tableName === 'cmdb_ci_operational_process_service_instance' ||
    cls.includes('service_discovered') ||
    cls.includes('service_auto') ||
    cls.includes('service_calculated') ||
    cls.includes('service_instance') ||
    cls.includes('operational_process') ||
    cls.includes('service_group')
  ) {
    return { domain: 'manage_technical_services', category: 'application_service', tier: 3 };
  }
  if (tableName === 'cmdb_ci_cloud_database' || cls.includes('cloud_database')) {
    return { domain: 'operate', category: 'database_cluster', tier: 4 };
  }
  if (tableName === 'cmdb_ci_database' || cls.includes('database') || cls.includes('_db_') || cls.includes('mysql') || cls.includes('ora_instance') || cls.includes('mssql') || cls.includes('postgresql')) {
    return { domain: 'operate', category: 'database', tier: 4 };
  }
  if (tableName === 'cmdb_ci_kubernetes_cluster' || cls.includes('kubernetes') || cls.includes('cluster')) {
    return { domain: 'operate', category: 'kubernetes_cluster', tier: 4 };
  }
  if (cls.includes('docker_container')) {
    return { domain: 'operate', category: 'k8s_pod', tier: 4 };
  }
  if (tableName === 'cmdb_ci_lb' || cls.includes('_lb') || cls.includes('load_balancer')) {
    return { domain: 'operate', category: 'load_balancer', tier: 4 };
  }
  if (cls.includes('gateway')) {
    return { domain: 'operate', category: 'api_gateway', tier: 4 };
  }
  if (cls.includes('storage') || cls.includes('san_') || cls.includes('nas_')) {
    return { domain: 'operate', category: 'cloud_storage', tier: 4 };
  }
  if (tableName === 'cmdb_ci_network_gear' || tableName === 'cmdb_ci_netgear' || cls.includes('netgear') || cls.includes('network') || cls.includes('switch') || cls.includes('router') || cls.includes('firewall')) {
    return { domain: 'operate', category: 'vpc_network', tier: 4 };
  }
  if (cls.includes('esx') || cls.includes('hypervisor') || cls.includes('vcenter')) {
    return { domain: 'operate', category: 'virtual_host', tier: 4 };
  }
  if (cls.includes('web_server') || cls.includes('apache') || cls.includes('nginx') || cls.includes('iis')) {
    return { domain: 'operate', category: 'web_server', tier: 4 };
  }
  if (cls.includes('pdu') || cls.includes('ups') || cls.includes('power')) {
    return { domain: 'operate', category: 'pdu', tier: 4 };
  }
  if (tableName === 'cmdb_ci_datacenter' || cls.includes('datacenter') || cls.includes('rack')) {
    return { domain: 'foundation', category: 'datacenter', tier: 5 };
  }
  if (cls.includes('cloud_region') || cls.includes('availability_zone')) {
    return { domain: 'foundation', category: 'cloud_region', tier: 5 };
  }
  if (
    tableName === 'cmdb_ci_appl' ||
    cls.includes('cmdb_ci_appl') ||
    cls.includes('app_server') ||
    cls.includes('tomcat') ||
    cls.includes('jboss') ||
    cls.includes('weblogic')
  ) {
    return { domain: 'operate', category: 'app_component', tier: 4 };
  }
  if (
    tableName === 'cmdb_ci_server' ||
    tableName === 'cmdb_ci_linux_server' ||
    tableName === 'cmdb_ci_win_server' ||
    tableName === 'cmdb_ci_vm_instance' ||
    cls.includes('server') ||
    cls.includes('linux') ||
    cls.includes('win') ||
    cls.includes('vm_instance') ||
    cls.includes('ec2_instance') ||
    cls.includes('azure_vm') ||
    cls.includes('gcp_instance') ||
    cls.includes('computer')
  ) {
    return { domain: 'operate', category: 'virtual_machine', tier: 4 };
  }
  return { domain: 'operate', category: 'virtual_machine', tier: 4 };
}

function calcDaysAgo(dateStr: string): number | undefined {
  if (!dateStr) return undefined;
  const parsed = Date.parse(dateStr.replace(' ', 'T') + (dateStr.includes('Z') ? '' : 'Z'));
  if (Number.isNaN(parsed)) return undefined;
  return Math.max(0, Math.floor((Date.now() - parsed) / (1000 * 60 * 60 * 24)));
}

/**
 * Strictly maps a live ServiceNow CMDB record without inventing owners, environments,
 * or fabricated CPU/latency telemetry.
 */
export function mapServiceNowCiRecord(
  rec: ServiceNowRawRecord,
  tableName: string,
  instanceHost: string,
  options?: PdiMapperSecurityOptions,
): ConfigurationItem | null {
  const sysId = snValue(rec, 'sys_id');
  const name = scrubPiiText(snDisplay(rec, 'name') || snDisplay(rec, 'short_description'));
  if (!name && !sysId) return null;

  const rawClass = snValue(rec, 'sys_class_name') || tableName;
  const defaults = classifyTableDefaults(tableName, rawClass);
  const updatedOn = snDisplay(rec, 'sys_updated_on');
  const daysAgo = calcDaysAgo(updatedOn);

  const id = sysId ? `sn-${sysId}` : `sn-${tableName}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const status = mapOperationalStatus(snDisplay(rec, 'operational_status') || snDisplay(rec, 'install_status'));
  const criticality = mapCriticality(snDisplay(rec, 'busines_criticality') || snDisplay(rec, 'criticality'));
  const environment = mapEnvironment(snDisplay(rec, 'environment') || snDisplay(rec, 'u_environment'));

  const ownedByVal = snValue(rec, 'owned_by');
  const ownedByDisp = snDisplay(rec, 'owned_by');
  const rawOwnerId = ownedByVal || ownedByDisp;
  const ownedBy = !rawOwnerId
    ? ''
    : options?.pseudonymizeUser
      ? options.pseudonymizeUser(rawOwnerId)
      : looksLikeEmailOrPhone(ownedByDisp)
        ? '[REDACTED_USER]'
        : scrubPiiText(ownedByDisp);
  const supportGroup = snDisplay(rec, 'support_group');
  const managedByGroup = snDisplay(rec, 'managed_by_group');
  const lifeCycleStage = snDisplay(rec, 'life_cycle_stage');
  const lifeCycleStageStatus = snDisplay(rec, 'life_cycle_stage_status');
  const installStatus = snDisplay(rec, 'install_status');
  const businessProcess = snDisplay(rec, 'business_process');
  const costCenter = snDisplay(rec, 'cost_center');

  return {
    id,
    name: name || id,
    domain: defaults.domain,
    category: defaults.category,
    ciClass: rawClass,
    status,
    tier: defaults.tier,
    environment,
    version: snDisplay(rec, 'version') || snDisplay(rec, 'os_version') || undefined,
    ipAddress: snDisplay(rec, 'ip_address') || undefined,
    serialNumber: snDisplay(rec, 'serial_number') || undefined,
    macAddress: snDisplay(rec, 'mac_address') || undefined,
    discoverySource: snDisplay(rec, 'discovery_source') || undefined,
    region: snDisplay(rec, 'location') || undefined,
    owner: ownedBy || '',
    supportGroup: supportGroup || undefined,
    managedByGroup: managedByGroup || undefined,
    lifeCycleStage: lifeCycleStage || undefined,
    lifeCycleStageStatus: lifeCycleStageStatus || undefined,
    installStatus: installStatus || undefined,
    businessProcess: businessProcess || undefined,
    costCenter: costCenter || '',
    criticality,
    lastDiscoveredDaysAgo: daysAgo,
    sysUpdatedOn: updatedOn || undefined,
    dataSource: 'servicenow_pdi',
    hasLiveTelemetry: false,
    metrics: {
      cpuUsage: 0,
      memoryUsage: 0,
      latencyMs: 0,
      requestsPerSec: 0,
      errorRate: 0,
      uptimePercentage: 0,
    },
    attributes: {
      sysId,
      sourceTable: tableName,
      sysClassName: rawClass,
      pdiInstance: instanceHost,
      lastUpdated: updatedOn || '',
      fqdn: snDisplay(rec, 'fqdn') || '',
      os: snDisplay(rec, 'os') || '',
      supportGroup: supportGroup || '',
      managedByGroup: managedByGroup || '',
      lifeCycleStage: lifeCycleStage || '',
      lifeCycleStageStatus: lifeCycleStageStatus || '',
      installStatus: installStatus || '',
      operationalStatus: snDisplay(rec, 'operational_status') || '',
      // ICT third-party provider for the regulatory evidence pack (cmdb_ci.vendor, else manufacturer).
      vendor: snDisplay(rec, 'vendor') || snDisplay(rec, 'manufacturer') || '',
      // CI attestation (CMDB Data Manager): the evidence of a yearly review. Only set when the
      // instance returned the field, so "not loaded" and "never attested" stay different.
      ...(Object.prototype.hasOwnProperty.call(rec, 'attested_date')
        ? { attestedDate: snValue(rec, 'attested_date') || '', attestationStatus: snDisplay(rec, 'attestation_status') || '' }
        : {}),
    },
  };
}

function mapRelType(typeLabel: string): RelationshipType {
  const t = typeLabel.toLowerCase();
  if (t.includes('runs on') || t.includes('runs')) return 'runs_on';
  if (t.includes('contains')) return 'contains';
  if (t.includes('consumes')) return 'consumes';
  if (t.includes('hosted')) return 'hosted_in';
  if (t.includes('managed')) return 'managed_by';
  if (t.includes('connects')) return 'connects_to';
  return 'depends_on';
}

export function mapServiceNowRelationship(rec: ServiceNowRawRecord): CiRelationship | null {
  const sysId = snValue(rec, 'sys_id');
  const parentId = snValue(rec, 'parent');
  const childId = snValue(rec, 'child');
  if (!parentId || !childId) return null;

  const typeLabel = snDisplay(rec, 'type') || 'Depends on::Used by';
  return {
    id: sysId ? `sn-rel-${sysId}` : `sn-rel-${parentId}-${childId}`,
    sourceId: `sn-${parentId}`,
    targetId: `sn-${childId}`,
    type: mapRelType(typeLabel),
    label: typeLabel,
    status: 'healthy',
    trafficSpeed: 0.9,
    latencyMs: 0,
    bandwidthMbps: 0,
  };
}

export function mapServiceNowRelType(rec: ServiceNowRawRecord): DiscoveredRelType | null {
  const sysId = snValue(rec, 'sys_id');
  const name = snDisplay(rec, 'name');
  if (!sysId && !name) return null;
  return {
    sysId,
    name: name || `${snDisplay(rec, 'parent_descriptor')}::${snDisplay(rec, 'child_descriptor')}`,
    parentDescriptor: snDisplay(rec, 'parent_descriptor'),
    childDescriptor: snDisplay(rec, 'child_descriptor'),
    count: 0,
  };
}

export function mapServiceNowIncident(rec: ServiceNowRawRecord): ServiceNowIncident | null {
  const sysId = snValue(rec, 'sys_id');
  const number = snDisplay(rec, 'number');
  if (!sysId && !number) return null;
  const priority = snDisplay(rec, 'priority');
  const severity = snDisplay(rec, 'severity');
  const majorFlag = snValue(rec, 'major_incident_state').toLowerCase();
  const isMajorIncident =
    majorFlag === 'accepted' ||
    priority.startsWith('1') ||
    priority.toLowerCase().includes('critical') ||
    priority.startsWith('2') ||
    priority.toLowerCase().includes('high');
  const cmdbCiVal = snValue(rec, 'cmdb_ci');
  const bsVal = snValue(rec, 'business_service');

  return {
    sysId,
    number: number || sysId,
    shortDescription: scrubPiiText(snDisplay(rec, 'short_description')) || '(No description)',
    priority: priority || 'Unspecified',
    severity: severity || priority || 'Unspecified',
    state: snDisplay(rec, 'state') || 'Unknown',
    cmdbCiId: cmdbCiVal ? `sn-${cmdbCiVal}` : undefined,
    cmdbCiName: snDisplay(rec, 'cmdb_ci') || undefined,
    businessServiceId: bsVal ? `sn-${bsVal}` : undefined,
    businessServiceName: snDisplay(rec, 'business_service') || undefined,
    assignmentGroup: snDisplay(rec, 'assignment_group') || undefined,
    openedAt: snDisplay(rec, 'opened_at') || snDisplay(rec, 'sys_created_on'),
    isMajorIncident,
  };
}

export function mapServiceNowChange(rec: ServiceNowRawRecord): ServiceNowChange | null {
  const sysId = snValue(rec, 'sys_id');
  const number = snDisplay(rec, 'number');
  if (!sysId && !number) return null;
  const cmdbCiVal = snValue(rec, 'cmdb_ci');
  return {
    sysId,
    number: number || sysId,
    shortDescription: scrubPiiText(snDisplay(rec, 'short_description')) || '(No description)',
    type: snDisplay(rec, 'type') || 'Normal',
    risk: snDisplay(rec, 'risk') || 'Unspecified',
    state: snDisplay(rec, 'state') || 'Unknown',
    cmdbCiId: cmdbCiVal ? `sn-${cmdbCiVal}` : undefined,
    cmdbCiName: snDisplay(rec, 'cmdb_ci') || undefined,
    startDate: snDisplay(rec, 'start_date') || undefined,
    endDate: snDisplay(rec, 'end_date') || undefined,
    assignmentGroup: snDisplay(rec, 'assignment_group') || undefined,
  };
}

export function mapServiceNowProblem(rec: ServiceNowRawRecord): ServiceNowProblem | null {
  const sysId = snValue(rec, 'sys_id');
  const number = snDisplay(rec, 'number');
  if (!sysId && !number) return null;
  const cmdbCiVal = snValue(rec, 'cmdb_ci');
  return {
    sysId,
    number: number || sysId,
    shortDescription: scrubPiiText(snDisplay(rec, 'short_description')) || '(No description)',
    priority: snDisplay(rec, 'priority') || 'Unspecified',
    state: snDisplay(rec, 'state') || 'Unknown',
    cmdbCiId: cmdbCiVal ? `sn-${cmdbCiVal}` : undefined,
    cmdbCiName: snDisplay(rec, 'cmdb_ci') || undefined,
    knownError: snValue(rec, 'known_error').toLowerCase() === 'true',
  };
}

export function mapServiceNowAlert(rec: ServiceNowRawRecord): ServiceNowAlert | null {
  const sysId = snValue(rec, 'sys_id');
  const number = snDisplay(rec, 'number');
  if (!sysId && !number) return null;
  const cmdbCiVal = snValue(rec, 'cmdb_ci');
  return {
    sysId,
    number: number || sysId,
    description: scrubPiiText(snDisplay(rec, 'description') || snDisplay(rec, 'short_description')) || '(No alert text)',
    severity: snDisplay(rec, 'severity') || 'Unspecified',
    state: snDisplay(rec, 'state') || 'Open',
    source: snDisplay(rec, 'source') || undefined,
    cmdbCiId: cmdbCiVal ? `sn-${cmdbCiVal}` : undefined,
    cmdbCiName: snDisplay(rec, 'cmdb_ci') || undefined,
    createdOn: snDisplay(rec, 'sys_created_on'),
    metricName: snDisplay(rec, 'metric_name') || undefined,
  };
}

export function mapServiceNowDiscoveryStatus(rec: ServiceNowRawRecord): ServiceNowDiscoveryStatus | null {
  const sysId = snValue(rec, 'sys_id');
  const name = snDisplay(rec, 'name') || snDisplay(rec, 'number');
  if (!sysId && !name) return null;
  return {
    sysId,
    name: name || sysId,
    state: snDisplay(rec, 'state') || 'Unknown',
    source: snDisplay(rec, 'source') || snDisplay(rec, 'mid_server') || undefined,
    started: snDisplay(rec, 'started') || snDisplay(rec, 'sys_created_on'),
    completed: snDisplay(rec, 'completed') || undefined,
    deviceCount: snValue(rec, 'device_count') ? Number(snValue(rec, 'device_count')) : undefined,
    ciCount: snValue(rec, 'ci_count') ? Number(snValue(rec, 'ci_count')) : undefined,
  };
}

export function mapServiceNowAsset(
  rec: ServiceNowRawRecord,
  options?: PdiMapperSecurityOptions,
): ServiceNowAsset | null {
  const sysId = snValue(rec, 'sys_id');
  const displayName = snDisplay(rec, 'display_name') || snDisplay(rec, 'model') || snDisplay(rec, 'asset_tag');
  if (!sysId && !displayName) return null;
  const ciVal = snValue(rec, 'ci');
  const assignedRaw = snValue(rec, 'assigned_to') || snDisplay(rec, 'assigned_to');
  const assignedDisp = snDisplay(rec, 'assigned_to');
  const assignedTo = !assignedRaw
    ? undefined
    : options?.pseudonymizeUser
      ? options.pseudonymizeUser(assignedRaw)
      : looksLikeEmailOrPhone(assignedDisp)
        ? '[REDACTED_USER]'
        : scrubPiiText(assignedDisp);
  return {
    sysId,
    assetTag: snDisplay(rec, 'asset_tag') || '-',
    displayName: scrubPiiText(displayName || sysId),
    modelCategory: snDisplay(rec, 'model_category') || 'Hardware',
    installStatus: snDisplay(rec, 'install_status') || 'Unknown',
    substatus: snDisplay(rec, 'substatus') || undefined,
    ciId: ciVal ? `sn-${ciVal}` : undefined,
    ciName: snDisplay(rec, 'ci') || undefined,
    assignedTo,
    serialNumber: snDisplay(rec, 'serial_number') || undefined,
  };
}

export function mapServiceNowSoftwareInstall(rec: ServiceNowRawRecord): ServiceNowSoftwareInstall | null {
  const sysId = snValue(rec, 'sys_id');
  const displayName = snDisplay(rec, 'display_name') || snDisplay(rec, 'name');
  if (!sysId && !displayName) return null;
  const instVal = snValue(rec, 'installed_on');
  return {
    sysId,
    displayName: displayName || sysId,
    version: snDisplay(rec, 'version') || undefined,
    publisher: snDisplay(rec, 'publisher') || undefined,
    installedOnCiId: instVal ? `sn-${instVal}` : undefined,
    installedOnCiName: snDisplay(rec, 'installed_on') || undefined,
  };
}

export function mapServiceNowLicense(rec: ServiceNowRawRecord): ServiceNowLicense | null {
  const sysId = snValue(rec, 'sys_id');
  const displayName = snDisplay(rec, 'display_name') || snDisplay(rec, 'software_model') || snDisplay(rec, 'name');
  if (!sysId && !displayName) return null;
  return {
    sysId,
    displayName: displayName || sysId,
    softwareModel: snDisplay(rec, 'software_model') || undefined,
    purchasedRights: Number(snValue(rec, 'purchased_rights') || 0),
    allocatedRights: Number(snValue(rec, 'allocated_rights') || 0),
    state: snDisplay(rec, 'state') || snDisplay(rec, 'install_status') || 'Unknown',
  };
}

export function mapServiceNowKnowledgeArticle(
  rec: ServiceNowRawRecord,
  options?: PdiMapperSecurityOptions,
): ServiceNowKnowledgeArticle | null {
  const sysId = snValue(rec, 'sys_id');
  const number = snDisplay(rec, 'number') || (sysId ? `KB-${sysId.slice(0, 7).toUpperCase()}` : '');
  const shortDescription = scrubPiiText(snDisplay(rec, 'short_description') || snDisplay(rec, 'topic'));
  if (!sysId && !number && !shortDescription) return null;
  const ciVal = snValue(rec, 'cmdb_ci') || snValue(rec, 'u_cmdb_ci');
  const authorRaw = snValue(rec, 'author') || snDisplay(rec, 'author');
  const authorDisp = snDisplay(rec, 'author');
  const author = !authorRaw
    ? undefined
    : options?.pseudonymizeUser
      ? options.pseudonymizeUser(authorRaw)
      : looksLikeEmailOrPhone(authorDisp)
        ? '[REDACTED_USER]'
        : scrubPiiText(authorDisp);
  return {
    sysId: sysId || number,
    number: number || sysId,
    shortDescription: shortDescription || '(Untitled Knowledge Article)',
    knowledgeBase: snDisplay(rec, 'kb_knowledge_base') || undefined,
    category: snDisplay(rec, 'kb_category') || snDisplay(rec, 'topic') || undefined,
    workflowState: snDisplay(rec, 'workflow_state') || 'published',
    cmdbCiId: ciVal ? `sn-${ciVal}` : undefined,
    cmdbCiName: snDisplay(rec, 'cmdb_ci') || snDisplay(rec, 'u_cmdb_ci') || undefined,
    author,
    sysUpdatedOn: snDisplay(rec, 'sys_updated_on') || undefined,
  };
}

export function mapServiceNowLocation(rec: ServiceNowRawRecord): ServiceNowLocation | null {
  const sysId = snValue(rec, 'sys_id');
  const name = snDisplay(rec, 'name');
  if (!sysId && !name) return null;
  return {
    sysId: sysId || name,
    name: name || sysId,
    city: snDisplay(rec, 'city') || undefined,
    state: snDisplay(rec, 'state') || undefined,
    country: snDisplay(rec, 'country') || undefined,
    parentId: snValue(rec, 'parent') || undefined,
    parentName: snDisplay(rec, 'parent') || undefined,
  };
}

export function mapServiceNowSubscriber(
  rec: ServiceNowRawRecord,
  tableName: string,
  options?: PdiMapperSecurityOptions,
): ServiceNowSubscriberRecord | null {
  const sysId = snValue(rec, 'sys_id');
  if (!sysId) return null;
  const serviceOfferingVal = snValue(rec, 'service_offering');
  const serviceVal = snValue(rec, 'service') || snValue(rec, 'business_service');
  const userVal = snValue(rec, 'sys_user') || snValue(rec, 'user');
  const userDisp = snDisplay(rec, 'sys_user') || snDisplay(rec, 'user');
  const locVal = snValue(rec, 'cmn_location') || snValue(rec, 'location');
  const deptName = snDisplay(rec, 'cmn_department') || snDisplay(rec, 'department') || undefined;
  const compName = snDisplay(rec, 'core_company') || snDisplay(rec, 'company') || undefined;
  const explicitCount = Number(snValue(rec, 'u_user_count') || snValue(rec, 'user_count') || 0);
  const tokenizedUser = userVal
    ? options?.pseudonymizeUser
      ? options.pseudonymizeUser(userVal)
      : looksLikeEmailOrPhone(userDisp)
        ? '[REDACTED_USER]'
        : scrubPiiText(userDisp)
    : undefined;
  return {
    sysId,
    sourceTable: tableName,
    serviceId: serviceVal ? `sn-${serviceVal}` : undefined,
    serviceName: snDisplay(rec, 'service') || snDisplay(rec, 'business_service') || undefined,
    offeringId: serviceOfferingVal ? `sn-${serviceOfferingVal}` : undefined,
    offeringName: snDisplay(rec, 'service_offering') || undefined,
    subscriberId: tokenizedUser || locVal || undefined,
    subscriberName:
      tokenizedUser ||
      snDisplay(rec, 'cmn_location') ||
      snDisplay(rec, 'location') ||
      deptName ||
      compName ||
      snDisplay(rec, 'sys_user_group') ||
      'Subscriber',
    locationId: locVal || undefined,
    locationName: snDisplay(rec, 'cmn_location') || snDisplay(rec, 'location') || undefined,
    departmentName: deptName,
    companyName: compName,
    userCountEstimate: explicitCount > 0 ? explicitCount : 1,
  };
}

export function mapServiceNowDuplicateAuditResult(
  rec: ServiceNowRawRecord,
): ServiceNowDuplicateAuditRow | null {
  const sysId = snValue(rec, 'sys_id');
  const taskId = snValue(rec, 'follow_on_task') || snValue(rec, 'task');
  const dupCiId = snValue(rec, 'duplicate_ci');
  if (!sysId && !dupCiId) return null;
  return {
    sysId: sysId || `${taskId}-${dupCiId}`,
    taskId,
    taskNumber: snDisplay(rec, 'follow_on_task') || snDisplay(rec, 'task') || undefined,
    duplicateCiId: dupCiId ? `sn-${dupCiId}` : '',
    duplicateCiName: snDisplay(rec, 'duplicate_ci') || undefined,
  };
}

export function mapServiceNowDedupTask(
  rec: ServiceNowRawRecord,
  auditByTaskSysId?: Map<string, ServiceNowDuplicateAuditRow[]>,
  ciById?: Map<string, ConfigurationItem>,
  relCountByCiId?: Map<string, number>,
): DeDuplicationTask | null {
  const sysId = snValue(rec, 'sys_id');
  const number = snDisplay(rec, 'number') || (sysId ? `DUP-${sysId.slice(0, 7).toUpperCase()}` : '');
  if (!number) return null;

  const rawState = snDisplay(rec, 'state').toLowerCase();
  const state: DeDuplicationTask['state'] =
    rawState.includes('closed') || rawState.includes('resolved') || rawState.includes('complete')
      ? 'remediated'
      : rawState.includes('ignore') || rawState.includes('cancel')
        ? 'ignored'
        : 'open';

  const ciClass =
    snDisplay(rec, 'cmdb_ci.sys_class_name') ||
    snDisplay(rec, 'table') ||
    snValue(rec, 'table') ||
    'cmdb_ci';
  const shortDesc = scrubPiiText(
    snDisplay(rec, 'short_description') ||
      snDisplay(rec, 'description') ||
      `Duplicate CI detection task (${number})`,
  );

  const linkedAudits = sysId && auditByTaskSysId ? auditByTaskSysId.get(sysId) || [] : [];
  const cmdbCiSysId = snValue(rec, 'cmdb_ci');
  const cmdbCiName = snDisplay(rec, 'cmdb_ci');

  const duplicateGroup: DeDuplicationTask['duplicateGroup'] = [];
  const seenCandidateIds = new Set<string>();

  for (const aud of linkedAudits) {
    if (!aud.duplicateCiId || seenCandidateIds.has(aud.duplicateCiId)) continue;
    seenCandidateIds.add(aud.duplicateCiId);
    const matchedCi = ciById?.get(aud.duplicateCiId);
    duplicateGroup.push({
      id: aud.duplicateCiId,
      name: matchedCi?.name || aud.duplicateCiName || aud.duplicateCiId,
      ciClass: matchedCi?.ciClass || ciClass,
      serialNumber: matchedCi?.serialNumber,
      macAddress: matchedCi?.macAddress,
      ipAddress: matchedCi?.ipAddress,
      discoverySource: matchedCi?.discoverySource || 'Unrecorded',
      createdDaysAgo: matchedCi?.lastDiscoveredDaysAgo ?? (calcDaysAgo(snDisplay(rec, 'sys_created_on')) ?? 0),
      relationshipsCount: relCountByCiId?.get(aud.duplicateCiId) ?? 0,
      isMasterCandidate: duplicateGroup.length === 0,
    });
  }

  if (duplicateGroup.length === 0 && cmdbCiSysId) {
    const ciKey = `sn-${cmdbCiSysId}`;
    const matchedCi = ciById?.get(ciKey);
    duplicateGroup.push({
      id: ciKey,
      name: matchedCi?.name || cmdbCiName || ciKey,
      ciClass: matchedCi?.ciClass || ciClass,
      serialNumber: matchedCi?.serialNumber,
      macAddress: matchedCi?.macAddress,
      ipAddress: matchedCi?.ipAddress,
      discoverySource: matchedCi?.discoverySource || snDisplay(rec, 'assignment_group') || 'Unrecorded',
      createdDaysAgo: matchedCi?.lastDiscoveredDaysAgo ?? (calcDaysAgo(snDisplay(rec, 'sys_created_on')) ?? 0),
      relationshipsCount: relCountByCiId?.get(ciKey) ?? 0,
      isMasterCandidate: true,
    });
  }

  return {
    id: number,
    shortDescription: shortDesc,
    ciClass,
    matchingAttribute: snDisplay(rec, 'match_criteria') || snDisplay(rec, 'assignment_group') || 'IRE Identification Rule',
    state,
    createdDate: snDisplay(rec, 'sys_created_on') || '',
    duplicateGroup,
  };
}

export function mapServiceNowReconciliationRule(
  rec: ServiceNowRawRecord,
): ServiceNowReconciliationRuleInfo | null {
  const sysId = snValue(rec, 'sys_id');
  const name = snDisplay(rec, 'name') || snDisplay(rec, 'applies_to');
  if (!sysId && !name) return null;
  const activeStr = snValue(rec, 'active').toLowerCase();
  return {
    sysId: sysId || name,
    name: name || sysId,
    appliesTo: snDisplay(rec, 'applies_to') || snValue(rec, 'applies_to') || 'cmdb_ci',
    discoverySource: snDisplay(rec, 'discovery_source') || 'Unspecified',
    priority: Number(snValue(rec, 'priority') || 100),
    active: activeStr !== 'false' && activeStr !== '0',
    attributes: snDisplay(rec, 'attributes') || snValue(rec, 'attributes') || 'All attributes',
  };
}

export function mapServiceNowLifeCycleMapping(
  rec: ServiceNowRawRecord,
): ServiceNowLifeCycleMappingInfo | null {
  const sysId = snValue(rec, 'sys_id');
  if (!sysId) return null;
  const activeStr = snValue(rec, 'active').toLowerCase();
  return {
    sysId,
    table: snDisplay(rec, 'table') || snValue(rec, 'table') || 'cmdb_ci',
    legacyField: snDisplay(rec, 'legacy_field') || snDisplay(rec, 'field') || 'operational_status',
    legacyValue: snDisplay(rec, 'legacy_value') || snValue(rec, 'legacy_value') || '',
    lifeCycleStage: snDisplay(rec, 'life_cycle_stage') || '',
    lifeCycleStageStatus: snDisplay(rec, 'life_cycle_stage_status') || '',
    active: activeStr !== 'false' && activeStr !== '0',
  };
}

export function mapServiceNowIreIdentifiers(
  identifierRows: ServiceNowRawRecord[],
  entryRows: ServiceNowRawRecord[],
): ServiceNowIreIdentifierInfo[] {
  const entriesByIdent = new Map<string, ServiceNowIreIdentifierInfo['entries']>();
  for (const er of entryRows) {
    const identId = snValue(er, 'identifier');
    if (!identId) continue;
    const arr = entriesByIdent.get(identId) || [];
    const activeStr = snValue(er, 'active').toLowerCase();
    arr.push({
      sysId: snValue(er, 'sys_id'),
      attributes: snDisplay(er, 'attributes') || snValue(er, 'attributes') || '',
      priority: Number(snValue(er, 'priority') || 100),
      active: activeStr !== 'false' && activeStr !== '0',
    });
    entriesByIdent.set(identId, arr);
  }

  const out: ServiceNowIreIdentifierInfo[] = [];
  for (const ir of identifierRows) {
    const sysId = snValue(ir, 'sys_id');
    const name = snDisplay(ir, 'name') || snDisplay(ir, 'applies_to');
    if (!sysId && !name) continue;
    const activeStr = snValue(ir, 'active').toLowerCase();
    const indepStr = snValue(ir, 'independent').toLowerCase();
    const entries = (entriesByIdent.get(sysId) || []).sort((a, b) => a.priority - b.priority);
    out.push({
      sysId: sysId || name,
      name: name || sysId,
      appliesTo: snDisplay(ir, 'applies_to') || snValue(ir, 'applies_to') || 'cmdb_ci',
      active: activeStr !== 'false' && activeStr !== '0',
      independent: indepStr !== 'false' && indepStr !== '0',
      entries,
    });
  }
  return out;
}

export function mapServiceNowDataPolicy(rec: ServiceNowRawRecord): DataManagerPolicy | null {
  const sysId = snValue(rec, 'sys_id');
  const name = snDisplay(rec, 'name') || snDisplay(rec, 'short_description');
  if (!name && !sysId) return null;

  const rawAction = snDisplay(rec, 'action') || snDisplay(rec, 'policy_type') || 'Review';
  const actionLower = rawAction.toLowerCase();
  const action: DataManagerAction = actionLower.includes('retire')
    ? 'Retire'
    : actionLower.includes('archiv')
      ? 'Archive'
      : actionLower.includes('purg') || actionLower.includes('delet')
        ? 'Purge'
        : 'Review';

  const activeStr = snValue(rec, 'active').toLowerCase();
  const active = activeStr !== 'false' && activeStr !== '0';

  return {
    id: sysId ? `DMP-${sysId.slice(0, 6).toUpperCase()}` : `DMP-${name.slice(0, 6).toUpperCase()}`,
    name: name || 'ServiceNow CMDB Policy',
    action,
    targetClass: snDisplay(rec, 'table') || snDisplay(rec, 'ci_type') || 'cmdb_ci',
    conditionDescription: snDisplay(rec, 'condition') || snDisplay(rec, 'filter') || 'Defined in ServiceNow Data Manager',
    executionFrequency: 'Daily',
    active,
    eligibleCount: Number(snValue(rec, 'eligible_count')) || 0,
    lastExecutionDate: snDisplay(rec, 'sys_updated_on') || '',
    ownerGroup: snDisplay(rec, 'owner_group') || snDisplay(rec, 'sys_updated_by') || 'CMDB Governance',
  };
}

export function buildTableSampleRows(
  tableName: string,
  records: ServiceNowRawRecord[],
  options?: PdiMapperSecurityOptions,
): Record<string, string>[] {
  const maskUserVal = (rawVal: string, dispVal: string, fallback = '-'): string => {
    if (!rawVal && !dispVal) return fallback;
    if (options?.pseudonymizeUser) return options.pseudonymizeUser(rawVal || dispVal) || fallback;
    if (looksLikeEmailOrPhone(dispVal)) return '[REDACTED_USER]';
    return scrubPiiText(dispVal) || fallback;
  };
  const scrubRow = (row: Record<string, string>): Record<string, string> => {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      if (isPiiFieldName(k)) continue;
      clean[k] = scrubPiiText(String(v ?? ''));
    }
    return clean;
  };
  return records.slice(0, 25).map((rec) => scrubRow((() => {
    if (tableName === 'cmdb_rel_ci') {
      return {
        parent: snDisplay(rec, 'parent') || snValue(rec, 'parent'),
        type: snDisplay(rec, 'type'),
        child: snDisplay(rec, 'child') || snValue(rec, 'child'),
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    if (tableName === 'cmdb_rel_type') {
      return {
        name: snDisplay(rec, 'name'),
        parent_descriptor: snDisplay(rec, 'parent_descriptor'),
        child_descriptor: snDisplay(rec, 'child_descriptor'),
      };
    }
    if (tableName === 'incident' || tableName === 'change_request' || tableName === 'problem') {
      return {
        number: snDisplay(rec, 'number'),
        short_description: snDisplay(rec, 'short_description'),
        cmdb_ci: snDisplay(rec, 'cmdb_ci') || '-',
        state: snDisplay(rec, 'state'),
        priority: snDisplay(rec, 'priority') || snDisplay(rec, 'risk') || '-',
      };
    }
    if (tableName === 'em_alert') {
      return {
        number: snDisplay(rec, 'number'),
        severity: snDisplay(rec, 'severity'),
        cmdb_ci: snDisplay(rec, 'cmdb_ci') || '-',
        state: snDisplay(rec, 'state'),
        description: snDisplay(rec, 'description') || snDisplay(rec, 'short_description'),
      };
    }
    if (tableName === 'alm_hardware' || tableName === 'alm_asset') {
      return {
        asset_tag: snDisplay(rec, 'asset_tag') || '-',
        display_name: snDisplay(rec, 'display_name') || snDisplay(rec, 'model'),
        ci: snDisplay(rec, 'ci') || 'Unlinked',
        install_status: snDisplay(rec, 'install_status'),
        serial_number: snDisplay(rec, 'serial_number') || '-',
      };
    }
    if (tableName === 'cmdb_sam_sw_install' || tableName === 'alm_license' || tableName === 'cmdb_ci_spkg') {
      return {
        name: snDisplay(rec, 'display_name') || snDisplay(rec, 'name') || snDisplay(rec, 'software_model'),
        version: snDisplay(rec, 'version') || '-',
        installed_on: snDisplay(rec, 'installed_on') || snDisplay(rec, 'state') || '-',
      };
    }
    if (tableName === 'discovery_status') {
      return {
        name: snDisplay(rec, 'name') || snDisplay(rec, 'number'),
        state: snDisplay(rec, 'state'),
        started: snDisplay(rec, 'started') || snDisplay(rec, 'sys_created_on'),
        source: snDisplay(rec, 'source') || '-',
      };
    }
    if (tableName === 'cmdb_dup_task' || tableName === 'reconcile_duplicate_task') {
      return {
        number: snDisplay(rec, 'number'),
        short_description: snDisplay(rec, 'short_description'),
        state: snDisplay(rec, 'state'),
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    if (tableName === 'duplicate_audit_result') {
      return {
        task: snDisplay(rec, 'follow_on_task') || snDisplay(rec, 'task') || '-',
        duplicate_ci: snDisplay(rec, 'duplicate_ci') || '-',
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    if (tableName === 'cmdb_identifier' || tableName === 'cmdb_identifier_entry') {
      return {
        name_or_attrs: snDisplay(rec, 'name') || snDisplay(rec, 'attributes') || '-',
        applies_to: snDisplay(rec, 'applies_to') || snDisplay(rec, 'identifier') || '-',
        priority: snDisplay(rec, 'priority') || '-',
        active: snDisplay(rec, 'active') || '-',
      };
    }
    if (tableName === 'life_cycle_mapping') {
      return {
        table: snDisplay(rec, 'table') || '-',
        legacy: `${snDisplay(rec, 'legacy_field') || 'status'}=${snDisplay(rec, 'legacy_value')}`,
        stage: snDisplay(rec, 'life_cycle_stage') || '-',
        status: snDisplay(rec, 'life_cycle_stage_status') || '-',
      };
    }
    if (tableName === 'cmdb_data_management_policy') {
      return {
        name: snDisplay(rec, 'name'),
        table: snDisplay(rec, 'table'),
        action: snDisplay(rec, 'action') || snDisplay(rec, 'policy_type'),
        active: snDisplay(rec, 'active'),
      };
    }
    if (tableName === 'cmdb_health_scorecard') {
      return {
        metric: snDisplay(rec, 'metric') || snDisplay(rec, 'name'),
        score: snDisplay(rec, 'score'),
        ci_class: snDisplay(rec, 'ci_class') || '-',
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    if (tableName === 'svc_ci_assoc') {
      return {
        service: snDisplay(rec, 'service_id') || snValue(rec, 'service_id'),
        ci: snDisplay(rec, 'ci_id') || snValue(rec, 'ci_id'),
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    if (tableName === 'fm_expense_line') {
      return {
        number: snDisplay(rec, 'number') || snDisplay(rec, 'short_description'),
        ci: snDisplay(rec, 'ci') || '-',
        cost_center: snDisplay(rec, 'cost_center') || '-',
        amount: snDisplay(rec, 'amount') || '-',
      };
    }
    if (tableName === 'sys_user') {
      const uid = snValue(rec, 'sys_id') || snValue(rec, 'user_name') || snDisplay(rec, 'name');
      return {
        correlation_token: maskUserVal(uid, uid, 'usr_redacted'),
        title: snDisplay(rec, 'title') || '-',
        department: snDisplay(rec, 'department') || '-',
        active: snDisplay(rec, 'active'),
      };
    }
    if (
      tableName === 'core_company' ||
      tableName === 'cmn_location' ||
      tableName === 'cmn_department' ||
      tableName === 'cmn_cost_center' ||
      tableName === 'sys_user_group' ||
      tableName.startsWith('cmdb_model') ||
      tableName.includes('product_model')
    ) {
      return {
        name: snDisplay(rec, 'name') || snDisplay(rec, 'display_name'),
        code_or_parent:
          snDisplay(rec, 'code') ||
          snDisplay(rec, 'parent') ||
          snDisplay(rec, 'city') ||
          maskUserVal(snValue(rec, 'manager'), snDisplay(rec, 'manager'), '') ||
          snDisplay(rec, 'manufacturer') ||
          '-',
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    if (tableName.startsWith('sn_gf_') || tableName.startsWith('sn_align_')) {
      return {
        name: snDisplay(rec, 'name') || snDisplay(rec, 'short_description') || snDisplay(rec, 'number'),
        state: snDisplay(rec, 'state') || '-',
        owner: maskUserVal(
          snValue(rec, 'owner') || snValue(rec, 'assigned_to'),
          snDisplay(rec, 'owner') || snDisplay(rec, 'assigned_to'),
        ),
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    if (tableName.startsWith('sn_sbom')) {
      return {
        name: snDisplay(rec, 'name') || snDisplay(rec, 'display_name') || snDisplay(rec, 'component_name'),
        version: snDisplay(rec, 'version') || '-',
        license_or_purl: snDisplay(rec, 'license') || snDisplay(rec, 'purl') || '-',
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    if (tableName === 'kb_knowledge') {
      return {
        number: snDisplay(rec, 'number'),
        short_description: snDisplay(rec, 'short_description'),
        cmdb_ci: snDisplay(rec, 'cmdb_ci') || '-',
        workflow_state: snDisplay(rec, 'workflow_state') || '-',
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    if (tableName.startsWith('service_subscribe_')) {
      return {
        service_offering: snDisplay(rec, 'service_offering') || snDisplay(rec, 'service') || '-',
        subscriber:
          maskUserVal(
            snValue(rec, 'sys_user') || snValue(rec, 'user'),
            snDisplay(rec, 'sys_user') || snDisplay(rec, 'user'),
            '',
          ) ||
          snDisplay(rec, 'cmn_location') ||
          snDisplay(rec, 'cmn_department') ||
          snDisplay(rec, 'core_company') ||
          snDisplay(rec, 'sys_user_group') ||
          '-',
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    if (tableName === 'cert_task') {
      return {
        number: snDisplay(rec, 'number') || '-',
        short_description: snDisplay(rec, 'short_description'),
        cmdb_ci: snDisplay(rec, 'cmdb_ci') || '-',
        state: snDisplay(rec, 'state') || '-',
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    if (tableName === 'alm_ai_system_digital_asset' || tableName === 'cmdb_ci_function_ai') {
      return {
        name: snDisplay(rec, 'name') || snDisplay(rec, 'short_description'),
        owned_by: maskUserVal(snValue(rec, 'owned_by'), snDisplay(rec, 'owned_by'), 'Unassigned'),
        support_group: snDisplay(rec, 'support_group') || '-',
        status: snDisplay(rec, 'operational_status') || '-',
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    if (tableName === 'sc_cat_item') {
      return {
        name: snDisplay(rec, 'name'),
        category: snDisplay(rec, 'category') || '-',
        active: snDisplay(rec, 'active'),
        updated: snDisplay(rec, 'sys_updated_on'),
      };
    }
    return {
      name: snDisplay(rec, 'name') || snDisplay(rec, 'short_description') || snValue(rec, 'sys_id'),
      class: snDisplay(rec, 'sys_class_name') || tableName,
      owner: maskUserVal(snValue(rec, 'owned_by'), snDisplay(rec, 'owned_by'), 'Unassigned'),
      ip_address: snDisplay(rec, 'ip_address') || '-',
      status: snDisplay(rec, 'operational_status') || '-',
      updated: snDisplay(rec, 'sys_updated_on'),
    };
  })()));
}

/**
 * Deterministically derives verifiable CMDB, CSDM, ITSM, ITOM, Discovery, HAM and SAM
 * actionables exclusively from actual records. Never fabricates issues or metrics.
 */
export function deriveHealthIssuesFromAllSources(
  cis: ConfigurationItem[],
  relationships: CiRelationship[],
  operationalData?: PdiOperationalData,
): HealthIssueItem[] {
  const connectedIds = new Set<string>();
  for (const r of relationships) {
    connectedIds.add(r.sourceId);
    connectedIds.add(r.targetId);
  }

  const issues: HealthIssueItem[] = [];

  for (const ci of cis) {
    const isSn = ci.id.startsWith('sn-') || ci.dataSource === 'servicenow_pdi';
    if (!isSn) continue;
    const srcTable = String(ci.attributes?.sourceTable || ci.ciClass || 'cmdb_ci');

    // 1. Staleness (>90 days since sys_updated_on)
    if ((ci.lastDiscoveredDaysAgo ?? 0) > 90) {
      issues.push({
        id: `hlth-sn-stale-${ci.id}`,
        ciId: ci.id,
        ciName: ci.name,
        ciClass: ci.ciClass || 'cmdb_ci',
        domain: ci.domain,
        issueType: 'staleness',
        module: 'csdm_cmdb',
        sourceTable: srcTable,
        daysStale: ci.lastDiscoveredDaysAgo,
        description: `Record in ${srcTable} has not been updated in ${ci.lastDiscoveredDaysAgo} days (threshold: 90 days).`,
        severity: (ci.lastDiscoveredDaysAgo ?? 0) > 180 ? 'high' : 'medium',
        recommendedAction: 'Rescan Discovery',
        status: 'detected',
      });
    }

    // 2. Orphan CI (0 relationships in cmdb_rel_ci)
    if (!connectedIds.has(ci.id)) {
      issues.push({
        id: `hlth-sn-orphan-${ci.id}`,
        ciId: ci.id,
        ciName: ci.name,
        ciClass: ci.ciClass || 'cmdb_ci',
        domain: ci.domain,
        issueType: 'orphan',
        module: 'csdm_cmdb',
        sourceTable: srcTable,
        description: `CI from ${srcTable} has 0 edges in cmdb_rel_ci (disconnected from CSDM hierarchy).`,
        severity: ci.tier <= 3 ? 'high' : 'medium',
        recommendedAction: 'Link Parent Service',
        status: 'detected',
      });
    }

    // 3. Completeness gaps (missing owned_by, support_group, environment, criticality)
    const missing: string[] = [];
    if (!ci.owner) missing.push('owned_by');
    if (!ci.supportGroup) missing.push('support_group');
    if (ci.environment === 'unspecified') missing.push('environment');
    if (ci.criticality === 'unspecified') missing.push('criticality');

    if (missing.length > 0) {
      issues.push({
        id: `hlth-sn-comp-${ci.id}`,
        ciId: ci.id,
        ciName: ci.name,
        ciClass: ci.ciClass || 'cmdb_ci',
        domain: ci.domain,
        issueType: 'completeness',
        module: 'csdm_cmdb',
        sourceTable: srcTable,
        missingAttributes: missing,
        description: `Missing ${missing.length} mandatory governance field(s) in ${srcTable}: ${missing.join(', ')}.`,
        severity: missing.includes('owned_by') || missing.includes('support_group') ? 'high' : 'low',
        recommendedAction: 'Assign Owner & Support Group',
        status: 'detected',
      });
    }
  }

  if (operationalData) {
    // 4. ITSM Exposure: Open P1/P2 / Major Incidents without CI or referencing a CI
    for (const inc of operationalData.incidents) {
      const stateLow = inc.state.toLowerCase();
      if (stateLow.includes('closed') || stateLow.includes('resolved') || stateLow.includes('cancel')) continue;
      if (inc.isMajorIncident || !inc.cmdbCiId) {
        issues.push({
          id: `hlth-inc-${inc.sysId || inc.number}`,
          ciId: inc.cmdbCiId || '',
          ciName: inc.cmdbCiName || inc.businessServiceName || 'Unlinked Incident CI',
          ciClass: 'incident',
          domain: 'operate',
          issueType: 'itsm_exposure',
          module: 'itsm',
          sourceTable: 'incident',
          recordNumber: inc.number,
          description: !inc.cmdbCiId
            ? `Active incident ${inc.number} ("${inc.shortDescription}") has no Configuration Item (cmdb_ci) linked.`
            : `Active Major/High-Priority Incident ${inc.number} (${inc.priority}) impacting ${inc.cmdbCiName}: "${inc.shortDescription}".`,
          severity: inc.isMajorIncident ? 'critical' : 'medium',
          recommendedAction: inc.cmdbCiId ? 'Inspect Blast Radius' : 'Link Affected CI',
          status: 'detected',
        });
      }
    }

    // 5. ITOM Open Alerts referencing CIs
    for (const alert of operationalData.alerts) {
      const stateLow = alert.state.toLowerCase();
      if (stateLow.includes('closed')) continue;
      issues.push({
        id: `hlth-alert-${alert.sysId || alert.number}`,
        ciId: alert.cmdbCiId || '',
        ciName: alert.cmdbCiName || 'Unbound Alert',
        ciClass: 'em_alert',
        domain: 'operate',
        issueType: 'itom_alert',
        module: 'itom_event',
        sourceTable: 'em_alert',
        recordNumber: alert.number,
        description: `Open ITOM alert ${alert.number} (Severity: ${alert.severity}): ${alert.description}`,
        severity: alert.severity.toLowerCase().includes('crit') || alert.severity === '1' ? 'critical' : 'high',
        recommendedAction: 'Correlate Event Alert',
        status: 'detected',
      });
    }

    // 6. HAM Gaps: Hardware assets missing linked CI or serial number
    for (const asset of operationalData.assets) {
      if (!asset.ciId || !asset.serialNumber) {
        issues.push({
          id: `hlth-ham-${asset.sysId}`,
          ciId: asset.ciId || '',
          ciName: asset.displayName,
          ciClass: 'alm_hardware',
          domain: 'foundation',
          issueType: 'asset_gap',
          module: 'ham',
          sourceTable: 'alm_hardware',
          recordNumber: asset.assetTag,
          description: !asset.ciId
            ? `Hardware Asset ${asset.assetTag} (${asset.displayName}) has no linked Configuration Item (ci field empty).`
            : `Hardware Asset ${asset.assetTag} (${asset.displayName}) is missing serial_number for IRE matching.`,
          severity: !asset.ciId ? 'medium' : 'low',
          recommendedAction: 'Reconcile Asset-to-CI',
          status: 'detected',
        });
      }
    }

    // 7. SAM Gaps: Software entitlement over-allocation
    for (const lic of operationalData.licenses) {
      if (lic.purchasedRights > 0 && lic.allocatedRights > lic.purchasedRights) {
        issues.push({
          id: `hlth-sam-${lic.sysId}`,
          ciId: '',
          ciName: lic.displayName,
          ciClass: 'alm_license',
          domain: 'design',
          issueType: 'sam_gap',
          module: 'sam',
          sourceTable: 'alm_license',
          description: `Software entitlement "${lic.displayName}" allocated ${lic.allocatedRights} rights vs ${lic.purchasedRights} purchased.`,
          severity: 'high',
          recommendedAction: 'Reconcile SAM Entitlement',
          status: 'detected',
        });
      }
    }

    // 8. Discovery Failures
    for (const disc of operationalData.discoveryStatuses) {
      const s = disc.state.toLowerCase();
      if (s.includes('error') || s.includes('fail') || s.includes('cancel')) {
        issues.push({
          id: `hlth-disc-${disc.sysId}`,
          ciId: '',
          ciName: disc.name,
          ciClass: 'discovery_status',
          domain: 'operate',
          issueType: 'discovery_gap',
          module: 'discovery',
          sourceTable: 'discovery_status',
          description: `Discovery run "${disc.name}" ended with state "${disc.state}" (${disc.started}).`,
          severity: 'high',
          recommendedAction: 'Check MID Server & Discovery',
          status: 'detected',
        });
      }
    }
  }

  const uniqueIssues = new Map<string, HealthIssueItem>();
  for (const item of issues) {
    if (!uniqueIssues.has(item.id)) {
      uniqueIssues.set(item.id, item);
    }
  }
  return Array.from(uniqueIssues.values());
}

/**
 * Backward-compatible wrapper when called with CIs & relationships only.
 */
export function deriveHealthIssuesFromCis(
  cis: ConfigurationItem[],
  relationships: CiRelationship[],
): HealthIssueItem[] {
  return deriveHealthIssuesFromAllSources(cis, relationships);
}
