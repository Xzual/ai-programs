import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createCryptoRouter } from './server/routes/crypto';
import { createKnowledgeRouter } from './server/routes/knowledge';
import { createKillSwitchRouter } from './server/routes/killSwitch';
import { createObsidianProviderRouter } from './server/routes/obsidianProvider';
import { resolveServerHost } from './server/security/networkPolicy';
import { createOwnerSessionRouter } from './server/security/ownerSession';
import { cryptoService } from './src/edith/cryptoService';
import { obsidianVaultService } from './src/edith/obsidianVaultService';

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT ?? 3000);
  const host = resolveServerHost();
  app.use(express.json());
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.use(createOwnerSessionRouter());
  app.use(createCryptoRouter());
  app.use(createKillSwitchRouter());
  app.use(createObsidianProviderRouter());
  app.use(createKnowledgeRouter());
  app.use('/api', (_req, res) => res.status(404).json({ success: false, errorCode: 'API_ROUTE_NOT_FOUND' }));

  const production = process.env.NODE_ENV === 'production' || process.argv[1]?.endsWith('server.cjs');
  let closeFrontend: (() => Promise<void>) | undefined;
  if (production) {
    const dist = path.resolve(process.env.EDITH_STATIC_DIR || 'dist/client');
    app.use(express.static(dist));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
    closeFrontend = () => vite.close();
  }

  obsidianVaultService.startWatcher();
  const server = app.listen(port, host, () => {
    console.log(`Crypto AI running on http://${host}:${port}`);
    if (process.env.EDITH_CRYPTO_AUTOSTART === 'true') {
      cryptoService.start('Crypto AI startup').then(status => {
        if (!status.healthy) console.warn('Crypto service startup:', status.error);
      }).catch(error => console.warn('Crypto service startup:', error.message));
    }
  });
  let shuttingDown = false;
  function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    obsidianVaultService.stopWatcher();
    cryptoService.stop('Crypto AI shutdown');
    void closeFrontend?.();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

startServer().catch(error => {
  console.error('Crypto AI startup failed:', error.message);
  process.exitCode = 1;
});
