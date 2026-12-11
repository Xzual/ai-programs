import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolvePersistenceDataDir } from './runtimePaths';

export type EdithRiskLevel = 0 | 1 | 2 | 3 | 4 | 5;
interface AuditEvent {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  toolId: string;
  target?: string;
  authorization: 'allowed' | 'denied';
  riskLevel: EdithRiskLevel;
  result: 'success' | 'error' | 'denied';
  message?: string;
}

export function createAuditEvent(input: Omit<AuditEvent, 'id' | 'timestamp'>): AuditEvent {
  return { ...input, id: randomUUID(), timestamp: new Date().toISOString() };
}

export function appendAuditEvent(event: AuditEvent): void {
  const dir = resolvePersistenceDataDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, 'audit.log.jsonl'), JSON.stringify(event) + '\n', { mode: 0o600 });
}
