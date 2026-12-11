import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Existing installations may keep the ledger and global stop file in a custom workspace.
export function resolvePersistenceDataDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.EDITH_TEST_MODE === 'true' || env.NODE_ENV === 'test') {
    const data = env.EDITH_TEST_DATA_DIR?.trim();
    if (!data) throw new Error('EDITH_TEST_DATA_DIR_REQUIRED');
    const resolved = path.resolve(data);
    const relative = path.relative(os.tmpdir(), resolved);
    const project = path.relative(path.join(process.cwd(), '.edith'), resolved);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)
      || (!path.isAbsolute(project) && project !== '..' && !project.startsWith('..' + path.sep))) {
      throw new Error('EDITH_TEST_DATA_DIR_UNSAFE');
    }
    return resolved;
  }
  const config = path.resolve(env.EDITH_WORKSPACE_CONFIG_PATH || '.edith/workspace.json');
  let contents: string;
  try {
    contents = fs.readFileSync(config, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !env.EDITH_WORKSPACE_CONFIG_PATH) {
      return path.resolve('.edith');
    }
    throw error;
  }
  const { workspaceRoot, dataPath } = JSON.parse(contents);
  if (typeof workspaceRoot !== 'string' || !workspaceRoot.trim() || typeof dataPath !== 'string' || !dataPath.trim()) {
    throw new Error('Invalid workspace data directory configuration');
  }
  return path.resolve(workspaceRoot, dataPath);
}

export function cryptoRuntimeDir(): string {
  return path.resolve(process.env.EDITH_CRYPTO_RUNTIME_DATA_DIR || path.join(resolvePersistenceDataDir(), 'crypto'));
}

// Older standalone launches kept the ledger in the source tree. Preserve it in
// place, while both launch modes continue to use the same managed stop files.
export function cryptoLedgerEnv(projectPath: string, launchMode: 'standalone' | 'managed'): NodeJS.ProcessEnv {
  const env = process.env;
  if (env.CRYPTO_DB_PATH || env.CRYPTO_DATA_DIR || env.EDITH_CRYPTO_RUNTIME_DATA_DIR
    || env.EDITH_TEST_MODE === 'true' || env.NODE_ENV === 'test') return {};
  const legacy = path.join(projectPath, 'data', 'agent_memory.db');
  const managed = path.join(cryptoRuntimeDir(), 'data', 'agent_memory.db');
  if (fs.statSync(legacy, { throwIfNoEntry: false })?.isFile()
    && (launchMode === 'standalone' || !fs.statSync(managed, { throwIfNoEntry: false }))) {
    return { CRYPTO_DB_PATH: legacy };
  }
  return {};
}
