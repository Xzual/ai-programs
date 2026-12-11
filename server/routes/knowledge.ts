import { Router, type Request, type RequestHandler } from 'express';
import { toPublicKnowledgeDto } from '../../src/edith/contracts';
import { obsidianVaultService } from '../../src/edith/obsidianVaultService';
import { appendSecurityAudit } from '../security/auditLog';
import { ownerActor, requireProtectedMutation } from '../security/ownerSession';

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function resultLimit(value: unknown, fallback: number) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, 5000) : fallback;
}

function audit(req: Request, action: string, success: boolean) {
  appendSecurityAudit(req, { action, actor: ownerActor(req), authorization: 'allowed',
    result: success ? 'success' : 'error', message: action, riskLevel: 2, toolId: 'obsidian_vault_service' });
}

export function createKnowledgeRouter(options: { protectedMutation?: RequestHandler[] } = {}): Router {
  const router = Router();
  const mutate = options.protectedMutation ?? requireProtectedMutation;
  const vault = obsidianVaultService;

  router.get(['/api/knowledge/status', '/api/obsidian/status', '/api/edith/obsidian/status'], (_req, res) => {
    res.json(toPublicKnowledgeDto({ success: true, status: vault.status() }));
  });

  router.get(['/api/knowledge/graph', '/api/edith/knowledge/graph'], (req, res) => {
    const graph = vault.snapshot({
      query: text(req.query.query), nodeType: text(req.query.nodeType),
      relationshipType: text(req.query.relationshipType), folder: text(req.query.folder),
      tag: text(req.query.tag), source: text(req.query.source), limit: resultLimit(req.query.limit, 500),
    });
    res.json(toPublicKnowledgeDto({ success: true, graph }));
  });

  router.get(['/api/knowledge/node/:id', '/api/edith/knowledge/nodes/:id'], (req, res) => {
    const node = vault.findNode(req.params.id);
    if (!node) return res.status(404).json({ success: false, error: 'Note not found.' });
    res.json(toPublicKnowledgeDto({ success: true, node }));
  });

  router.get(['/api/knowledge/search', '/api/obsidian/search', '/api/edith/knowledge/search', '/api/edith/knowledge/rag/retrieve'], (req, res) => {
    const query = text(req.query.query);
    if (!query) return res.status(400).json({ success: false, error: 'query is required.' });
    res.json(toPublicKnowledgeDto({ success: true, ...vault.search(query, resultLimit(req.query.limit, 25)) }));
  });

  router.get('/api/edith/knowledge/rag/status', (_req, res) => {
    res.json({ success: true, status: { chunks: vault.status().chunks, retrievalMode: 'lexical',
      backend: 'memory', embeddingStatus: 'embedding_provider_required' } });
  });

  router.get(['/api/knowledge/recent', '/api/obsidian/recent'], (_req, res) => {
    const status = vault.status();
    res.json(toPublicKnowledgeDto({ success: true, events: status.recentEvents, status }));
  });

  router.post(['/api/knowledge/sync', '/api/edith/knowledge/reindex', '/api/edith/obsidian/sync-now'], ...mutate, (req, res) => {
    const reindex = vault.reindex();
    audit(req, 'obsidian.reindex', reindex.success);
    res.status(reindex.success ? 200 : 409).json(toPublicKnowledgeDto({ success: reindex.success, reindex }));
  });

  router.patch('/api/edith/obsidian/settings', ...mutate, (req, res) => {
    const settings = vault.updateSettings(req.body ?? {});
    audit(req, 'obsidian.settings_update', true);
    res.json(toPublicKnowledgeDto({ success: true, settings, status: vault.status() }));
  });

  router.post('/api/edith/obsidian/agent-notes', ...mutate, (req, res) => {
    const title = text(req.body?.title);
    const body = text(req.body?.body);
    if (req.body?.kind !== 'trading' || !title || !body) {
      return res.status(400).json({ success: false, error: 'A trading note requires a title and body.' });
    }
    const result = vault.writeTradingNote(title, body);
    audit(req, 'obsidian.trading_note', result.exported);
    res.status(result.exported ? 200 : 409).json(toPublicKnowledgeDto({ success: result.exported, export: result, path: result.notePath }));
  });

  router.post('/api/knowledge/write-note', ...mutate, (req, res) => {
    const body = req.body ?? {};
    const type = body.type ?? body.kind;
    if (type === 'crypto_metadata') {
      const title = text(body.title);
      const summary = text(body.summary);
      if (!title || !summary) return res.status(400).json({ success: false, error: 'title and summary are required.' });
      const result = vault.writeCryptoMetadataNote({
        title, summary, enabled: body.enabled === true,
        facts: Array.isArray(body.facts) ? body.facts.filter(item => typeof item === 'string') : undefined,
      });
      audit(req, 'obsidian.crypto_metadata_note', result.exported);
      return res.status(result.exported ? 200 : 409).json(toPublicKnowledgeDto({ success: result.exported, export: result }));
    }
    if (type !== 'crypto_learning' && type !== 'trading') {
      return res.status(400).json({ success: false, errorCode: 'INVALID_NOTE_TYPE' });
    }
    const lesson = text(body.lesson ?? body.body);
    if (!lesson) return res.status(400).json({ success: false, error: 'lesson is required.' });
    const result = vault.writeCryptoLearningNote({
      title: text(body.title), symbol: text(body.symbol), lesson,
      observations: Array.isArray(body.observations) ? body.observations.filter(item => typeof item === 'string') : undefined,
    });
    audit(req, 'obsidian.crypto_learning_note', result.exported);
    res.status(result.exported ? 200 : 409).json(toPublicKnowledgeDto({ success: result.exported, export: result }));
  });
  return router;
}
