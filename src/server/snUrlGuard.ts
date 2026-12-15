export interface ValidatedServiceNowUrl {
  valid: true;
  origin: string;
  host: string;
}

export interface RejectedServiceNowUrl {
  valid: false;
  error: string;
}

export type ServiceNowUrlValidationResult = ValidatedServiceNowUrl | RejectedServiceNowUrl;

const SERVICENOW_CLOUD_HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.service-now\.com$/;
const VALID_FQDN_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const NUMERIC_HOST_RE = /^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i;

function isDisallowedHostname(host: string): string | null {
  if (!host) return 'ServiceNow URL hostname is required.';
  if (host.includes('[') || host.includes(']') || host.includes(':')) {
    return 'IPv6 literals are not permitted for ServiceNow endpoints.';
  }
  if (IPV4_LITERAL_RE.test(host) || NUMERIC_HOST_RE.test(host)) {
    return 'IP address literals are not permitted for ServiceNow endpoints.';
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain') ||
    host === 'metadata.google.internal' ||
    host === '169.254.169.254'
  ) {
    return 'Localhost, internal and link-local metadata hostnames are not permitted.';
  }
  if (!VALID_FQDN_RE.test(host)) {
    return 'ServiceNow hostname must be a valid fully qualified domain name.';
  }
  return null;
}

function getConfiguredAllowedHosts(): Set<string> {
  const hosts = new Set<string>();
  const rawAllowed = String(process.env.SERVICENOW_ALLOWED_HOSTS || '');
  for (const token of rawAllowed.split(',')) {
    const candidate = token.trim().toLowerCase().replace(/\.$/, '');
    if (!candidate) continue;
    if (isDisallowedHostname(candidate) === null) {
      hosts.add(candidate);
    }
  }
  const envInstance = String(process.env.SERVICENOW_INSTANCE_URL || '').trim();
  if (envInstance) {
    try {
      const parsed = new URL(envInstance);
      const envHost = parsed.hostname.toLowerCase().replace(/\.$/, '');
      if (parsed.protocol === 'https:' && isDisallowedHostname(envHost) === null) {
        hosts.add(envHost);
      }
    } catch {
      // Ignore malformed env URL.
    }
  }
  return hosts;
}

export function validateServiceNowUrl(rawUrl: string): ServiceNowUrlValidationResult {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'ServiceNow instance URL is required.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid ServiceNow instance URL format.' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'ServiceNow instance URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'ServiceNow instance URL must not contain embedded credentials.' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { valid: false, error: 'ServiceNow instance URL must use standard HTTPS port 443.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const hostFailure = isDisallowedHostname(host);
  if (hostFailure) {
    return { valid: false, error: hostFailure };
  }

  if (SERVICENOW_CLOUD_HOST_RE.test(host)) {
    return { valid: true, origin: parsed.origin, host };
  }

  const allowedHosts = getConfiguredAllowedHosts();
  if (allowedHosts.has(host)) {
    return { valid: true, origin: parsed.origin, host };
  }

  return {
    valid: false,
    error: `Host "${host}" is not a verified *.service-now.com domain or explicitly allowlisted SERVICENOW_ALLOWED_HOSTS entry.`
  };
}

export function assertSafeServiceNowUrl(rawUrl: string): string {
  const result = validateServiceNowUrl(rawUrl);
  if (result.valid === false) {
    throw new Error(result.error);
  }
  return result.origin;
}
