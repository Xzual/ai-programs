import fs from 'node:fs';
import path from 'node:path';
import { appendAuditEvent, createAuditEvent } from './audit';
import { resolvePersistenceDataDir } from './runtimePaths';
import { randomUUID } from 'node:crypto';

export type KillSwitchCapability = 'trading_execution';

export interface KillSwitchState {
  active: boolean;
  reason: string;
  activatedAt?: string;
  activatedBy?: string;
  deactivatedAt?: string;
  deactivatedBy?: string;
  disabledCapabilities: KillSwitchCapability[];
}

const DEFAULT_DISABLED_CAPABILITIES: KillSwitchCapability[] = ['trading_execution'];

const DEFAULT_STATE: KillSwitchState = {
  active: false,
  reason: '',
  disabledCapabilities: DEFAULT_DISABLED_CAPABILITIES,
};

export class KillSwitchService {
  status(): KillSwitchState {
    return this.readState();
  }

  activate(reason: string, actor = 'local-user'): KillSwitchState {
    const state: KillSwitchState = {
      active: true,
      reason: reason.trim() || 'Manual emergency stop.',
      activatedAt: new Date().toISOString(),
      activatedBy: actor,
      disabledCapabilities: DEFAULT_DISABLED_CAPABILITIES,
    };
    this.writeState(state);
    this.audit('kill_switch.activate', actor, 'Kill switch activated.');
    return state;
  }

  deactivate(actor = 'local-user'): KillSwitchState {
    const previous = this.readState();
    const state: KillSwitchState = {
      ...previous,
      active: false,
      deactivatedAt: new Date().toISOString(),
      deactivatedBy: actor,
      disabledCapabilities: DEFAULT_DISABLED_CAPABILITIES,
    };
    this.writeState(state);
    this.audit('kill_switch.deactivate', actor, 'Kill switch deactivated.');
    return state;
  }

  private readState(): KillSwitchState {
    const file = this.stateFile();
    if (!fs.existsSync(file)) return DEFAULT_STATE;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<KillSwitchState>;
      return {
        active: typeof parsed.active === 'boolean' ? parsed.active : true,
        reason: String(parsed.reason ?? ''),
        activatedAt: parsed.activatedAt,
        activatedBy: parsed.activatedBy,
        deactivatedAt: parsed.deactivatedAt,
        deactivatedBy: parsed.deactivatedBy,
        disabledCapabilities: DEFAULT_DISABLED_CAPABILITIES,
      };
    } catch {
      return { ...DEFAULT_STATE, active: true, reason: 'Unreadable stop file.' };
    }
  }

  private writeState(state: KillSwitchState): void {
    const file = this.stateFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = file + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temporary, JSON.stringify(state, null, 2), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, file);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }

  private stateFile(): string {
    return path.join(resolvePersistenceDataDir(), 'kill-switch.json');
  }

  private audit(action: string, actor: string, message: string): void {
    appendAuditEvent(createAuditEvent({
      actor,
      action,
      toolId: 'kill_switch',
      authorization: 'allowed',
      riskLevel: 5,
      result: 'success',
      message,
    }));
  }
}

export const killSwitchService = new KillSwitchService();
