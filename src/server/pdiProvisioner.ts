import { ServiceNowRawRecord, snDisplay, snValue } from '../services/pdiMapper.ts';
import {
  createServiceNowWriter,
  defaultSnHttp,
  isPlaceholderId,
  ServiceNowWritesDisabledError,
  type ServiceNowWriter,
  type SnHttp,
  type WriteLogEntry,
} from './serviceNowWriter.ts';
import { getWriteSettingsStore, DEFAULT_TENANT_ID } from './serviceNowWriteSettings.ts';

/**
 * CMDB CI classes this provisioner writes. These go through IRE (identifyreconcile), never the
 * Table API. Everything else it writes (users, groups, companies, locations, models, SLAs,
 * catalog items, ITSM tasks, knowledge, svc_ci_assoc, CSDM 5 non-CI tables) is outside cmdb_ci,
 * which IRE does not accept and uses the Table API under the admin's non-CMDB switch.
 */
export const IRE_CI_CLASSES = new Set<string>([
  'cmdb_ci_business_capability',
  'cmdb_ci_business_process',
  'cmdb_ci_information_object',
  'cmdb_ci_business_app',
  'cmdb_ci_service_business',
  'service_offering',
  'cmdb_ci_service_technical',
  'cmdb_ci_service_discovered',
  'cmdb_ci_function_ai',
  'cmdb_ci_lb',
  'cmdb_ci_web_server',
  'cmdb_ci_app_server',
  'cmdb_ci_db_postgresql_instance',
  'cmdb_ci_db_ora_instance',
  'cmdb_ci_linux_server',
]);

export interface CrossIndustryServiceBlueprint {
  key: string;
  industryDomain: string;
  businessServiceName: string;
  offeringName: string;
  businessCapabilityName: string;
  businessProcessName: string;
  informationObjectName: string;
  businessAppName: string;
  technicalServiceName: string;
  appServiceName: string;
  webServerName: string;
  appServerName: string;
  dbInstanceName: string;
  dbTable: 'cmdb_ci_db_postgresql_instance' | 'cmdb_ci_db_ora_instance';
  linuxHostName: string;
  loadBalancerName: string;
  companyName: string;
  departmentName: string;
  location: {
    name: string;
    city: string;
    state: string;
    country: string;
  };
  secondaryLocation: {
    name: string;
    city: string;
    state: string;
    country: string;
  };
  ownerUser: {
    userName: string;
    firstName: string;
    lastName: string;
    title: string;
    email: string;
  };
  subscriberUsers: Array<{
    userName: string;
    firstName: string;
    lastName: string;
    title: string;
    email: string;
  }>;
  supportGroupName: string;
  modelName: string;
  slaName: string;
  catalogItemName: string;
  incidentShortDesc: string;
  isMajorIncident: boolean;
  problemShortDesc: string;
  changeShortDesc: string;
  alertDescription: string;
  outageMessage: string;
  kbShortDesc: string;
  kbText: string;
  subscriberUserCountEstimate: number;
  ipPrefix: string;
}

export const CROSS_INDUSTRY_E2E_BLUEPRINTS: CrossIndustryServiceBlueprint[] = [
  {
    key: 'enterprise_retail',
    industryDomain: 'Enterprise Retail',
    businessServiceName: 'Omnichannel Retail Checkout & POS',
    offeringName: 'Omnichannel Retail Checkout — Platinum 24x7',
    businessCapabilityName: 'Omnichannel Order Capture & Settlement',
    businessProcessName: 'POS & Web Checkout Authorization Flow',
    informationObjectName: 'Retail Order Basket & Loyalty Ledger',
    businessAppName: 'Northwind Unified Commerce Engine',
    technicalServiceName: 'Retail Payment & Store Gateway Hosting',
    appServiceName: 'Omnichannel Checkout Prod Service',
    webServerName: 'pos-edge-nginx-chi-01.retail.internal',
    appServerName: 'checkout-api-svc-chi-01.retail.internal',
    dbInstanceName: 'pg-retail-orders-prod-01',
    dbTable: 'cmdb_ci_db_postgresql_instance',
    linuxHostName: 'lnx-retail-k8s-chi-01.retail.internal',
    loadBalancerName: 'lb-retail-ingress-chi-01.retail.internal',
    companyName: 'Northwind Omnichannel Retail Group',
    departmentName: 'Digital Commerce & Store POS IT',
    location: {
      name: 'Chicago Retail Distribution Hub',
      city: 'Chicago',
      state: 'IL',
      country: 'USA',
    },
    secondaryLocation: {
      name: 'Dallas Retail Fulfillment Center',
      city: 'Dallas',
      state: 'TX',
      country: 'USA',
    },
    ownerUser: {
      userName: 'sofia.alvarez.retail',
      firstName: 'Sofia',
      lastName: 'Alvarez',
      title: 'VP Digital Commerce Platform',
      email: 'sofia.alvarez@northwind-retail.example',
    },
    subscriberUsers: [
      {
        userName: 'pos.ops.na',
        firstName: 'Liam',
        lastName: 'Carter',
        title: 'Regional Store POS Director',
        email: 'liam.carter@northwind-retail.example',
      },
      {
        userName: 'ecom.merch.lead',
        firstName: 'Maya',
        lastName: 'Chen',
        title: 'E-Commerce Checkout Lead',
        email: 'maya.chen@northwind-retail.example',
      },
    ],
    supportGroupName: 'Retail Checkout SRE & POS Ops',
    modelName: 'HPE ProLiant DL380 Gen11 Retail Node',
    slaName: 'Retail Checkout 99.99% Peak SLA',
    catalogItemName: 'Provision Store POS Terminal Certificate',
    incidentShortDesc: 'POS card tokenization latency spike affecting Chicago Checkout API',
    isMajorIncident: true,
    problemShortDesc: 'Connection pool exhaustion on pg-retail-orders-prod-01 during flash sales',
    changeShortDesc: 'Scale Checkout API connection pool and TLS 1.3 ingress cipher tuning',
    alertDescription: 'CRITICAL: HTTP 504 gateway timeout threshold exceeded on checkout-api-svc-chi-01',
    outageMessage: 'Degraded checkout authorization latency across North America flagship stores',
    kbShortDesc: 'Runbook: Retail POS Checkout API Failover & PG Pool Recovery',
    kbText:
      '<h3>Retail Checkout Failover Runbook</h3><p>1. Inspect pg-retail-orders-prod-01 active locks.<br/>2. Drain pos-edge-nginx-chi-01 canary pool via lb-retail-ingress-chi-01.<br/>3. Verify POS settlement queue recovery.</p>',
    subscriberUserCountEstimate: 4800,
    ipPrefix: '10.120.10',
  },
  {
    key: 'healthcare',
    industryDomain: 'Healthcare',
    businessServiceName: 'Clinical EHR & Patient Care Portal',
    offeringName: 'Clinical EHR Core — 24x7 Hospital Tier-0',
    businessCapabilityName: 'Clinical Patient Record & Order Management',
    businessProcessName: 'HL7 FHIR Admission & Diagnostics Workflow',
    informationObjectName: 'HIPAA PHI Patient Chart & Lab Orders',
    businessAppName: 'Apex CareConnect EHR Suite',
    technicalServiceName: 'Clinical Integration & FHIR Data Platform',
    appServiceName: 'Clinical EHR FHIR Prod Service',
    webServerName: 'ehr-portal-web-bos-01.health.internal',
    appServerName: 'ehr-fhir-gateway-bos-01.health.internal',
    dbInstanceName: 'ora-ehr-clinical-prod-01',
    dbTable: 'cmdb_ci_db_ora_instance',
    linuxHostName: 'lnx-ehr-app-bos-01.health.internal',
    loadBalancerName: 'lb-ehr-vip-bos-01.health.internal',
    companyName: 'Apex Healthcare Systems',
    departmentName: 'Clinical Informatics & Hospital Systems',
    location: {
      name: 'Boston Medical Campus',
      city: 'Boston',
      state: 'MA',
      country: 'USA',
    },
    secondaryLocation: {
      name: 'Seattle Clinical Research Annex',
      city: 'Seattle',
      state: 'WA',
      country: 'USA',
    },
    ownerUser: {
      userName: 'hannah.morales.ehr',
      firstName: 'Hannah',
      lastName: 'Morales',
      title: 'Chief Clinical Systems Officer',
      email: 'h.morales@apexhealth.example',
    },
    subscriberUsers: [
      {
        userName: 'er.nursing.lead',
        firstName: 'Claire',
        lastName: 'Bennett',
        title: 'Emergency Care Nursing Supervisor',
        email: 'c.bennett@apexhealth.example',
      },
      {
        userName: 'radiology.pacs.ops',
        firstName: 'Devon',
        lastName: 'Patel',
        title: 'Clinical Integration Specialist',
        email: 'd.patel@apexhealth.example',
      },
    ],
    supportGroupName: 'Clinical EHR Tier-1 Operations',
    modelName: 'Dell PowerEdge R760 Clinical Compute',
    slaName: 'Hospital Tier-0 EHR 99.995% SLA',
    catalogItemName: 'Onboard Clinical HL7 FHIR Department Feed',
    incidentShortDesc: 'Intermittent HL7 lab result sync delay on Clinical EHR FHIR Gateway',
    isMajorIncident: false,
    problemShortDesc: 'Recurring Oracle archive log contention on ora-ehr-clinical-prod-01',
    changeShortDesc: 'Non-disruptive HL7 FHIR connection broker patch on ehr-fhir-gateway-bos-01',
    alertDescription: 'HIGH: FHIR interface queue depth > 500 messages on ehr-fhir-gateway-bos-01',
    outageMessage: 'Minor degradation in outpatient lab order propagation (<4 min delay)',
    kbShortDesc: 'Runbook: Clinical EHR HL7 Queue Drain & Oracle Tablespace Check',
    kbText:
      '<h3>EHR Clinical Recovery Guide</h3><p>1. Validate ora-ehr-clinical-prod-01 archive log destination.<br/>2. Restart HL7 listener pool on ehr-fhir-gateway-bos-01.<br/>3. Confirm outpatient ward portal sync.</p>',
    subscriberUserCountEstimate: 3250,
    ipPrefix: '10.130.20',
  },
  {
    key: 'manufacturing',
    industryDomain: 'Manufacturing',
    businessServiceName: 'Smart Factory Manufacturing & MES',
    offeringName: 'Smart Factory MES Telemetry — Plant 24x7',
    businessCapabilityName: 'Automated Shop-Floor Execution & Quality Control',
    businessProcessName: 'Assembly Line Telemetry & ERP Work-Order Sync',
    informationObjectName: 'Shop-Floor PLC Telemetry & Batch Genealogy',
    businessAppName: 'Atlas MES Production Core',
    technicalServiceName: 'Industrial OT/IT Telemetry & MES Hosting',
    appServiceName: 'Smart Factory MES Prod Service',
    webServerName: 'mes-hmi-proxy-str-01.mfg.internal',
    appServerName: 'mes-telemetry-core-str-01.mfg.internal',
    dbInstanceName: 'pg-mes-plant-prod-01',
    dbTable: 'cmdb_ci_db_postgresql_instance',
    linuxHostName: 'lnx-mes-edge-str-01.mfg.internal',
    loadBalancerName: 'lb-mes-plant-str-01.mfg.internal',
    companyName: 'Atlas Manufacturing & Global Logistics',
    departmentName: 'Smart Factory Automation & MES IT',
    location: {
      name: 'Stuttgart Smart Plant #4',
      city: 'Stuttgart',
      state: 'BW',
      country: 'Germany',
    },
    secondaryLocation: {
      name: 'Munich Industrial IoT Hub',
      city: 'Munich',
      state: 'BY',
      country: 'Germany',
    },
    ownerUser: {
      userName: 'lukas.weber.mes',
      firstName: 'Lukas',
      lastName: 'Weber',
      title: 'Director Plant Automation & MES',
      email: 'lukas.weber@atlas-logistics.example',
    },
    subscriberUsers: [
      {
        userName: 'plant4.shift.mgr',
        firstName: 'Elena',
        lastName: 'Keller',
        title: 'Plant #4 Production Shift Manager',
        email: 'elena.keller@atlas-logistics.example',
      },
    ],
    supportGroupName: 'Manufacturing OT/MES Infrastructure Ops',
    modelName: 'Siemens Industrial Edge Compute Cluster',
    slaName: 'Assembly Line MES 99.95% Zero-Halt SLA',
    catalogItemName: 'Register Assembly Cell OPC-UA Collector in MES',
    incidentShortDesc: 'OPC-UA collector packet drops on Stuttgart Smart Plant MES Telemetry Core',
    isMajorIncident: false,
    problemShortDesc: 'Time-series partitioning bloat on pg-mes-plant-prod-01 telemetry table',
    changeShortDesc: 'Enable automated pg_partman retention and edge buffer expansion on MES core',
    alertDescription: 'WARNING: Plant #4 OPC-UA ingestion lag > 15s on mes-telemetry-core-str-01',
    outageMessage: 'Telemetry buffering active on Stuttgart Assembly Line B; no work-order loss',
    kbShortDesc: 'Runbook: Smart Factory MES OPC-UA Buffer & PostgreSQL Partition Maintenance',
    kbText:
      '<h3>MES Plant Recovery Procedure</h3><p>1. Check lnx-mes-edge-str-01 disk queue.<br/>2. Flush buffered PLC frames into pg-mes-plant-prod-01.<br/>3. Confirm HMI dashboard live status.</p>',
    subscriberUserCountEstimate: 1650,
    ipPrefix: '10.140.30',
  },
  {
    key: 'supply_chain_logistics',
    industryDomain: 'Supply Chain & Logistics',
    businessServiceName: 'Supply Chain & Global Logistics Control Tower',
    offeringName: 'Global Freight & Customs Tracking — Enterprise Tier',
    businessCapabilityName: 'End-to-End Freight Visibility & Customs Clearance',
    businessProcessName: 'Container Vessel Telemetry & EDI Waybill Dispatch',
    informationObjectName: 'Global Customs Waybill & Fleet Telemetry Manifest',
    businessAppName: 'Atlas Global Freight Control Tower',
    technicalServiceName: 'EDI Gateway & Real-Time Geo-Tracking Platform',
    appServiceName: 'Global Logistics Control Tower Prod',
    webServerName: 'freight-edi-portal-sin-01.scm.internal',
    appServerName: 'logistics-routing-engine-sin-01.scm.internal',
    dbInstanceName: 'pg-logistics-manifest-prod-01',
    dbTable: 'cmdb_ci_db_postgresql_instance',
    linuxHostName: 'lnx-scm-worker-sin-01.scm.internal',
    loadBalancerName: 'lb-scm-global-sin-01.scm.internal',
    companyName: 'Atlas Manufacturing & Global Logistics',
    departmentName: 'Global Supply Chain & Freight Technology',
    location: {
      name: 'Singapore Port & Freight Control Center',
      city: 'Singapore',
      state: 'SG',
      country: 'Singapore',
    },
    secondaryLocation: {
      name: 'Rotterdam Maritime Logistics Hub',
      city: 'Rotterdam',
      state: 'ZH',
      country: 'Netherlands',
    },
    ownerUser: {
      userName: 'kenji.takahashi.scm',
      firstName: 'Kenji',
      lastName: 'Takahashi',
      title: 'SVP Global Supply Chain Systems',
      email: 'k.takahashi@atlas-logistics.example',
    },
    subscriberUsers: [
      {
        userName: 'apac.customs.lead',
        firstName: 'Mei',
        lastName: 'Tan',
        title: 'APAC Customs Brokerage Lead',
        email: 'mei.tan@atlas-logistics.example',
      },
    ],
    supportGroupName: 'Global Logistics EDI & Cloud SRE',
    modelName: 'Cisco UCS X-Series Logistics Compute',
    slaName: 'Global Freight Control Tower 99.9% SLA',
    catalogItemName: 'Add Carrier EDI 214/315 Webhook Integration',
    incidentShortDesc: 'EDI 315 container status feed stall at Singapore Freight Control Tower',
    isMajorIncident: false,
    problemShortDesc: 'Deadlock on customs manifest batch upsert in pg-logistics-manifest-prod-01',
    changeShortDesc: 'Deploy optimistic locking patch to logistics-routing-engine-sin-01',
    alertDescription: 'HIGH: Port EDI consumer lag exceeding 2,000 messages on Singapore cluster',
    outageMessage: 'Delayed ETA updates for APAC maritime shipments; manual EDI fallback engaged',
    kbShortDesc: 'Runbook: Global Logistics EDI Consumer Replay & Waybill Lock Resolution',
    kbText:
      '<h3>Logistics Control Tower Runbook</h3><p>1. Inspect pg-logistics-manifest-prod-01 blocked transactions.<br/>2. Replay EDI 315 dead-letter queue on logistics-routing-engine-sin-01.<br/>3. Validate customs clearance feed.</p>',
    subscriberUserCountEstimate: 2400,
    ipPrefix: '10.150.40',
  },
  {
    key: 'banking',
    industryDomain: 'Banking',
    businessServiceName: 'Core Banking & Real-Time Payments',
    offeringName: 'Core Banking Settlement Rails — Platinum DORA Tier-0',
    businessCapabilityName: 'Real-Time Payment Clearing & Treasury Settlement',
    businessProcessName: 'ISO-20022 Instant Wire & ACH Clearing Lifecycle',
    informationObjectName: 'ISO-20022 Settlement Ledger & AML Audit Trail',
    businessAppName: 'GFS NovaPay Core Settlement',
    technicalServiceName: 'High-Availability Payment Clearing Infrastructure',
    appServiceName: 'Core Banking Real-Time Payments Prod',
    webServerName: 'pay-api-gateway-nyc-01.bank.internal',
    appServerName: 'settlement-core-nyc-01.bank.internal',
    dbInstanceName: 'ora-corebank-ledger-prod-01',
    dbTable: 'cmdb_ci_db_ora_instance',
    linuxHostName: 'lnx-corebank-node-nyc-01.bank.internal',
    loadBalancerName: 'lb-corebank-f5-nyc-01.bank.internal',
    companyName: 'Global Financial Services Corp',
    departmentName: 'Core Banking & Payments Architecture',
    location: {
      name: 'New York Financial Hub',
      city: 'New York',
      state: 'NY',
      country: 'USA',
    },
    secondaryLocation: {
      name: 'London Canary Wharf Settlement Hub',
      city: 'London',
      state: 'LN',
      country: 'United Kingdom',
    },
    ownerUser: {
      userName: 'david.sterling.bank',
      firstName: 'David',
      lastName: 'Sterling',
      title: 'CIO Core Banking & Resilience',
      email: 'd.sterling@gfs-corp.example',
    },
    subscriberUsers: [
      {
        userName: 'treasury.wire.desk',
        firstName: 'Marcus',
        lastName: 'Vance',
        title: 'Head of Treasury Wire Settlement',
        email: 'm.vance@gfs-corp.example',
      },
      {
        userName: 'dora.compliance.lead',
        firstName: 'Elena',
        lastName: 'Rostova',
        title: 'VP Operational Resilience',
        email: 'elena.rostova@gfs-corp.example',
      },
    ],
    supportGroupName: 'Core Payments Tier-0 SRE',
    modelName: 'IBM LinuxONE / Enterprise Vault Compute',
    slaName: 'DORA Tier-0 Payments 99.999% SLA',
    catalogItemName: 'Request ISO-20022 Clearing Corridor Onboarding',
    incidentShortDesc: 'ISO-20022 settlement confirmation spike on Core Banking Payments NYC node',
    isMajorIncident: true,
    problemShortDesc: 'Redundant F5 VIP health-check flap between NYC-01 and DR settlement pool',
    changeShortDesc: 'Emergency Oracle ledger index rebuild & F5 health probe timeout adjustment',
    alertDescription: 'CRITICAL: Settlement latency p99 > 1,800ms on settlement-core-nyc-01',
    outageMessage: 'Real-time wire clearing experiencing intermittent queue throttling in NYC hub',
    kbShortDesc: 'Runbook: Core Banking Settlement Rail Failover & DORA Evidence Checklist',
    kbText:
      '<h3>Core Banking Payment Failover Runbook</h3><p>1. Validate ora-corebank-ledger-prod-01 replication lag.<br/>2. Shift active VIP weight on lb-corebank-f5-nyc-01.<br/>3. Notify Treasury Desk and record DORA incident timeline.</p>',
    subscriberUserCountEstimate: 6400,
    ipPrefix: '10.160.50',
  },
];

export interface ProvisionTablePreviewItem {
  tableName: string;
  label: string;
  layer: 'Foundation' | 'Design' | 'Sell / Consume' | 'Service Delivery & Operate' | 'ITSM' | 'Knowledge';
  reachable: boolean;
  httpStatus?: number;
  existingTotalRows: number;
  plannedRecords: number;
  willCreateEstimate: number;
  statusNote: string;
}

export interface PdiProvisionPreviewResult {
  instanceUrl: string;
  checkedAt: string;
  servicesIncluded: Array<{
    key: string;
    industryDomain: string;
    businessServiceName: string;
    locationName: string;
    estimatedUsers: number;
  }>;
  tableChecks: ProvisionTablePreviewItem[];
  totalPlannedRecords: number;
  writableTablesCount: number;
  blockedOrMissingTablesCount: number;
  warnings: string[];
}

export interface PdiProvisionExecuteResult {
  success: boolean;
  instanceUrl: string;
  executedAt: string;
  createdCount: number;
  reusedCount: number;
  skippedCount: number;
  servicesProvisioned: string[];
  tableResults: Array<{
    tableName: string;
    created: number;
    reused: number;
    skipped: number;
    error?: string;
    via: 'ire' | 'table_api';
  }>;
  warnings: string[];
  /** true = nothing was written: IRE ran in /query mode and Table API writes were only counted. */
  dryRun: boolean;
  writeMode: 'ire';
  writeLog: { ireCalls: number; tableApiWrites: number; blockedTableApiWrites: number };
}

/** Read-only ServiceNow request. Writes go through ServiceNowWriter (serviceNowWriter.ts). */
function snRawRequest(
  url: string,
  authHeader: string,
  _method: 'GET' = 'GET',
  _body?: undefined,
  timeoutMs = 12000,
) {
  return defaultSnHttp(url, authHeader, 'GET', undefined, timeoutMs);
}

export type ProvisionScope = 'all' | 'target_7';

export const TARGET_7_SUPPLEMENTAL_TABLES = [
  'sn_align_core_planning_item',
  'sn_sbom_doc',
  'alm_ai_system_digital_asset',
  'cmdb_ci_function_ai',
  'service_subscribe_location',
  'reconcile_duplicate_task',
  'cert_task',
] as const;

const TARGET_7_SET = new Set<string>(TARGET_7_SUPPLEMENTAL_TABLES);

const PREVIEW_TARGET_TABLES: Array<{
  tableName: string;
  label: string;
  layer: ProvisionTablePreviewItem['layer'];
  perService: number;
}> = [
  { tableName: 'core_company', label: 'Companies / Customers', layer: 'Foundation', perService: 1 },
  { tableName: 'cmn_department', label: 'Departments', layer: 'Foundation', perService: 1 },
  { tableName: 'cmn_location', label: 'Locations & Hubs (Primary + DR)', layer: 'Foundation', perService: 2 },
  { tableName: 'sys_user', label: 'Owners & Subscribers', layer: 'Foundation', perService: 2 },
  { tableName: 'sys_user_group', label: 'Support Groups', layer: 'Foundation', perService: 1 },
  { tableName: 'cmdb_model', label: 'Product Models', layer: 'Foundation', perService: 1 },
  { tableName: 'sn_align_core_planning_item', label: 'CSDM 5 Planning Items / Epics', layer: 'Design', perService: 2 },
  { tableName: 'cmdb_ci_business_capability', label: 'Business Capabilities', layer: 'Design', perService: 1 },
  { tableName: 'cmdb_ci_business_process', label: 'Business Processes', layer: 'Design', perService: 1 },
  { tableName: 'cmdb_ci_information_object', label: 'Information Objects', layer: 'Design', perService: 1 },
  { tableName: 'cmdb_ci_business_app', label: 'Business Applications', layer: 'Design', perService: 1 },
  { tableName: 'sn_sbom_doc', label: 'Software Bill of Materials (SBOM)', layer: 'Design', perService: 2 },
  { tableName: 'alm_ai_system_digital_asset', label: 'AI System Digital Assets (CSDM 5)', layer: 'Design', perService: 2 },
  { tableName: 'cmdb_ci_service_business', label: 'Business Services', layer: 'Sell / Consume', perService: 1 },
  { tableName: 'service_offering', label: 'Service Offerings', layer: 'Sell / Consume', perService: 1 },
  { tableName: 'contract_sla', label: 'SLA Contracts', layer: 'Sell / Consume', perService: 1 },
  { tableName: 'sc_cat_item', label: 'Catalog Request Items', layer: 'Sell / Consume', perService: 1 },
  { tableName: 'service_subscribe_location', label: 'Location Subscribers (2 Hubs/Service)', layer: 'Sell / Consume', perService: 2 },
  { tableName: 'service_subscribe_sys_user', label: 'User Subscribers', layer: 'Sell / Consume', perService: 2 },
  { tableName: 'cmdb_ci_service_technical', label: 'Technical Services', layer: 'Service Delivery & Operate', perService: 1 },
  { tableName: 'cmdb_ci_service_discovered', label: 'Application Services', layer: 'Service Delivery & Operate', perService: 1 },
  { tableName: 'cmdb_ci_function_ai', label: 'AI Functions / Foundation Models', layer: 'Service Delivery & Operate', perService: 2 },
  { tableName: 'cmdb_ci_lb', label: 'Load Balancers', layer: 'Service Delivery & Operate', perService: 1 },
  { tableName: 'cmdb_ci_web_server', label: 'Web Gateways', layer: 'Service Delivery & Operate', perService: 1 },
  { tableName: 'cmdb_ci_app_server', label: 'Application Servers', layer: 'Service Delivery & Operate', perService: 1 },
  { tableName: 'cmdb_ci_db_postgresql_instance', label: 'PostgreSQL DB Instances', layer: 'Service Delivery & Operate', perService: 1 },
  { tableName: 'cmdb_ci_db_ora_instance', label: 'Oracle DB Instances', layer: 'Service Delivery & Operate', perService: 1 },
  { tableName: 'cmdb_ci_linux_server', label: 'Linux Compute Hosts', layer: 'Service Delivery & Operate', perService: 1 },
  { tableName: 'cmdb_rel_ci', label: 'CSDM CI Relationships', layer: 'Service Delivery & Operate', perService: 14 },
  { tableName: 'svc_ci_assoc', label: 'Service-CI Associations', layer: 'Service Delivery & Operate', perService: 8 },
  { tableName: 'incident', label: 'ITSM Incidents', layer: 'ITSM', perService: 1 },
  { tableName: 'problem', label: 'Problem / Known Errors', layer: 'ITSM', perService: 1 },
  { tableName: 'change_request', label: 'Change Requests', layer: 'ITSM', perService: 1 },
  { tableName: 'cmdb_ci_outage', label: 'Outage Records', layer: 'ITSM', perService: 1 },
  { tableName: 'em_alert', label: 'ITOM Alerts', layer: 'ITSM', perService: 1 },
  { tableName: 'reconcile_duplicate_task', label: 'IRE De-duplication Tasks', layer: 'ITSM', perService: 2 },
  { tableName: 'cert_task', label: 'Data Certification Tasks', layer: 'ITSM', perService: 2 },
  { tableName: 'kb_knowledge', label: 'Knowledge Runbooks', layer: 'Knowledge', perService: 1 },
];

function resolveSelectedBlueprints(selectedServiceKeys?: string[]): CrossIndustryServiceBlueprint[] {
  if (!selectedServiceKeys || selectedServiceKeys.length === 0) {
    return CROSS_INDUSTRY_E2E_BLUEPRINTS;
  }
  const normalized = new Set(
    selectedServiceKeys.map((k) =>
      k === 'retail' ? 'enterprise_retail' : k === 'supply_chain' ? 'supply_chain_logistics' : k,
    ),
  );
  const matched = CROSS_INDUSTRY_E2E_BLUEPRINTS.filter((s) => normalized.has(s.key));
  return matched.length > 0 ? matched : CROSS_INDUSTRY_E2E_BLUEPRINTS;
}

export async function runPdiProvisionPreflight(
  baseUrl: string,
  authHeader: string,
  selectedServiceKeys?: string[],
  provisionScope: ProvisionScope = 'all',
): Promise<PdiProvisionPreviewResult> {
  const selected = resolveSelectedBlueprints(selectedServiceKeys);

  const serviceCount = Math.max(1, selected.length);
  const warnings: string[] = [];

  const previewList =
    provisionScope === 'target_7'
      ? PREVIEW_TARGET_TABLES.filter((t) => TARGET_7_SET.has(t.tableName))
      : PREVIEW_TARGET_TABLES;

  const tableChecks: ProvisionTablePreviewItem[] = [];
  for (let i = 0; i < previewList.length; i += 6) {
    const chunk = previewList.slice(i, i + 6);
    const chunkRes = await Promise.all(
      chunk.map(async (item): Promise<ProvisionTablePreviewItem> => {
        const statsResp = await snRawRequest(
          `${baseUrl}/api/now/stats/${item.tableName}?sysparm_count=true`,
          authHeader,
          'GET',
          undefined,
          9000,
        );
        let existingCount = 0;
        let reachable = false;
        let status = statsResp.status;

        if (statsResp.ok) {
          reachable = true;
          existingCount = Number(statsResp.data?.result?.stats?.count ?? 0);
        } else {
          const fallbackResp = await snRawRequest(
            `${baseUrl}/api/now/table/${item.tableName}?sysparm_limit=1&sysparm_fields=sys_id`,
            authHeader,
            'GET',
            undefined,
            9000,
          );
          status = fallbackResp.status;
          if (fallbackResp.ok) {
            reachable = true;
            existingCount = Array.isArray(fallbackResp.data?.result) ? fallbackResp.data.result.length : 0;
          }
        }

        const planned =
          item.tableName === 'cmdb_ci_db_postgresql_instance'
            ? selected.filter((s) => s.dbTable === 'cmdb_ci_db_postgresql_instance').length
            : item.tableName === 'cmdb_ci_db_ora_instance'
              ? selected.filter((s) => s.dbTable === 'cmdb_ci_db_ora_instance').length
              : item.perService * serviceCount;

        const statusNote = reachable
          ? 'Table reachable and ready for idempotent upsert.'
          : status === 403
            ? 'ACL restricted for current ServiceNow user; will skip safely.'
            : 'Table not available / plugin not installed on PDI; will skip safely.';

        if (!reachable) {
          warnings.push(`${item.tableName} (${status || 'unreachable'}): ${statusNote}`);
        }

        return {
          tableName: item.tableName,
          label: item.label,
          layer: item.layer,
          reachable,
          httpStatus: status,
          existingTotalRows: existingCount,
          plannedRecords: planned,
          willCreateEstimate: reachable ? planned : 0,
          statusNote,
        };
      }),
    );
    tableChecks.push(...chunkRes);
  }

  const totalPlannedRecords = tableChecks.reduce((acc, t) => acc + t.willCreateEstimate, 0);
  const writableTablesCount = tableChecks.filter((t) => t.reachable).length;
  const blockedOrMissingTablesCount = tableChecks.length - writableTablesCount;

  return {
    instanceUrl: baseUrl,
    checkedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    servicesIncluded: selected.map((s) => ({
      key: s.key,
      industryDomain: s.industryDomain,
      businessServiceName: s.businessServiceName,
      locationName: `${s.location.name} (${s.location.city}, ${s.location.country})`,
      estimatedUsers: s.subscriberUserCountEstimate,
    })),
    tableChecks,
    totalPlannedRecords,
    writableTablesCount,
    blockedOrMissingTablesCount,
    warnings,
  };
}

export async function executePdiProvisioning(
  baseUrl: string,
  authHeader: string,
  selectedServiceKeys?: string[],
  provisionScope: ProvisionScope = 'all',
  options: { writer?: ServiceNowWriter; dryRun?: boolean; http?: SnHttp } = {},
): Promise<PdiProvisionExecuteResult> {
  const selected = resolveSelectedBlueprints(selectedServiceKeys);
  const http = options.http || defaultSnHttp;
  // Shadows the module-level helper so reads use the injected transport too (tests).
  const snRawRequest = (url: string, auth: string, _method: 'GET' = 'GET', _body?: undefined, timeoutMs = 12000) =>
    http(url, auth, 'GET', undefined, timeoutMs);
  const writer =
    options.writer ||
    createServiceNowWriter({
      baseUrl,
      authHeader,
      dryRun: options.dryRun === true,
      http,
      getSettings: () => getWriteSettingsStore().get(DEFAULT_TENANT_ID),
    });
  const dryRun = writer.dryRun;
  // Values each CI was identified with, so relationships can be sent to IRE by re-identifying both ends.
  const ciIdentity = new Map<string, { className: string; values: Record<string, unknown> }>();
  const stripPlaceholders = (payload: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(payload).filter(([, v]) => v !== undefined && !isPlaceholderId(v)));

  const isTarget7Only = provisionScope === 'target_7';
  const warnings: string[] = [];
  const tableTallies = new Map<
    string,
    { created: number; reused: number; skipped: number; error?: string }
  >();

  const bump = (table: string, kind: 'created' | 'reused' | 'skipped', err?: string) => {
    const cur = tableTallies.get(table) || { created: 0, reused: 0, skipped: 0 };
    cur[kind] += 1;
    if (err && !cur.error) cur.error = err;
    tableTallies.set(table, cur);
  };

  // Cache valid dictionary column names per table (walking super_class hierarchy) so custom/plugin tables never 400 on optional fields
  const tableColumnsCache = new Map<string, Set<string> | null>();
  async function getValidTableColumns(tableName: string): Promise<Set<string> | null> {
    if (tableColumnsCache.has(tableName)) return tableColumnsCache.get(tableName) || null;
    try {
      const hierarchy: string[] = [tableName];
      let cursor = tableName;
      for (let depth = 0; depth < 4; depth++) {
        const objRes = await snRawRequest(
          `${baseUrl}/api/now/table/sys_db_object?sysparm_query=name=${encodeURIComponent(cursor)}&sysparm_fields=name,super_class.name&sysparm_limit=1`,
          authHeader,
          'GET',
          undefined,
          7000,
        );
        const row = Array.isArray(objRes.data?.result) ? objRes.data.result[0] : null;
        const parentName = row ? snDisplay(row, 'super_class.name') || snValue(row, 'super_class.name') : '';
        if (!parentName || hierarchy.includes(parentName)) break;
        hierarchy.push(parentName);
        cursor = parentName;
      }
      const q = encodeURIComponent(`nameIN${hierarchy.join(',')}`);
      const dictRes = await snRawRequest(
        `${baseUrl}/api/now/table/sys_dictionary?sysparm_query=${q}&sysparm_fields=element&sysparm_limit=500`,
        authHeader,
        'GET',
        undefined,
        8000,
      );
      if (dictRes.ok && Array.isArray(dictRes.data?.result) && dictRes.data.result.length > 0) {
        const cols = new Set<string>();
        for (const r of dictRes.data.result) {
          const el = snValue(r, 'element') || snDisplay(r, 'element');
          if (el) cols.add(el);
        }
        tableColumnsCache.set(tableName, cols);
        return cols;
      }
    } catch {
      // sys_dictionary restricted; fall back to direct POST + minimal retry
    }
    tableColumnsCache.set(tableName, null);
    return null;
  }

  function filterBySchema(cols: Set<string> | null, payload: Record<string, unknown>): Record<string, unknown> {
    if (!cols || cols.size === 0) return payload;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload)) {
      if (v === undefined) continue;
      if (cols.has(k)) out[k] = v;
    }
    return Object.keys(out).length > 0 ? out : payload;
  }

  function extractSnError(resp: { status: number; data: any; rawText: string }): string {
    const errMsg = resp.data?.error?.message || resp.data?.error?.detail;
    return errMsg ? `HTTP ${resp.status}: ${String(errMsg).slice(0, 140)}` : `POST HTTP ${resp.status}`;
  }

  async function findOrCreateRecord(
    tableName: string,
    queryField: string,
    queryValue: string,
    payload: Record<string, unknown>,
    patchIfFound = false,
    options?: {
      rawEncodedQuery?: string;
      fallbackPayload?: Record<string, unknown>;
      trackTally?: boolean;
      useSchemaFilter?: boolean;
    },
  ): Promise<string | null> {
    const shouldTrack = options?.trackTally ?? (!isTarget7Only || TARGET_7_SET.has(tableName));
    try {
      if (IRE_CI_CLASSES.has(tableName)) {
        return await upsertCiViaIre(tableName, payload, shouldTrack, options);
      }
      const encodedQuery = options?.rawEncodedQuery || encodeURIComponent(`${queryField}=${queryValue}`);
      const getRes = await snRawRequest(
        `${baseUrl}/api/now/table/${tableName}?sysparm_query=${encodedQuery}&sysparm_limit=1&sysparm_fields=sys_id`,
        authHeader,
        'GET',
      );
      if (!getRes.ok) {
        if (shouldTrack) bump(tableName, 'skipped', extractSnError(getRes));
        return null;
      }
      const existing: ServiceNowRawRecord[] = Array.isArray(getRes.data?.result)
        ? getRes.data.result
        : [];
      const cols = options?.useSchemaFilter ? await getValidTableColumns(tableName) : null;
      const filteredPayload = stripPlaceholders(filterBySchema(cols, payload));

      if (existing.length > 0) {
        const sid = snValue(existing[0], 'sys_id');
        if (sid) {
          if (patchIfFound) {
            await writer.tableUpdate(tableName, sid, filteredPayload);
          }
          if (shouldTrack) bump(tableName, 'reused');
          return sid;
        }
      }

      let postRes = await writer.tableInsert(tableName, filteredPayload);
      if (!postRes.ok && postRes.status === 400 && options?.fallbackPayload) {
        postRes = await writer.tableInsert(tableName, stripPlaceholders(filterBySchema(cols, options.fallbackPayload)));
      }
      if (!postRes.ok) {
        if (shouldTrack) bump(tableName, 'skipped', postRes.blockedReason || postRes.error || `POST HTTP ${postRes.status}`);
        return null;
      }
      if (shouldTrack) bump(tableName, 'created');
      return postRes.sysId || null;
    } catch (err: any) {
      if (err instanceof ServiceNowWritesDisabledError) throw err;
      if (shouldTrack) bump(tableName, 'skipped', err?.message || 'Request failed');
      return null;
    }
  }

  /** Insert or update one CI through IRE. Returns its sys_id (a placeholder in dry run for a new CI). */
  async function upsertCiViaIre(
    className: string,
    payload: Record<string, unknown>,
    shouldTrack: boolean,
    options?: { fallbackPayload?: Record<string, unknown> },
  ): Promise<string | null> {
    const attempt = async (values: Record<string, unknown>) => {
      const res = await writer.identifyReconcile([{ className, values }]);
      const item = res.items[0];
      const itemError = item?.errors?.[0];
      const sysId = item?.sysId && item.sysId !== 'Unknown' ? item.sysId : '';
      const ok = res.ok && !!item && !itemError && (sysId !== '' || (dryRun && item.operation === 'INSERT'));
      return { res, item, itemError, sysId, ok, values };
    };
    // discovery_source comes from sysparm_data_source (the admin setting), not from the payload.
    const { discovery_source: _ds, ...ciValues } = payload;
    let r = await attempt(stripPlaceholders(ciValues));
    if (!r.ok && options?.fallbackPayload) r = await attempt(stripPlaceholders(options.fallbackPayload));
    if (!r.ok) {
      const why = r.itemError ? `IRE ${r.itemError.error}: ${r.itemError.message}`.slice(0, 180) : r.res.error || 'IRE returned no result';
      if (shouldTrack) bump(className, 'skipped', why);
      return null;
    }
    const sysId = r.sysId || `dryrun:${className}:${String(r.values.name ?? ciIdentity.size)}`;
    ciIdentity.set(sysId, { className, values: r.values });
    if (shouldTrack) bump(className, r.item!.operation === 'INSERT' ? 'created' : 'reused');
    return sysId;
  }

  // Lookup cmdb_rel_type sys_ids
  // IRE relations name their type ("Depends on::Used by"), so keep the instance's own names.
  const relTypeMap = new Map<string, string>();
  let fallbackRelTypeId: string | null = null;
  const relTypesRes = await snRawRequest(
    `${baseUrl}/api/now/table/cmdb_rel_type?sysparm_limit=50&sysparm_fields=sys_id,name`,
    authHeader,
    'GET',
  );
  if (relTypesRes.ok && Array.isArray(relTypesRes.data?.result)) {
    for (const rt of relTypesRes.data.result) {
      const name = snDisplay(rt, 'name');
      if (name) {
        relTypeMap.set(name.toLowerCase(), name);
        if (!fallbackRelTypeId) fallbackRelTypeId = name;
      }
    }
  }
  const resolveRelType = (preferredNames: string[]): string | null => {
    for (const p of preferredNames) {
      const hit = relTypeMap.get(p.toLowerCase());
      if (hit) return hit;
    }
    return fallbackRelTypeId;
  };

  const relDependsOn = resolveRelType(['Depends on::Used by', 'Depends on::Used by']);
  const relRunsOn = resolveRelType(['Runs on::Runs']);
  const relConsumes = resolveRelType(['Consumes::Consumed by', 'Depends on::Used by']);
  const relContains = resolveRelType(['Contains::Contained by', 'Depends on::Used by']);

  async function ensureCiRel(parentId: string | null, childId: string | null, typeName: string | null) {
    if (!parentId || !childId || !typeName) return;
    const parent = ciIdentity.get(parentId);
    const child = ciIdentity.get(childId);
    if (!parent || !child) {
      bump('cmdb_rel_ci', 'skipped', 'Parent or child CI was not identified through IRE in this run');
      return;
    }
    try {
      const res = await writer.identifyReconcile(
        [
          { className: parent.className, values: parent.values },
          { className: child.className, values: child.values },
        ],
        [{ parent: 0, child: 1, type: typeName }],
      );
      const rel = res.relations[0];
      const itemErr = [...res.items, ...res.relations].flatMap((i) => i.errors)[0];
      if (!res.ok || itemErr) {
        bump('cmdb_rel_ci', 'skipped', itemErr ? `IRE ${itemErr.error}: ${itemErr.message}`.slice(0, 180) : res.error || 'IRE error');
      } else if (rel && rel.operation === 'INSERT') {
        bump('cmdb_rel_ci', 'created');
      } else {
        bump('cmdb_rel_ci', 'reused');
      }
    } catch (err: any) {
      if (err instanceof ServiceNowWritesDisabledError) throw err;
      bump('cmdb_rel_ci', 'skipped', err?.message || 'Rel error');
    }
  }

  async function ensureSvcCiAssoc(serviceId: string | null, ciId: string | null) {
    if (!serviceId || !ciId) return;
    try {
      if (isPlaceholderId(serviceId) || isPlaceholderId(ciId)) {
        // Dry run: one end does not exist yet, so the association would be new.
        const r = await writer.tableInsert('svc_ci_assoc', {});
        bump('svc_ci_assoc', r.ok ? 'created' : 'skipped', r.blockedReason || r.error);
        return;
      }
      const q = encodeURIComponent(`service_id=${serviceId}^ci_id=${ciId}`);
      const check = await snRawRequest(
        `${baseUrl}/api/now/table/svc_ci_assoc?sysparm_query=${q}&sysparm_limit=1&sysparm_fields=sys_id`,
        authHeader,
        'GET',
      );
      if (!check.ok) {
        bump('svc_ci_assoc', 'skipped', `HTTP ${check.status}`);
        return;
      }
      if (Array.isArray(check.data?.result) && check.data.result.length > 0) {
        bump('svc_ci_assoc', 'reused');
        return;
      }
      const postRes = await writer.tableInsert('svc_ci_assoc', { service_id: serviceId, ci_id: ciId });
      if (postRes.ok) bump('svc_ci_assoc', 'created');
      else bump('svc_ci_assoc', 'skipped', postRes.blockedReason || postRes.error || `HTTP ${postRes.status}`);
    } catch (err: any) {
      if (err instanceof ServiceNowWritesDisabledError) throw err;
      bump('svc_ci_assoc', 'skipped', err?.message || 'svc_ci_assoc error');
    }
  }

  // Lookup optional Knowledge Base & Service Catalog parent IDs
  let defaultKbId: string | null = null;
  const kbBaseRes = await snRawRequest(
    `${baseUrl}/api/now/table/kb_knowledge_base?sysparm_query=active=true&sysparm_limit=1&sysparm_fields=sys_id`,
    authHeader,
  );
  if (kbBaseRes.ok && Array.isArray(kbBaseRes.data?.result) && kbBaseRes.data.result[0]) {
    defaultKbId = snValue(kbBaseRes.data.result[0], 'sys_id');
  }

  let defaultCatalogId: string | null = null;
  const scCatRes = await snRawRequest(
    `${baseUrl}/api/now/table/sc_catalog?sysparm_query=active=true&sysparm_limit=1&sysparm_fields=sys_id`,
    authHeader,
  );
  if (scCatRes.ok && Array.isArray(scCatRes.data?.result) && scCatRes.data.result[0]) {
    defaultCatalogId = snValue(scCatRes.data.result[0], 'sys_id');
  }

  const provisionedServices: string[] = [];

  for (const bp of selected) {
    // 1. Foundation
    const companyId = await findOrCreateRecord('core_company', 'name', bp.companyName, {
      name: bp.companyName,
      customer: true,
      vendor: true,
    });
    const deptId = await findOrCreateRecord('cmn_department', 'name', bp.departmentName, {
      name: bp.departmentName,
      ...(companyId ? { company: companyId } : {}),
    });
    const locationId = await findOrCreateRecord('cmn_location', 'name', bp.location.name, {
      name: bp.location.name,
      city: bp.location.city,
      state: bp.location.state,
      country: bp.location.country,
    });
    const secondaryLocationId = await findOrCreateRecord(
      'cmn_location',
      'name',
      bp.secondaryLocation.name,
      {
        name: bp.secondaryLocation.name,
        city: bp.secondaryLocation.city,
        state: bp.secondaryLocation.state,
        country: bp.secondaryLocation.country,
      },
    );
    const ownerUserId = await findOrCreateRecord('sys_user', 'user_name', bp.ownerUser.userName, {
      user_name: bp.ownerUser.userName,
      first_name: bp.ownerUser.firstName,
      last_name: bp.ownerUser.lastName,
      title: bp.ownerUser.title,
      email: bp.ownerUser.email,
      active: true,
      ...(deptId ? { department: deptId } : {}),
      ...(locationId ? { location: locationId } : {}),
      ...(companyId ? { company: companyId } : {}),
    });

    const subscriberUserIds: string[] = [];
    for (const su of bp.subscriberUsers) {
      const suId = await findOrCreateRecord('sys_user', 'user_name', su.userName, {
        user_name: su.userName,
        first_name: su.firstName,
        last_name: su.lastName,
        title: su.title,
        email: su.email,
        active: true,
        ...(deptId ? { department: deptId } : {}),
        ...(locationId ? { location: locationId } : {}),
      });
      if (suId) subscriberUserIds.push(suId);
    }

    const supportGroupId = await findOrCreateRecord('sys_user_group', 'name', bp.supportGroupName, {
      name: bp.supportGroupName,
      description: `${bp.industryDomain} CSDM Support Group`,
      active: true,
      ...(ownerUserId ? { manager: ownerUserId } : {}),
    });

    const modelId = await findOrCreateRecord('cmdb_model', 'name', bp.modelName, {
      name: bp.modelName,
      short_description: `${bp.industryDomain} Certified Infrastructure Model`,
    });

    // 2. Design
    const capId = await findOrCreateRecord(
      'cmdb_ci_business_capability',
      'name',
      bp.businessCapabilityName,
      {
        name: bp.businessCapabilityName,
        short_description: `${bp.industryDomain} Tier-1 Business Capability`,
        operational_status: 1,
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
      },
      true,
    );
    const procId = await findOrCreateRecord(
      'cmdb_ci_business_process',
      'name',
      bp.businessProcessName,
      {
        name: bp.businessProcessName,
        short_description: `${bp.industryDomain} Core Business Process`,
        operational_status: 1,
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
      },
      true,
    );
    const infoObjId = await findOrCreateRecord(
      'cmdb_ci_information_object',
      'name',
      bp.informationObjectName,
      {
        name: bp.informationObjectName,
        short_description: `${bp.industryDomain} Regulated Data Object`,
        operational_status: 1,
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
      },
      true,
    );
    const bizAppId = await findOrCreateRecord(
      'cmdb_ci_business_app',
      'name',
      bp.businessAppName,
      {
        name: bp.businessAppName,
        short_description: `${bp.industryDomain} Mission-Critical Business Application`,
        operational_status: 1,
        business_criticality: '1 - most critical',
        install_type: 'Cloud / Hybrid',
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
        ...(supportGroupId ? { support_group: supportGroupId } : {}),
        ...(locationId ? { location: locationId } : {}),
        ...(companyId ? { company: companyId } : {}),
      },
      true,
    );

    // 3. Sell / Consume
    const bizServiceId = await findOrCreateRecord(
      'cmdb_ci_service_business',
      'name',
      bp.businessServiceName,
      {
        name: bp.businessServiceName,
        short_description: `${bp.industryDomain} End-to-End Business Service`,
        service_classification: 'Business Service',
        operational_status: 1,
        used_for: 'Production',
        busines_criticality: '1 - most critical',
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
        ...(supportGroupId ? { support_group: supportGroupId } : {}),
        ...(locationId ? { location: locationId } : {}),
        ...(companyId ? { company: companyId } : {}),
      },
      true,
    );

    const offeringId = await findOrCreateRecord(
      'service_offering',
      'name',
      bp.offeringName,
      {
        name: bp.offeringName,
        short_description: `24x7 SLA Offering for ${bp.businessServiceName}`,
        operational_status: 1,
        used_for: 'Production',
        ...(bizServiceId ? { parent: bizServiceId } : {}),
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
        ...(supportGroupId ? { support_group: supportGroupId } : {}),
        ...(locationId ? { location: locationId } : {}),
      },
      true,
    );

    if (!isTarget7Only) {
      await findOrCreateRecord('contract_sla', 'name', bp.slaName, {
        name: bp.slaName,
        target: 'resolution',
        active: true,
      });

      await findOrCreateRecord('sc_cat_item', 'name', bp.catalogItemName, {
        name: bp.catalogItemName,
        short_description: `Request catalog item for ${bp.businessServiceName}`,
        active: true,
        ...(defaultCatalogId ? { sc_catalogs: defaultCatalogId } : {}),
      });
    }

    // Push 2 location subscriptions per customer service (10 total across 5 services)
    for (const locId of [locationId, secondaryLocationId]) {
      if (offeringId && locId) {
        await findOrCreateRecord(
          'service_subscribe_location',
          'service_offering',
          offeringId,
          {
            service_offering: offeringId,
            cmn_location: locId,
            ...(bizServiceId ? { business_service: bizServiceId } : {}),
          },
          false,
          {
            rawEncodedQuery: encodeURIComponent(`service_offering=${offeringId}^cmn_location=${locId}`),
            fallbackPayload: { service_offering: offeringId, cmn_location: locId },
            useSchemaFilter: true,
          },
        );
      }
    }

    if (!isTarget7Only) {
      for (const suId of subscriberUserIds) {
        if (offeringId) {
          await findOrCreateRecord(
            'service_subscribe_sys_user',
            'sys_user',
            suId,
            {
              service_offering: offeringId,
              sys_user: suId,
              ...(bizServiceId ? { business_service: bizServiceId } : {}),
            },
          );
        }
      }
    }

    // 4. Service Delivery & Operate
    const techServiceId = await findOrCreateRecord(
      'cmdb_ci_service_technical',
      'name',
      bp.technicalServiceName,
      {
        name: bp.technicalServiceName,
        short_description: `Technical platform hosting ${bp.businessServiceName}`,
        operational_status: 1,
        used_for: 'Production',
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
        ...(supportGroupId ? { support_group: supportGroupId } : {}),
      },
      true,
    );

    const appServiceId = await findOrCreateRecord(
      'cmdb_ci_service_discovered',
      'name',
      bp.appServiceName,
      {
        name: bp.appServiceName,
        short_description: `Mapped Production Application Service for ${bp.businessAppName}`,
        operational_status: 1,
        environment: 'Production',
        used_for: 'Production',
        discovery_source: 'ServiceNow',
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
        ...(supportGroupId ? { support_group: supportGroupId } : {}),
        ...(locationId ? { location: locationId } : {}),
      },
      true,
    );

    const lbId = await findOrCreateRecord(
      'cmdb_ci_lb',
      'name',
      bp.loadBalancerName,
      {
        name: bp.loadBalancerName,
        ip_address: `${bp.ipPrefix}.10`,
        operational_status: 1,
        discovery_source: 'ServiceNow',
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
        ...(supportGroupId ? { support_group: supportGroupId } : {}),
        ...(locationId ? { location: locationId } : {}),
      },
      true,
    );

    const webId = await findOrCreateRecord(
      'cmdb_ci_web_server',
      'name',
      bp.webServerName,
      {
        name: bp.webServerName,
        ip_address: `${bp.ipPrefix}.21`,
        operational_status: 1,
        discovery_source: 'ServiceNow',
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
        ...(supportGroupId ? { support_group: supportGroupId } : {}),
        ...(locationId ? { location: locationId } : {}),
      },
      true,
    );

    const appSrvId = await findOrCreateRecord(
      'cmdb_ci_app_server',
      'name',
      bp.appServerName,
      {
        name: bp.appServerName,
        ip_address: `${bp.ipPrefix}.31`,
        operational_status: 1,
        discovery_source: 'ServiceNow',
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
        ...(supportGroupId ? { support_group: supportGroupId } : {}),
        ...(locationId ? { location: locationId } : {}),
      },
      true,
    );

    const dbId = await findOrCreateRecord(
      bp.dbTable,
      'name',
      bp.dbInstanceName,
      {
        name: bp.dbInstanceName,
        ip_address: `${bp.ipPrefix}.41`,
        operational_status: 1,
        discovery_source: 'ServiceNow',
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
        ...(supportGroupId ? { support_group: supportGroupId } : {}),
        ...(locationId ? { location: locationId } : {}),
      },
      true,
    );

    const linuxId = await findOrCreateRecord(
      'cmdb_ci_linux_server',
      'name',
      bp.linuxHostName,
      {
        name: bp.linuxHostName,
        ip_address: `${bp.ipPrefix}.51`,
        os: 'Red Hat Enterprise Linux 9.4',
        cpu_count: 16,
        ram: 65536,
        serial_number: `SN-${bp.key.toUpperCase()}-001`,
        operational_status: 1,
        discovery_source: 'ServiceNow',
        ...(modelId ? { model_id: modelId } : {}),
        ...(ownerUserId ? { owned_by: ownerUserId } : {}),
        ...(supportGroupId ? { support_group: supportGroupId } : {}),
        ...(locationId ? { location: locationId } : {}),
      },
      true,
    );

    // 5. E2E CSDM Relationships (cmdb_rel_ci + svc_ci_assoc)
    await ensureCiRel(bizServiceId, offeringId, relContains);
    await ensureCiRel(offeringId, appServiceId, relDependsOn);
    await ensureCiRel(bizServiceId, bizAppId, relDependsOn);
    await ensureCiRel(capId, bizAppId, relDependsOn);
    await ensureCiRel(procId, bizServiceId, relDependsOn);
    await ensureCiRel(bizAppId, appServiceId, relConsumes);
    await ensureCiRel(bizAppId, infoObjId, relDependsOn);
    await ensureCiRel(appServiceId, techServiceId, relDependsOn);
    await ensureCiRel(appServiceId, lbId, relDependsOn);
    await ensureCiRel(appServiceId, webId, relDependsOn);
    await ensureCiRel(webId, appSrvId, relDependsOn);
    await ensureCiRel(appSrvId, dbId, relDependsOn);
    await ensureCiRel(appSrvId, linuxId, relRunsOn);
    await ensureCiRel(dbId, linuxId, relRunsOn);

    for (const leafId of [lbId, webId, appSrvId, dbId, linuxId, techServiceId]) {
      await ensureSvcCiAssoc(appServiceId, leafId);
    }

    // 6. ITSM (Incident, Problem, Change Request, Outage, ITOM Alert) & Knowledge
    if (!isTarget7Only) {
      await findOrCreateRecord('incident', 'short_description', bp.incidentShortDesc, {
        short_description: bp.incidentShortDesc,
        description: `Automated telemetry correlation on ${bp.appServerName} affecting ${bp.businessServiceName}.`,
        impact: bp.isMajorIncident ? 1 : 2,
        urgency: bp.isMajorIncident ? 1 : 2,
        state: 2,
        ...(appSrvId ? { cmdb_ci: appSrvId } : {}),
        ...(bizServiceId ? { business_service: bizServiceId } : {}),
        ...(supportGroupId ? { assignment_group: supportGroupId } : {}),
        ...(locationId ? { location: locationId } : {}),
      });

      await findOrCreateRecord('problem', 'short_description', bp.problemShortDesc, {
        short_description: bp.problemShortDesc,
        description: `Root-cause investigation linked to ${bp.dbInstanceName} under ${bp.businessServiceName}.`,
        state: 2,
        ...(dbId ? { cmdb_ci: dbId } : {}),
        ...(supportGroupId ? { assignment_group: supportGroupId } : {}),
      });

      await findOrCreateRecord('change_request', 'short_description', bp.changeShortDesc, {
        short_description: bp.changeShortDesc,
        description: `Planned remediation change affecting ${bp.appServerName} and ${bp.businessServiceName}.`,
        type: 'normal',
        risk: bp.isMajorIncident ? 2 : 3,
        ...(appSrvId ? { cmdb_ci: appSrvId } : {}),
        ...(bizServiceId ? { business_service: bizServiceId } : {}),
        ...(supportGroupId ? { assignment_group: supportGroupId } : {}),
      });

      await findOrCreateRecord('cmdb_ci_outage', 'message', bp.outageMessage, {
        message: bp.outageMessage,
        type: bp.isMajorIncident ? 'outage' : 'degradation',
        begin: new Date(Date.now() - 45 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19),
        ...(bizServiceId ? { cmdb_ci: bizServiceId } : {}),
      });

      await findOrCreateRecord('em_alert', 'description', bp.alertDescription, {
        description: bp.alertDescription,
        severity: bp.isMajorIncident ? 1 : 2,
        state: 'Open',
        source: 'ServiceNow ITOM',
        ...(appSrvId ? { cmdb_ci: appSrvId } : {}),
      });

      await findOrCreateRecord('kb_knowledge', 'short_description', bp.kbShortDesc, {
        short_description: bp.kbShortDesc,
        text: bp.kbText,
        workflow_state: 'published',
        ...(defaultKbId ? { kb_knowledge_base: defaultKbId } : {}),
        ...(appSrvId ? { cmdb_ci: appSrvId } : {}),
        ...(ownerUserId ? { author: ownerUserId } : {}),
      });
    }

    // 7. Supplemental CSDM 5 Strategy, SBOM, AI Assets/Functions & IRE/Cert Governance (2 per service = 10 each)
    const planningItems = [
      {
        name: `${bp.industryDomain}: ${bp.businessAppName} Cloud Resilience & CSDM 5 Modernization`,
        short_description: `Strategic epic aligning ${bp.businessAppName} to ${bp.businessServiceName} (${bp.companyName}).`,
      },
      {
        name: `${bp.industryDomain}: ${bp.businessServiceName} AI Observability & Zero-Outage Rollout`,
        short_description: `Quarterly delivery milestone hardening ${bp.appServiceName} across ${bp.location.name} and ${bp.secondaryLocation.name}.`,
      },
    ];
    for (const pi of planningItems) {
      await findOrCreateRecord(
        'sn_align_core_planning_item',
        'name',
        pi.name,
        {
          name: pi.name,
          short_description: pi.short_description,
          description: `${pi.short_description} Linked Business App: ${bp.businessAppName}.`,
          state: 'in_progress',
          ...(ownerUserId ? { owner: ownerUserId, assigned_to: ownerUserId } : {}),
          ...(bizAppId ? { business_application: bizAppId, cmdb_ci: bizAppId } : {}),
          ...(companyId ? { company: companyId } : {}),
        },
        false,
        {
          useSchemaFilter: true,
          fallbackPayload: { name: pi.name, short_description: pi.short_description },
        },
      );
    }

    const sbomItems = [
      {
        name: `${bp.businessAppName} Core Runtime SBOM (CycloneDX 1.5)`,
        short_description: `Sample (synthetic) software bill of materials for ${bp.appServerName} and ${bp.businessAppName}.`,
        ciRef: appSrvId || bizAppId,
        version: '1.5.2',
      },
      {
        name: `${bp.dbInstanceName} & Ingress Gateway Dependency SBOM`,
        short_description: `Transitive OS & database library manifest for ${bp.dbInstanceName} and ${bp.webServerName}.`,
        ciRef: dbId || webId,
        version: '2.1.0',
      },
    ];
    for (const sb of sbomItems) {
      await findOrCreateRecord(
        'sn_sbom_doc',
        'name',
        sb.name,
        {
          name: sb.name,
          short_description: sb.short_description,
          description: sb.short_description,
          version: sb.version,
          format: 'CycloneDX',
          ...(sb.ciRef ? { cmdb_ci: sb.ciRef } : {}),
          ...(bizAppId ? { business_application: bizAppId, application: bizAppId } : {}),
          ...(ownerUserId ? { owned_by: ownerUserId, owner: ownerUserId } : {}),
        },
        false,
        {
          useSchemaFilter: true,
          fallbackPayload: { name: sb.name, short_description: sb.short_description },
        },
      );
    }

    const aiDigitalAssets = [
      {
        name: `${bp.industryDomain} Real-Time Anomaly & Risk AI System`,
        short_description: `Governed AI digital asset monitoring telemetry for ${bp.businessServiceName}.`,
      },
      {
        name: `${bp.industryDomain} Predictive Capacity & AIOps Triage System`,
        short_description: `Human-in-the-loop AIOps diagnostic assistant bound to ${bp.appServiceName}.`,
      },
    ];
    for (const aiAsset of aiDigitalAssets) {
      await findOrCreateRecord(
        'alm_ai_system_digital_asset',
        'name',
        aiAsset.name,
        {
          name: aiAsset.name,
          short_description: aiAsset.short_description,
          description: `${aiAsset.short_description} Accountable Owner: ${bp.ownerUser.firstName} ${bp.ownerUser.lastName}.`,
          operational_status: 1,
          ...(bizAppId ? { business_application: bizAppId, cmdb_ci: bizAppId } : {}),
          ...(ownerUserId ? { owned_by: ownerUserId } : {}),
          ...(supportGroupId ? { support_group: supportGroupId } : {}),
          ...(locationId ? { location: locationId } : {}),
          ...(companyId ? { company: companyId } : {}),
        },
        true,
        {
          useSchemaFilter: true,
          fallbackPayload: { name: aiAsset.name, short_description: aiAsset.short_description },
        },
      );
    }

    const aiFunctions = [
      {
        name: `${bp.appServiceName} — Anomaly Scoring Inference Model`,
        short_description: `Foundation/ML inference function serving ${bp.businessServiceName} (${bp.location.city}).`,
      },
      {
        name: `${bp.businessAppName} — Incident Runbook Copilot Function`,
        short_description: `Governed AI runbook retrieval function assisting ${bp.supportGroupName}.`,
      },
    ];
    for (const fn of aiFunctions) {
      const aiFuncId = await findOrCreateRecord(
        'cmdb_ci_function_ai',
        'name',
        fn.name,
        {
          name: fn.name,
          short_description: fn.short_description,
          operational_status: 1,
          discovery_source: 'ServiceNow',
          ...(ownerUserId ? { owned_by: ownerUserId } : {}),
          ...(supportGroupId ? { support_group: supportGroupId } : {}),
          ...(locationId ? { location: locationId } : {}),
          ...(companyId ? { company: companyId } : {}),
        },
        true,
        {
          useSchemaFilter: true,
          fallbackPayload: { name: fn.name, short_description: fn.short_description },
        },
      );
      if (aiFuncId) {
        await ensureCiRel(bizAppId, aiFuncId, relConsumes);
        await ensureCiRel(appServiceId, aiFuncId, relDependsOn);
        await ensureSvcCiAssoc(appServiceId, aiFuncId);
      }
    }

    const dupTasks = [
      {
        short_description: `[IRE] Duplicate CI Candidate: ${bp.appServerName} (FQDN / IP Collision)`,
        description: `Multisource reconciliation task comparing ServiceNow Discovery vs Cloud Agent for ${bp.appServerName} (${bp.businessServiceName}).`,
        ciRef: appSrvId,
      },
      {
        short_description: `[IRE] Duplicate CI Candidate: ${bp.linuxHostName} (Serial / Discovery Source Conflict)`,
        description: `IRE identification collision review on ${bp.linuxHostName} supporting ${bp.appServiceName}.`,
        ciRef: linuxId,
      },
    ];
    for (const dt of dupTasks) {
      await findOrCreateRecord(
        'reconcile_duplicate_task',
        'short_description',
        dt.short_description,
        {
          short_description: dt.short_description,
          description: dt.description,
          state: 1,
          priority: 3,
          ...(dt.ciRef ? { cmdb_ci: dt.ciRef } : {}),
          ...(ownerUserId ? { assigned_to: ownerUserId } : {}),
          ...(supportGroupId ? { assignment_group: supportGroupId } : {}),
        },
        false,
        {
          useSchemaFilter: true,
          fallbackPayload: {
            short_description: dt.short_description,
            description: dt.description,
            ...(dt.ciRef ? { cmdb_ci: dt.ciRef } : {}),
          },
        },
      );
    }

    const certTasks = [
      {
        short_description: `[Cert] CSDM Ownership & Criticality Attestation: ${bp.businessServiceName}`,
        description: `Quarterly attestation verifying owned_by, support_group and location mapping for ${bp.businessServiceName}.`,
        ciRef: bizServiceId,
      },
      {
        short_description: `[Cert] Database Compliance & Retention Audit: ${bp.dbInstanceName}`,
        description: `Data certification check confirming discovery freshness and DR alignment for ${bp.dbInstanceName}.`,
        ciRef: dbId,
      },
    ];
    for (const ct of certTasks) {
      await findOrCreateRecord(
        'cert_task',
        'short_description',
        ct.short_description,
        {
          short_description: ct.short_description,
          description: ct.description,
          state: 1,
          priority: 3,
          ...(ct.ciRef ? { cmdb_ci: ct.ciRef } : {}),
          ...(ownerUserId ? { assigned_to: ownerUserId } : {}),
          ...(supportGroupId ? { assignment_group: supportGroupId } : {}),
        },
        false,
        {
          useSchemaFilter: true,
          fallbackPayload: {
            short_description: ct.short_description,
            description: ct.description,
            ...(ct.ciRef ? { cmdb_ci: ct.ciRef } : {}),
          },
        },
      );
    }

    provisionedServices.push(bp.businessServiceName);
  }

  let createdCount = 0;
  let reusedCount = 0;
  let skippedCount = 0;
  const tableResults: PdiProvisionExecuteResult['tableResults'] = [];

  for (const [tableName, counts] of tableTallies.entries()) {
    createdCount += counts.created;
    reusedCount += counts.reused;
    skippedCount += counts.skipped;
    tableResults.push({
      tableName,
      created: counts.created,
      reused: counts.reused,
      skipped: counts.skipped,
      error: counts.error,
      via: IRE_CI_CLASSES.has(tableName) || tableName === 'cmdb_rel_ci' ? 'ire' : 'table_api',
    });
    if (counts.error && counts.skipped > 0) {
      warnings.push(`${tableName}: ${counts.skipped} skipped (${counts.error})`);
    }
  }

  return {
    success: createdCount + reusedCount > 0,
    instanceUrl: baseUrl,
    executedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    createdCount,
    reusedCount,
    skippedCount,
    servicesProvisioned: provisionedServices,
    tableResults,
    warnings,
    dryRun,
    writeMode: 'ire',
    writeLog: summarizeWriteLog(writer.log),
  };
}

function summarizeWriteLog(log: WriteLogEntry[]) {
  return {
    ireCalls: log.filter((l) => l.via !== 'table_api').length,
    /** Sent, or in a dry run would be sent. */
    tableApiWrites: log.filter((l) => l.via === 'table_api' && !l.blocked).length,
    blockedTableApiWrites: log.filter((l) => l.via === 'table_api' && l.blocked).length,
  };
}
