import fs from 'fs';
import path from 'path';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'child_process';
import { randomBytes } from 'crypto';
import { appendAuditEvent, createAuditEvent } from './audit';
import { cryptoLedgerEnv, cryptoRuntimeDir, resolvePersistenceDataDir } from './runtimePaths';
import { resolveEdithCryptoPython } from '../../scripts/edith-crypto-python.mjs';

export interface CryptoAgentStatus {
  dashboardUrl: string;
  projectPath: string;
  healthy: boolean;
  managedProcessRunning: boolean;
  autoStartEnabled: boolean;
  pythonPath: string;
  scriptPath: string;
  logPath: string;
  startedAt?: string;
  lastExit?: {
    code: number | null;
    signal: NodeJS.Signals | null;
    at: string;
  };
  health?: unknown;
  runtime?: unknown;
  obsidian?: unknown;
  error?: string;
  errorCode?: 'resource_missing' | 'runtime_missing' | 'dependency_missing' | 'service_unavailable';
}

function dashboardUrl(): string {
  const port = process.env.CRYPTO_PORT || '5000';
  const value = process.env.EDITH_CRYPTO_SERVICE_URL || process.env.EDITH_CRYPTO_DASHBOARD_URL || `http://127.0.0.1:${port}`;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Crypto service URL must point to a local loopback origin.');
  }
  return url.origin;
}
export const DASHBOARD_URL = dashboardUrl();

const REQUIRED_CRYPTO_RESOURCES = [
  'run_agent.py',
  'src/config.py',
  'src/dashboard.py',
  'src/demo_portfolio.py',
  'src/demo_safety.py',
  'src/jev_adapter.py',
  'src/market_service.py',
  'templates/dashboard.html',
  'config/coin_permissions.json',
  'config/demo_asset_modes.json',
  'config/observer_config.json',
] as const;

function hasCompleteCryptoManifest(candidate: string): boolean {
  return REQUIRED_CRYPTO_RESOURCES.every((relativePath) => {
    try {
      return fs.statSync(path.join(candidate, relativePath)).isFile();
    } catch {
      return false;
    }
  });
}

const PROJECT_PATH = path.resolve(
  process.env.EDITH_CRYPTO_RESOURCE_DIR?.trim() || process.env.EDITH_CRYPTO_PROJECT_PATH?.trim() || 'crypto',
);
const SCRIPT_PATH = path.join(PROJECT_PATH, 'run_agent.py');
const RUNTIME_DATA_PATH = cryptoRuntimeDir();
const LOG_PATH = process.env.EDITH_CRYPTO_LOG_PATH || path.join(RUNTIME_DATA_PATH, 'edith-autostart.log');

export class CryptoService {
  private child?: ChildProcessWithoutNullStreams;
  private startedAt?: string;
  private lastExit?: CryptoAgentStatus['lastExit'];
  private shutdownHooksRegistered = false;
  private internalToken?: string;
  private verifiedPythonPath?: string;

  internalRequestHeaders(): Record<string, string> {
    const token = this.internalToken || process.env.EDITH_CRYPTO_INTERNAL_TOKEN;
    return token ? { 'X-EDITH-Internal-Token': token } : {};
  }

  async status(): Promise<CryptoAgentStatus> {
    if (!this.verifiedPythonPath) this.verifyPython();
    return this.readServiceStatus();
  }

  private verifyPython(): void {
    try {
      this.verifiedPythonPath = resolveEdithCryptoPython(process.cwd(), {
        ...process.env,
        EDITH_CRYPTO_RESOURCE_DIR: PROJECT_PATH,
      });
    } catch {
      this.verifiedPythonPath = undefined;
    }
  }

  private async readServiceStatus(): Promise<CryptoAgentStatus> {
    const base = this.baseStatus();
    if (!hasCompleteCryptoManifest(PROJECT_PATH)) {
      return { ...base, healthy: false, error: 'Crypto runtime resources are incomplete or unavailable.', errorCode: 'resource_missing' };
    }
    // A separately launched local service has its own Python environment.
    try {
      const healthResponse = await this.fetchWithTimeout(`${DASHBOARD_URL}/api/health`);
      const health = healthResponse.ok ? await healthResponse.json() : undefined;
      const healthRecord = health && typeof health === 'object' ? health as Record<string, unknown> : {};
      return {
        ...base,
        healthy: healthResponse.ok,
        health,
        runtime: healthRecord.runtime,
        obsidian: healthRecord.obsidian,
        errorCode: healthResponse.ok ? undefined : base.errorCode,
        error: healthResponse.ok ? undefined : base.error ?? `Crypto health check failed: ${healthResponse.status}`,
      };
    } catch (error) {
      return {
        ...base,
        healthy: false,
        error: base.error ?? this.readableConnectionError(error),
      };
    }
  }

  async start(reason = 'EDITH server startup'): Promise<CryptoAgentStatus> {
    const current = await this.readServiceStatus();
    if (current.healthy || this.child) {
      return current;
    }
    if (!hasCompleteCryptoManifest(PROJECT_PATH)) {
      return { ...current, error: 'Crypto runtime resources are incomplete or unavailable.', errorCode: 'resource_missing' };
    }
    this.verifyPython();
    const pythonPath = this.verifiedPythonPath;
    if (!pythonPath) {
      return { ...current, pythonPath: '', error: 'Vetted Crypto Python runtime is unavailable.', errorCode: 'runtime_missing' };
    }
    const dependencyProbe = spawnSync(pythonPath, [
      '-I', '-B', '-c', 'import flask, ccxt, pandas, requests, dotenv, feedparser',
    ], { cwd: PROJECT_PATH, windowsHide: true, stdio: 'ignore', timeout: 10_000 });
    if (dependencyProbe.error || dependencyProbe.status !== 0) {
      return { ...current, pythonPath, error: 'Crypto Python dependencies are unavailable.', errorCode: 'dependency_missing' };
    }
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    const out = fs.createWriteStream(LOG_PATH, { flags: 'a' });
    out.write(`\n[${new Date().toISOString()}] Starting crypto agent: ${reason}\n`);

    const internalToken = randomBytes(32).toString('base64url');
    const child = spawn(pythonPath, ['-I', '-B', SCRIPT_PATH], {
      cwd: PROJECT_PATH,
      windowsHide: true,
      env: {
        ...process.env,
        ...cryptoLedgerEnv(PROJECT_PATH, 'managed'),
        PYTHONUNBUFFERED: '1',
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
        PYTHONDONTWRITEBYTECODE: '1',
        EDITH_CRYPTO_AUTOSTART: 'true',
        EDITH_CRYPTO_RESOURCE_DIR: PROJECT_PATH,
        EDITH_CRYPTO_PROJECT_PATH: PROJECT_PATH,
        EDITH_CRYPTO_RUNTIME_DATA_DIR: RUNTIME_DATA_PATH,
        EDITH_CRYPTO_GLOBAL_KILL_SWITCH_PATH: path.join(resolvePersistenceDataDir(), 'kill-switch.json'),
        EDITH_CRYPTO_LOCAL_KILL_SWITCH_PATH: path.join(RUNTIME_DATA_PATH, 'kill-switch.json'),
        CRYPTO_MODE: 'OBSERVER_ONLY',
        TRADING_MODE: 'OBSERVER_ONLY',
        CRYPTO_TRADING_ENABLED: 'false',
        CRYPTO_PAPER_TRADING_ENABLED: 'false',
        CRYPTO_LIVE_TRADING_ENABLED: 'false',
        ENABLE_LIVE_TRADING: 'false',
        BINANCE_TRADING_ENABLED: 'false',
        CRYPTO_DEMO_TRADING_ENABLED: 'true',
        CRYPTO_STARTING_BALANCE: '10000',
        CRYPTO_DECISION_MODEL: 'jev',
        CRYPTO_OBSIDIAN_ENABLED: 'false',
        CRYPTO_LEARNING_ENABLED: 'false',
        CRYPTO_NEWS_ENABLED: 'false',
        CRYPTO_OLLAMA_ENABLED: 'false',
        JEV_API_KEY: process.env.JEV_API_KEY || '',
        JEV_API_URL: process.env.JEV_API_URL || 'https://api.typesafe.ai',
        JEV_MODEL: process.env.JEV_MODEL || 'jev-1.13.0',
        JEV_API_STYLE: process.env.JEV_API_STYLE || 'typesafe',
        EDITH_CRYPTO_INTERNAL_TOKEN: internalToken,
        CRYPTO_PORT: new URL(DASHBOARD_URL).port || (new URL(DASHBOARD_URL).protocol === 'https:' ? '443' : '80'),
      },
    });
    this.internalToken = internalToken;
    this.child = child;
    this.startedAt = new Date().toISOString();
    // Either stdio stream can finish first; only process close owns log closure.
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    child.on('error', () => {
      if (this.child === child) {
        this.child = undefined;
        this.internalToken = undefined;
      }
      this.lastExit = { code: null, signal: null, at: new Date().toISOString() };
      out.write(`\n[${this.lastExit.at}] Crypto agent failed to start.\n`);
    });
    child.on('exit', (code, signal) => {
      this.lastExit = { code, signal, at: new Date().toISOString() };
      if (this.child === child) {
        this.child = undefined;
        this.internalToken = undefined;
      }
      out.write(`\n[${this.lastExit.at}] Crypto agent exited: code=${code} signal=${signal}\n`);
    });
    child.once('close', () => out.end());
    this.registerShutdownHooks();
    this.audit('crypto.autostart', reason, 'success');

    await this.waitForServiceReady();
    const readyStatus = await this.status();

    return {
      ...readyStatus,
      managedProcessRunning: readyStatus.managedProcessRunning,
      startedAt: this.startedAt,
      error: readyStatus.healthy ? readyStatus.error : readyStatus.error ?? 'Crypto service started but health endpoint did not become ready.',
    };
  }

  async startObserver(reason = 'Manual observer start from EDITH Crypto view'): Promise<CryptoAgentStatus> {
    let current = await this.status();
    if (!current.healthy) {
      current = await this.start(reason);
      if (!current.healthy) return current;
    }
    const response = await this.fetchWithTimeout(`${DASHBOARD_URL}/api/crypto/start-observer`, {
      method: 'POST',
    });
    if (!response.ok) {
      const body = await response.text();
      return { ...(await this.status()), error: body || `Observer start failed: ${response.status}` };
    }
    this.audit('crypto.observer_start', reason, 'success');
    return this.status();
  }

  async stopObserver(reason = 'Manual observer stop from EDITH Crypto view'): Promise<CryptoAgentStatus> {
    const current = await this.status();
    if (!current.healthy) return current;
    const response = await this.fetchWithTimeout(`${DASHBOARD_URL}/api/crypto/stop-observer`, {
      method: 'POST',
    });
    if (!response.ok) {
      const body = await response.text();
      return { ...(await this.status()), error: body || `Observer stop failed: ${response.status}` };
    }
    this.audit('crypto.observer_stop', reason, 'success');
    return this.status();
  }

  stop(reason = 'EDITH server shutdown'): CryptoAgentStatus {
    const child = this.child;
    this.child = undefined;
    this.internalToken = undefined;
    if (child) {
      child.kill();
      this.audit('crypto.stop', reason, 'success');
    }
    return this.baseStatus();
  }

  private baseStatus(): CryptoAgentStatus {
    return {
      dashboardUrl: DASHBOARD_URL,
      projectPath: PROJECT_PATH,
      healthy: false,
      managedProcessRunning: Boolean(this.child),
      autoStartEnabled: process.env.EDITH_CRYPTO_AUTOSTART === 'true',
      pythonPath: this.verifiedPythonPath ?? '',
      scriptPath: SCRIPT_PATH,
      logPath: LOG_PATH,
      startedAt: this.startedAt,
      lastExit: this.lastExit,
      ...(!this.verifiedPythonPath ? { errorCode: 'runtime_missing' as const, error: 'Vetted Crypto Python runtime is unavailable.' } : {}),
    };
  }

  private registerShutdownHooks(): void {
    if (this.shutdownHooksRegistered) return;
    this.shutdownHooksRegistered = true;
    const stop = () => {
      if (this.child) this.child.kill();
    };
    process.once('exit', stop);
  }

  private async fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2500);
    try {
      const headers = new Headers(init?.headers);
      if (init?.method && !['GET', 'HEAD', 'OPTIONS'].includes(init.method.toUpperCase())) {
        for (const [name, value] of Object.entries(this.internalRequestHeaders())) headers.set(name, value);
      }
      return await fetch(url, { ...init, headers, signal: controller.signal, redirect: 'error' });
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private async waitForServiceReady(): Promise<void> {
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      try {
        const response = await this.fetchWithTimeout(`${DASHBOARD_URL}/api/health`);
        if (response.ok) return;
      } catch {
        // Service is still starting.
      }
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }

  private readableConnectionError(error: unknown): string {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return 'Crypto dashboard zaman aşımına uğradı; servis açılıyor olabilir.';
    }
    const message = error instanceof Error ? error.message : String(error);
    if (message === 'fetch failed' || /ECONNREFUSED|UND_ERR_SOCKET|ENOTFOUND/i.test(message)) {
      return 'Crypto dashboard henüz yanıt vermiyor; agent başlatılıyor olabilir.';
    }
    return message;
  }

  private audit(action: string, message: string, result: 'success' | 'error'): void {
    appendAuditEvent(createAuditEvent({
      actor: 'edith-crypto-service',
      action,
      toolId: 'crypto_agent',
      target: PROJECT_PATH,
      authorization: 'allowed',
      riskLevel: 2,
      result,
      message,
    }));
  }
}

export const cryptoService = new CryptoService();
