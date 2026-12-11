import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type RequestHandler } from 'express';
import { killSwitchService } from '../../src/edith/killSwitch';
import { obsidianProviderConfigService, type ObsidianProviderConfigService } from '../../src/edith/obsidianProviderService';
import { obsidianVaultService, type ObsidianVaultService } from '../../src/edith/obsidianVaultService';
import { resolvePersistenceDataDir } from '../../src/edith/runtimePaths';
import { appendSecurityAudit } from '../security/auditLog';
import { getOwnerSession, requireOwnerSession, requireProtectedMutation, requireSameOrigin } from '../security/ownerSession';

const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{8,160}$/;
interface StoredHttpResult {
  status: number;
  body: Record<string, unknown>;
}

function loopback(req: Request): boolean {
  const address = req.socket.remoteAddress ?? '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function exactObject(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const actual = Object.keys(value as Record<string, unknown>);
  return actual.length === keys.length && actual.every((key) => keys.includes(key));
}

function safeErrorCode(error: unknown, fallback = 'OBSIDIAN_PROVIDER_REQUEST_FAILED'): string {
  const candidate = error instanceof Error ? error.message : '';
  return /^[A-Z][A-Z0-9_]{2,95}$/.test(candidate) ? candidate : fallback;
}

function errorStatus(errorCode: string): number {
  if (errorCode.includes('KILL_SWITCH')) return 423;
  if (errorCode.includes('CONFIGURATION_REQUIRED')) return 428;
  if (errorCode.includes('SESSION_REQUIRED') || errorCode.includes('SESSION_INVALID')) return 401;
  if (errorCode.includes('UNAUTHORIZED') || errorCode.includes('MISMATCH') || errorCode.includes('PERMISSION')) return 403;
  if (errorCode.includes('CAPACITY')) return 429;
  if (errorCode.includes('REPLAY') || errorCode.includes('SEQUENCE') || errorCode.includes('ALREADY_ACTIVE')) return 409;
  return 400;
}

class OwnerMutationIdempotencyStore {
  private readonly entries = new Map<string, { fingerprint: string; result: StoredHttpResult }>();

  execute(scope: string, key: string, body: unknown, operation: () => StoredHttpResult): { replayed: boolean; result: StoredHttpResult } | undefined {
    const compound = `${scope}:${key}`;
    const fingerprint = createHash('sha256').update(JSON.stringify(body ?? null)).digest('hex');
    const existing = this.entries.get(compound);
    if (existing) return existing.fingerprint === fingerprint ? { replayed: true, result: existing.result } : undefined;
    const result = operation();
    this.entries.set(compound, { fingerprint, result });
    while (this.entries.size > 500) this.entries.delete(this.entries.keys().next().value!);
    return { replayed: false, result };
  }
}

export function createObsidianProviderRouter(options: {
  providerConfig?: ObsidianProviderConfigService;
  vaultService?: ObsidianVaultService;
  ownerLoopback?: (req: Request) => boolean;
  killSwitchActive?: () => boolean;
  permissionAllows?: () => boolean;
  protectedMutation?: RequestHandler[];
} = {}): Router {
  const router = Router();
  const providerConfig = options.providerConfig ?? obsidianProviderConfigService;
  const vaultService = options.vaultService ?? obsidianVaultService;
  const ownerLoopback = options.ownerLoopback ?? loopback;
  const killSwitchActive = options.killSwitchActive ?? (() => killSwitchService.status().active);
  const permissionAllows = options.permissionAllows ?? (() => {
    // Honor an existing installation's explicit deny policy.
    const file = path.join(resolvePersistenceDataDir(), 'permission-policy.json');
    if (!fs.existsSync(file)) return true;
    try { return ['ask', 'full_access'].includes(JSON.parse(fs.readFileSync(file, 'utf8')).mode); }
    catch { return false; }
  });
  const protectedMutation = options.protectedMutation ?? requireProtectedMutation;
  const idempotency = new OwnerMutationIdempotencyStore();

  const assertKillSwitch = (): void => {
    if (killSwitchActive()) {
      throw new Error('KILL_SWITCH_ACTIVE');
    }
  };

  const assertPermission = (): void => {
    if (!permissionAllows()) throw new Error('OBSIDIAN_PROVIDER_PERMISSION_DENIED');
  };

  const requireOwnerLoopback: RequestHandler = (req, res, next) => {
    if (!ownerLoopback(req)) {
      appendSecurityAudit(req, { action: 'obsidian.provider.loopback_denied', actor: getOwnerSession(req)?.actor, authorization: 'denied', result: 'denied', message: 'Non-loopback Obsidian provider request rejected.', riskLevel: 3 });
      return res.status(403).json({ success: false, errorCode: 'LOOPBACK_REQUIRED', safeMessage: 'This operation is available only on the local device.' });
    }
    next();
  };

  router.get('/api/edith/obsidian/provider/status', requireOwnerSession, requireSameOrigin, requireOwnerLoopback, (req, res) => {
    const status = providerConfig.status();
    appendSecurityAudit(req, { action: 'obsidian.provider.status', actor: getOwnerSession(req)!.actor, authorization: 'allowed', result: 'success', message: 'Obsidian provider status read.', riskLevel: 1 });
    res.json({ success: true, status });
  });

  const ownerMutation = (scope: 'activate' | 'change' | 'revoke', operation: () => StoredHttpResult) => [
    ...protectedMutation,
    requireOwnerLoopback,
    (req: Request, res: any) => {
      if (!exactObject(req.body ?? {}, [])) {
        appendSecurityAudit(req, { action: `obsidian.provider.${scope}.body_denied`, actor: getOwnerSession(req)!.actor, authorization: 'denied', result: 'denied', message: 'Obsidian provider mutation body rejected.', riskLevel: 3 });
        return res.status(400).json({ success: false, errorCode: 'OBSIDIAN_PROVIDER_MUTATION_BODY_FORBIDDEN', safeMessage: 'Set the vault path in local server configuration.' });
      }
      const key = req.get('x-idempotency-key');
      if (!key || !IDEMPOTENCY_KEY.test(key)) {
        appendSecurityAudit(req, { action: `obsidian.provider.${scope}.idempotency_denied`, actor: getOwnerSession(req)!.actor, authorization: 'denied', result: 'denied', message: 'Obsidian provider mutation idempotency rejected.', riskLevel: 2 });
        return res.status(400).json({ success: false, errorCode: 'IDEMPOTENCY_KEY_REQUIRED', safeMessage: 'A valid idempotency key is required.' });
      }
      try {
        assertKillSwitch();
        assertPermission();
        const executed = idempotency.execute(`${getOwnerSession(req)!.bindingId}:obsidian.provider.${scope}`, key, req.body, operation);
        if (!executed) {
          appendSecurityAudit(req, { action: `obsidian.provider.${scope}.idempotency_conflict`, actor: getOwnerSession(req)!.actor, authorization: 'denied', result: 'denied', message: 'Obsidian provider mutation idempotency conflict.', riskLevel: 2 });
          return res.status(409).json({ success: false, errorCode: 'IDEMPOTENCY_KEY_REUSED', safeMessage: 'The idempotency key was already used with another request.' });
        }
        if (!executed.replayed) appendSecurityAudit(req, {
          action: `obsidian.provider.${scope}`,
          actor: getOwnerSession(req)!.actor,
          authorization: 'allowed',
          result: executed.result.status < 400 ? 'success' : 'error',
          message: `Local Obsidian configuration: ${scope}.`,
          riskLevel: scope === 'revoke' ? 3 : 2,
        });
        res.status(executed.result.status).json({ ...executed.result.body, idempotentReplay: executed.replayed });
      } catch (error) {
        const errorCode = safeErrorCode(error);
        appendSecurityAudit(req, { action: `obsidian.provider.${scope}.denied`, actor: getOwnerSession(req)!.actor, authorization: 'denied', result: 'denied', message: `Obsidian provider mutation rejected: ${errorCode}.`, riskLevel: 3 });
        res.status(errorStatus(errorCode)).json({ success: false, errorCode, safeMessage: 'Obsidian provider mutation was rejected.' });
      }
    },
  ] satisfies RequestHandler[];

  for (const scope of ['activate', 'change'] as const) {
    router.post(`/api/edith/obsidian/provider/${scope}`, ...ownerMutation(scope, () => {
      const status = providerConfig.activateConfiguredVault();
      vaultService.startWatcher();
      return { status: 200, body: { success: true, status } };
    }));
  }

  router.post('/api/edith/obsidian/provider/revoke', ...ownerMutation('revoke', () => {
    vaultService.revokeVaultSelection();
    return { status: 200, body: { success: true, status: providerConfig.status() } };
  }));

  return router;
}
