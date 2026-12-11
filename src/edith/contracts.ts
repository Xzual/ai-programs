export const TASK_CONTRACT_VERSION = 2 as const;
export const EDITH_CONTRACT_AMENDMENT = '2.1' as const;

export const OBSIDIAN_PROVIDER_CONFIG_VERSION = 1 as const;

export type ObsidianProviderStateV1 = 'FIRST_RUN_REQUIRED' | 'READY' | 'DEGRADED';

export interface ObsidianProviderLocalConfigV1 {
  schemaVersion: typeof OBSIDIAN_PROVIDER_CONFIG_VERSION;
  revision: number;
  provider: 'user_vault' | 'revoked';
  selectedPath?: string;
  deviceId?: string;
  selectionId?: string;
  approvedAt?: string;
  revokedAt?: string;
  updatedAt: string;
}

export interface ObsidianProviderPublicStatusV1 {
  contractVersion: typeof TASK_CONTRACT_VERSION;
  amendment: typeof EDITH_CONTRACT_AMENDMENT;
  state: ObsidianProviderStateV1;
  reasonCode: 'VAULT_SELECTION_REQUIRED' | 'VAULT_SELECTION_REVOKED' | 'VAULT_UNAVAILABLE' | 'VAULT_READY' | 'TEST_SANDBOX_REQUIRED' | 'TEST_SANDBOX_READY' | 'CONFIG_INVALID';
  provider: 'none' | 'user_vault' | 'sandbox_vault';
  configured: boolean;
  available: boolean;
  readable: boolean;
  writable: boolean;
  selectionAction: 'show_first_run' | 'none';
  promptPolicy: 'user_initiated_only';
  configRevision: number;
  executionAuthority: false;
  knowledgeOnly: true;
  checkedAt: string;
}

export type ParseResult<T> =
  | { success: true; value: T }
  | { success: false; errorCode: string; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const FORBIDDEN_CONTRACT_KEYS = new Set([
  'secret', 'token', 'accesstoken', 'refreshtoken', 'sessiontoken', 'apikey', 'password',
  'privatekey', 'plaintextkey', 'encryptionkey', 'rawkey', 'keymaterial', 'rawproof',
  'proof', 'signature', 'credentialsecret', 'clientsecret', 'sharedsecret', 'sessionkey',
  'authorization', 'cookie', 'setcookie', 'bearer', '__proto__', 'prototype', 'constructor',
]);

function invalid<T>(errorCode: string, message: string): ParseResult<T> {
  return { success: false, errorCode, message };
}

function safeId(value: unknown, maxLength = 256): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength && !/[\u0000-\u001f]/.test(value);
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = new Set(allowed);
  return Object.keys(value).every((key) => keys.has(key));
}

function isoTimestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}

function finiteInteger(value: unknown, minimum = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

function isV21(value: Record<string, unknown>): boolean {
  return value.contractVersion === TASK_CONTRACT_VERSION && value.amendment === EDITH_CONTRACT_AMENDMENT;
}

function findUnsafeContractField(value: unknown, path = '$', depth = 0): string | undefined {
  if (depth > 12) return `${path} exceeds maximum contract depth`;
  if (typeof value === 'string' && value.length > 100_000) return `${path} exceeds maximum string length`;
  if (Array.isArray(value)) {
    if (value.length > 10_000) return `${path} exceeds maximum array length`;
    for (let index = 0; index < value.length; index += 1) {
      const unsafe = findUnsafeContractField(value[index], `${path}[${index}]`, depth + 1);
      if (unsafe) return unsafe;
    }
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value);
  if (entries.length > 1_000) return `${path} exceeds maximum key count`;
  for (const [key, item] of entries) {
    if (FORBIDDEN_CONTRACT_KEYS.has(key.replace(/[_-]/g, '').toLocaleLowerCase('en-US'))) {
      return `${path}.${key} is forbidden in public contract metadata`;
    }
    const unsafe = findUnsafeContractField(item, `${path}.${key}`, depth + 1);
    if (unsafe) return unsafe;
  }
  return undefined;
}

export function parseObsidianProviderLocalConfigV1(value: unknown): ParseResult<ObsidianProviderLocalConfigV1> {
  if (!isRecord(value) || !onlyKeys(value, ['schemaVersion', 'revision', 'provider', 'selectedPath', 'deviceId', 'selectionId', 'approvedAt', 'revokedAt', 'updatedAt'])) {
    return invalid('OBSIDIAN_PROVIDER_CONFIG_INVALID', 'Obsidian provider configuration contains unknown fields.');
  }
  if (value.schemaVersion !== OBSIDIAN_PROVIDER_CONFIG_VERSION || !finiteInteger(value.revision, 1)
    || !['user_vault', 'revoked'].includes(String(value.provider)) || !isoTimestamp(value.updatedAt)) {
    return invalid('OBSIDIAN_PROVIDER_CONFIG_INVALID', 'Obsidian provider configuration version, revision, provider, or timestamp is invalid.');
  }
  if (value.provider === 'user_vault') {
    if (!safeId(value.selectedPath, 4096) || !isAbsoluteLocalPath(String(value.selectedPath)) || !safeId(value.deviceId)
      || !safeId(value.selectionId) || !isoTimestamp(value.approvedAt) || value.revokedAt !== undefined) {
      return invalid('OBSIDIAN_PROVIDER_CONFIG_INVALID', 'User vault configuration requires approved device-local selection metadata.');
    }
  } else if (value.selectedPath !== undefined || value.deviceId !== undefined || value.selectionId !== undefined
    || value.approvedAt !== undefined || !isoTimestamp(value.revokedAt)) {
    return invalid('OBSIDIAN_PROVIDER_CONFIG_INVALID', 'Revoked configuration must not retain a local vault path or selection identity.');
  }
  if (findUnsafeContractField(value)) return invalid('OBSIDIAN_PROVIDER_CONFIG_SENSITIVE', 'Obsidian provider configuration contains forbidden sensitive data.');
  return { success: true, value: value as unknown as ObsidianProviderLocalConfigV1 };
}

export function parseObsidianProviderPublicStatusV1(value: unknown): ParseResult<ObsidianProviderPublicStatusV1> {
  if (!isRecord(value) || !onlyKeys(value, ['contractVersion', 'amendment', 'state', 'reasonCode', 'provider', 'configured', 'available', 'readable', 'writable', 'selectionAction', 'promptPolicy', 'configRevision', 'executionAuthority', 'knowledgeOnly', 'checkedAt'])) {
    return invalid('OBSIDIAN_PROVIDER_STATUS_INVALID', 'Obsidian provider status contains unknown fields.');
  }
  if (!isV21(value) || !['FIRST_RUN_REQUIRED', 'READY', 'DEGRADED'].includes(String(value.state))
    || !['VAULT_SELECTION_REQUIRED', 'VAULT_SELECTION_REVOKED', 'VAULT_UNAVAILABLE', 'VAULT_READY', 'TEST_SANDBOX_REQUIRED', 'TEST_SANDBOX_READY', 'CONFIG_INVALID'].includes(String(value.reasonCode))
    || !['none', 'user_vault', 'sandbox_vault'].includes(String(value.provider)) || typeof value.configured !== 'boolean'
    || typeof value.available !== 'boolean' || typeof value.readable !== 'boolean' || typeof value.writable !== 'boolean'
    || !['show_first_run', 'none'].includes(String(value.selectionAction)) || value.promptPolicy !== 'user_initiated_only'
    || !finiteInteger(value.configRevision) || value.executionAuthority !== false || value.knowledgeOnly !== true || !isoTimestamp(value.checkedAt)) {
    return invalid('OBSIDIAN_PROVIDER_STATUS_INVALID', 'Obsidian provider status is inconsistent or unsafe.');
  }
  if (findUnsafeContractField(value)) return invalid('OBSIDIAN_PROVIDER_STATUS_SENSITIVE', 'Obsidian provider status contains forbidden sensitive data.');
  const status = value as unknown as ObsidianProviderPublicStatusV1;
  if (status.state === 'READY' && (!status.configured || !status.available || !status.readable || status.selectionAction !== 'none')) {
    return invalid('OBSIDIAN_PROVIDER_STATUS_INCONSISTENT', 'Ready provider status requires a configured readable vault and no picker action.');
  }
  if (status.state === 'FIRST_RUN_REQUIRED' && (status.available || status.selectionAction !== 'show_first_run')) {
    return invalid('OBSIDIAN_PROVIDER_STATUS_INCONSISTENT', 'First-run status must require explicit user selection.');
  }
  if (status.state === 'DEGRADED' && status.selectionAction !== 'none') {
    return invalid('OBSIDIAN_PROVIDER_STATUS_INCONSISTENT', 'Unavailable configured vaults must not repeatedly request the picker.');
  }
  return { success: true, value: status };
}

const REDACTED_LOCAL_PATH = '[REDACTED_LOCAL_PATH]';
const SENSITIVE_PATH_KEYS = new Set(['vaultPath', 'obsidianVaultPath', 'absolutePath']);

function isAbsoluteLocalPath(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(value) || /^\\\\[^\\]+\\[^\\]+/.test(value) || value.startsWith('/');
}

function collectSensitivePaths(value: unknown, paths: Set<string>): void {
  if (Array.isArray(value)) {
    value.forEach((item) => collectSensitivePaths(item, paths));
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string' && item && (
      SENSITIVE_PATH_KEYS.has(key)
      || ((key === 'path' || key === 'previousPath') && isAbsoluteLocalPath(item))
    )) paths.add(item);
    collectSensitivePaths(item, paths);
  }
}

function redactPublicKnowledgeValue(value: unknown, sensitivePaths: string[]): unknown {
  if (typeof value === 'string') {
    return sensitivePaths.reduce((text, localPath) => text.split(localPath).join(REDACTED_LOCAL_PATH), value);
  }
  if (Array.isArray(value)) return value.map((item) => redactPublicKnowledgeValue(item, sensitivePaths));
  if (!isRecord(value)) return value;
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    output[key] = SENSITIVE_PATH_KEYS.has(key)
      ? (typeof item === 'string' && item ? REDACTED_LOCAL_PATH : item)
      : (key === 'path' || key === 'previousPath') && typeof item === 'string' && isAbsoluteLocalPath(item)
        ? REDACTED_LOCAL_PATH
        : redactPublicKnowledgeValue(item, sensitivePaths);
  }
  return output;
}

export function toPublicKnowledgeDto<T>(value: T): T {
  const paths = new Set<string>();
  collectSensitivePaths(value, paths);
  const sensitivePaths = [...paths].sort((left, right) => right.length - left.length);
  return redactPublicKnowledgeValue(value, sensitivePaths) as T;
}
