import {
  MaturityDimension,
  PdiConfig,
} from '../types/csdm';

// ==========================================
// CSDM 5.0 MATURITY STAGES (SCHEMA BLUEPRINT ONLY — NO HARDCODED METRICS)
// ==========================================
export const MATURITY_BLUEPRINT: Omit<MaturityDimension, 'progressPercent' | 'status' | 'kpis'>[] = [
  {
    stage: 'crawl',
    title: 'Stage 1: Crawl (Foundation & Discovered Infrastructure)',
    subtitle: 'Core Foundation data, Hardware/Virtual CIs, Discovery Sources and initial IRE compliance.',
    focusDomains: ['foundation', 'operate'],
    objectives: [
      {
        id: 'cr-1',
        title: 'Foundation Data Modeling',
        description: 'Standardize Locations, Cost Centers, Support Groups and Ownership on CIs.',
        completed: false,
        category: 'Foundation',
      },
      {
        id: 'cr-2',
        title: 'Hardware & Virtualized CI Ingestion',
        description: 'Automated discovery of servers, virtual machines, cloud instances and network gear.',
        completed: false,
        category: 'Operate',
      },
      {
        id: 'cr-3',
        title: 'Identification & Reconciliation (IRE)',
        description: 'Enforce serial number, MAC address and hostname identifiers with zero open duplicate tasks.',
        completed: false,
        category: 'Governance',
      },
      {
        id: 'cr-4',
        title: 'Infrastructure-to-Location Mapping',
        description: 'Populate location/datacenter attributes across Foundation and Operate CIs.',
        completed: false,
        category: 'Foundation',
      },
    ],
    keyBenefits: [
      'Accurate asset inventory across HAM and CMDB',
      'Unified IP address and hostname visibility',
      'Controlled ingestion via ServiceNow IRE',
    ],
  },
  {
    stage: 'walk',
    title: 'Stage 2: Walk (Technical Services & Application Services)',
    subtitle: 'Manage Technical Services, Application Services and dependency relationships.',
    focusDomains: ['manage_technical_services', 'operate'],
    objectives: [
      {
        id: 'wk-1',
        title: 'Technical Services & Offerings',
        description: 'Register Technical Services (cmdb_ci_service_technical) and support groups.',
        completed: false,
        category: 'Technical Services',
      },
      {
        id: 'wk-2',
        title: 'Application Service Mapping',
        description: 'Instantiate Application Services (cmdb_ci_service_discovered) linked to runtime infrastructure.',
        completed: false,
        category: 'Technical Services',
      },
      {
        id: 'wk-3',
        title: 'Environment Classification',
        description: 'Classify Production, Staging, Development and DR attributes consistently on CIs.',
        completed: false,
        category: 'Operate',
      },
      {
        id: 'wk-4',
        title: 'Relationship & Orphan Remediation',
        description: 'Ensure CIs participate in cmdb_rel_ci dependency paths.',
        completed: false,
        category: 'Governance',
      },
    ],
    keyBenefits: [
      'Trace infrastructure outages to Technical Service owners',
      'Clear environment isolation between Production and Non-Prod',
      'Dependency-based Change Risk and Blast Radius analysis',
    ],
  },
  {
    stage: 'run',
    title: 'Stage 3: Run (Business Applications & Sell/Consume)',
    subtitle: 'Connect Design (Business Applications) to Sell/Consume Business Services and ITSM.',
    focusDomains: ['design', 'sell_consume'],
    objectives: [
      {
        id: 'rn-1',
        title: 'Business Application Inventory (APM)',
        description: 'Register Business Applications (cmdb_ci_business_app) with owners and criticality.',
        completed: false,
        category: 'Design',
      },
      {
        id: 'rn-2',
        title: 'Business App to Application Service Linking',
        description: 'Map cross-tier cmdb_rel_ci edges connecting Design to Manage Technical Services.',
        completed: false,
        category: 'Design',
      },
      {
        id: 'rn-3',
        title: 'Business Services & Offerings (Sell/Consume)',
        description: 'Publish cmdb_ci_service_business and service_offering records.',
        completed: false,
        category: 'Sell / Consume',
      },
      {
        id: 'rn-4',
        title: 'Service-Aware Incident & Change Linkage',
        description: 'Link ITSM Incidents and Change Requests directly to Configuration Items.',
        completed: false,
        category: 'ITSM',
      },
    ],
    keyBenefits: [
      'Service impact visibility during Major Incidents',
      'Business criticality prioritization across incidents and alerts',
      'Change conflict visibility across shared dependencies',
    ],
  },
  {
    stage: 'fly',
    title: 'Stage 4: Fly (Automated Lifecycle, ITOM & Asset Governance)',
    subtitle: 'ITOM Event Management, Data Manager policies, HAM/SAM reconciliation and CMDB Health.',
    focusDomains: ['sell_consume', 'design', 'manage_technical_services', 'operate', 'foundation'],
    objectives: [
      {
        id: 'fl-1',
        title: 'Active CMDB Data Manager Policies',
        description: 'Maintain active cmdb_data_management_policy rules for retirement, archival and certification.',
        completed: false,
        category: 'Data Manager',
      },
      {
        id: 'fl-2',
        title: 'Staleness Control (< 90 Days)',
        description: 'Keep CMDB records refreshed within 90 days via Discovery or Service Graph Connectors.',
        completed: false,
        category: 'Governance',
      },
      {
        id: 'fl-3',
        title: 'ITOM Event & Discovery Visibility',
        description: 'Sync em_alert and discovery_status tables for operational event correlation.',
        completed: false,
        category: 'ITOM',
      },
      {
        id: 'fl-4',
        title: 'HAM & SAM Asset Reconciliation',
        description: 'Link alm_hardware assets and cmdb_sam_sw_install records to discovered CIs.',
        completed: false,
        category: 'ITAM / SAM',
      },
    ],
    keyBenefits: [
      'Automated CMDB lifecycle compliance',
      'Faster Major Incident triage across ITOM and ITSM',
      'Verified Hardware & Software Asset alignment',
    ],
  },
];

// ==========================================
// SERVICE-NOW PDI INITIAL CONFIG (STRICTLY LIVE PDI ONLY)
// ==========================================
export const INITIAL_PDI_CONFIG: PdiConfig = {
  instanceUrl: '', // set from SERVICENOW_INSTANCE_URL at startup, or typed in the PDI panel
  username: 'admin',
  apiToken: '',
  connected: false,
  mode: 'live_pdi',
  authMethod: 'oauth',
  oauthGrantType: 'password',
  clientId: '',
  syncMode: 'replace',
  lastSyncTimestamp: undefined,
  ingestedTables: [
    { name: 'cmdb_ci_service_business', label: 'Business Services', module: 'csdm_cmdb', recordCount: 0, status: 'pending' },
    { name: 'cmdb_ci_business_app', label: 'Business Applications', module: 'csdm_cmdb', recordCount: 0, status: 'pending' },
    { name: 'cmdb_ci_service_discovered', label: 'Application Services', module: 'csdm_cmdb', recordCount: 0, status: 'pending' },
    { name: 'cmdb_ci_database', label: 'Databases', module: 'csdm_cmdb', recordCount: 0, status: 'pending' },
    { name: 'cmdb_ci_server', label: 'Servers & Hosts', module: 'csdm_cmdb', recordCount: 0, status: 'pending' },
    { name: 'cmdb_rel_ci', label: 'CI Relationships', module: 'csdm_cmdb', recordCount: 0, status: 'pending' },
    { name: 'reconcile_duplicate_task', label: 'IRE De-duplication Tasks', module: 'ire_governance', recordCount: 0, status: 'pending' },
    { name: 'cmdb_data_management_policy', label: 'Data Manager Policies', module: 'ire_governance', recordCount: 0, status: 'pending' },
  ],
};
