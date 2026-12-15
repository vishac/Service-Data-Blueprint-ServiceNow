const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const TEL_URI_PATTERN = /\btel:\+?[0-9][0-9()\s.-]{6,}[0-9]\b/gi;
const INTL_PHONE_PATTERN = /(?:^|[\s:;,([])(\+[1-9][0-9]{0,2}[\s.-]?(?:\([0-9]{1,4}\)|[0-9]{1,4})(?:[\s.-]?[0-9]{2,4}){2,4})(?=$|[\s.,;)\]])/g;
const LOCAL_PHONE_PATTERN = /(?:^|[\s:;,([])((?:\([0-9]{3}\)|[0-9]{3})[\s.-][0-9]{3}[\s.-][0-9]{4})(?=$|[\s.,;)\]])/g;

const PII_FIELD_EXACT = new Set([
  'email',
  'u_email',
  'e_mail',
  'mail',
  'user_email',
  'caller_email',
  'contact_email',
  'phone',
  'u_phone',
  'mobile_phone',
  'u_mobile_phone',
  'home_phone',
  'business_phone',
  'work_phone',
  'contact_number',
  'telephone',
  'telephone_number',
  'fax',
  'cell',
  'cell_phone',
  'ssn',
  'tax_id',
  'national_id',
  'passport_number'
]);

const PII_FIELD_SUFFIXES = [
  '.email',
  '.u_email',
  '.phone',
  '.u_phone',
  '.mobile_phone',
  '.home_phone',
  '.business_phone',
  '.work_phone',
  '.contact_number',
  '.telephone',
  '.fax',
  '.cell'
];

export function isPiiFieldName(fieldName: string): boolean {
  const normalized = String(fieldName || '').trim().toLowerCase();
  if (!normalized) return false;
  if (PII_FIELD_EXACT.has(normalized)) return true;
  if (PII_FIELD_SUFFIXES.some((suffix) => normalized.endsWith(suffix))) return true;
  if (
    normalized.includes('email') ||
    normalized.includes('phone') ||
    normalized.includes('mobile') ||
    normalized.includes('telephone') ||
    normalized.includes('contact_number') ||
    normalized.includes('ssn')
  ) {
    return true;
  }
  return false;
}

export function looksLikeEmailOrPhone(value: string): boolean {
  const trimmed = String(value || '').trim();
  if (!trimmed) return false;
  EMAIL_PATTERN.lastIndex = 0;
  if (EMAIL_PATTERN.test(trimmed)) return true;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 7 && digits.length <= 15 && /^[+\d\s().-]+$/.test(trimmed)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(trimmed)) return false;
    return true;
  }
  return false;
}

export function scrubPiiText(text: string): string {
  const raw = String(text || '');
  if (!raw) return '';
  let out = raw.replace(EMAIL_PATTERN, '[REDACTED_EMAIL]');
  out = out.replace(TEL_URI_PATTERN, 'tel:[REDACTED_PHONE]');
  out = out.replace(INTL_PHONE_PATTERN, (full, captured: string) =>
    full.replace(captured, '[REDACTED_PHONE]')
  );
  out = out.replace(LOCAL_PHONE_PATTERN, (full, captured: string) =>
    full.replace(captured, '[REDACTED_PHONE]')
  );
  return out;
}

export function maskEmailForDisplay(email?: string): string {
  const trimmed = String(email || '').trim();
  if (!trimmed) return '';
  return '[REDACTED_EMAIL]';
}

export function formatCorrelationToken(hex16: string): string {
  const clean = String(hex16 || '')
    .toLowerCase()
    .replace(/[^0-9a-f]/g, '')
    .slice(0, 16)
    .padEnd(16, '0');
  return `usr_${clean}`;
}

export function isCorrelationToken(value: string): boolean {
  return /^usr_[0-9a-f]{16}$/.test(String(value || '').trim());
}
