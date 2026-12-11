import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildVaultGraph, type VaultDocument, type VaultGraph } from './obsidianGraph';
import { parseCanvasDocument, parseMarkdownDocument, serializeFrontmatter, slugifyKnowledgeId } from './obsidianParser';
import {
  obsidianProviderConfigService, type KnowledgeVaultProvider,
  type ObsidianProviderConfigService,
} from './obsidianProviderService';

interface SyncEvent {
  id: string;
  action: 'reindex' | 'write';
  path: string;
  status: 'success' | 'error';
  message: string;
  createdAt: string;
}

interface GraphFilters {
  query?: string;
  nodeType?: string;
  relationshipType?: string;
  folder?: string;
  tag?: string;
  source?: string;
  limit?: number;
}

function emptyGraph(): VaultGraph {
  return { nodes: [], relationships: [], chunks: [] };
}

function listDocuments(provider: KnowledgeVaultProvider) {
  const documents: VaultDocument[] = [];
  const errors: string[] = [];

  function visit(directory: string) {
    let entries: fs.Dirent[];
    try {
      if (directory) provider.exists(directory);
      entries = fs.readdirSync(path.join(provider.root, directory), { withFileTypes: true });
    } catch {
      errors.push(`Klasör okunamadı: ${directory || '.'}`);
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const relativePath = path.posix.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        errors.push(`Sembolik bağlantı atlandı: ${relativePath}`);
        continue;
      }
      if (entry.isDirectory()) {
        visit(relativePath);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        if (!provider.exists(relativePath)) continue;
        const modifiedAt = fs.statSync(path.join(provider.root, relativePath)).mtime.toISOString();
        const extension = path.extname(entry.name).toLowerCase();
        if (extension !== '.md' && extension !== '.canvas') {
          documents.push({ path: relativePath, modifiedAt });
          continue;
        }
        const raw = provider.read(relativePath);
        if (raw === undefined) continue;
        const content = redactNote(raw);
        const parsed = extension === '.md'
          ? parseMarkdownDocument(content, relativePath)
          : parseCanvasDocument(content, relativePath);
        documents.push({ path: relativePath, modifiedAt, parsed });
      } catch {
        errors.push(`Dosya indekslenemedi: ${relativePath}`);
      }
    }
  }
  visit('');
  return { documents, errors };
}

function redactNote(text: string): string {
  return text
    .replace(/\bAIza[0-9A-Za-z_-]{25,}\b|\bsk-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED]')
    .replace(/\b(?:api[_-]?key|secret|token|password|passwd|pwd|access[_-]?token|binance[_-]?(?:key|secret))\s*[:=]\s*["']?[^"'\s`]+/gi, '[REDACTED]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED]');
}

export class ObsidianVaultService {
  private graph: VaultGraph = emptyGraph();
  private activeRoot?: string;
  private watcher?: fs.FSWatcher;
  private timer?: ReturnType<typeof setTimeout>;
  private watchRequested = false;
  private events: SyncEvent[] = [];
  private lastSyncAt?: string;
  private errors: string[] = [];
  private fileCount = 0;
  private settings = {
    enabled: process.env.EDITH_OBSIDIAN_ENABLED !== 'false',
    mode: process.env.EDITH_OBSIDIAN_MODE === 'read_only' ? 'read_only' : 'read_write_safe',
    syncEnabled: process.env.EDITH_OBSIDIAN_AUTOSYNC !== 'false',
    watchEnabled: process.env.EDITH_KNOWLEDGE_GRAPH_AUTOSYNC !== 'false',
    debounceMs: 250,
  };

  constructor(private readonly providerConfig: ObsidianProviderConfigService = obsidianProviderConfigService) {}

  private currentProvider(): KnowledgeVaultProvider | undefined {
    const provider = this.settings.enabled ? this.providerConfig.provider() : undefined;
    if (provider?.root !== this.activeRoot) {
      this.closeWatcher();
      this.activeRoot = provider?.root;
      this.graph = emptyGraph();
      this.events = [];
      this.errors = [];
      this.lastSyncAt = undefined;
      this.fileCount = 0;
      if (provider) {
        this.scan(provider);
        this.watch(provider);
      }
    }
    return provider;
  }

  private scan(provider: KnowledgeVaultProvider) {
    const { documents, errors } = listDocuments(provider);
    const timestamp = new Date().toISOString();
    this.graph = buildVaultGraph(documents, timestamp);
    this.fileCount = documents.length;
    this.errors = errors;
    this.lastSyncAt = timestamp;
    this.record('reindex', '', errors.length ? 'error' : 'success', `${documents.length} dosya indekslendi.`);
  }

  private record(action: SyncEvent['action'], file: string, status: SyncEvent['status'], message: string) {
    this.events.unshift({ id: randomUUID(), action, path: file, status, message, createdAt: new Date().toISOString() });
    this.events = this.events.slice(0, 20);
  }

  private watch(provider: KnowledgeVaultProvider) {
    if (this.watcher || !this.watchRequested || !this.settings.watchEnabled || !this.settings.syncEnabled) return;
    try {
      this.watcher = fs.watch(provider.root, { recursive: true, persistent: false }, (_event, filename) => {
        if (filename?.split(/[\\/]/).some(part => part.startsWith('.') || part === 'node_modules')) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.reindex(), this.settings.debounceMs);
        this.timer.unref();
      });
      this.watcher.on('error', () => {
        this.closeWatcher();
        this.record('reindex', '', 'error', 'Kasa izleyicisi durdu.');
      });
    } catch {
      this.record('reindex', '', 'error', 'Kasa izleyicisi başlatılamadı.');
    }
  }

  private closeWatcher() {
    this.watcher?.close();
    this.watcher = undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  startWatcher() {
    this.watchRequested = true;
    const provider = this.currentProvider();
    if (provider) this.watch(provider);
  }

  stopWatcher() {
    this.watchRequested = false;
    this.closeWatcher();
  }

  revokeVaultSelection() {
    this.providerConfig.revoke();
    return this.status();
  }

  getSettings() {
    return { ...this.settings, vaultPath: this.currentProvider()?.root ?? '' };
  }

  updateSettings(input: Partial<typeof this.settings>) {
    for (const key of ['enabled', 'watchEnabled', 'syncEnabled'] as const) {
      if (typeof input[key] === 'boolean') this.settings[key] = input[key];
    }
    if (input.mode === 'read_only' || input.mode === 'read_write_safe' || input.mode === 'write_safe') this.settings.mode = input.mode;
    if (typeof input.debounceMs === 'number' && Number.isFinite(input.debounceMs)) this.settings.debounceMs = Math.max(50, input.debounceMs);
    this.closeWatcher();
    this.startWatcher();
    return this.getSettings();
  }

  status() {
    const active = this.currentProvider();
    const provider = this.providerConfig.status();
    const indexedFolders = this.graph.nodes.filter(node => node.type === 'Folder').map(node => node.path ?? node.title);
    const connectionStatus = !this.settings.enabled ? 'disabled'
      : !provider.configured ? 'configuration_required'
      : !active ? 'read_failed'
      : this.errors.length ? 'partial' : 'synced';
    return {
      provider, settings: { ...this.settings, vaultPath: active?.root ?? '' }, connectionStatus,
      mode: this.settings.mode, obsidianEnabled: this.settings.enabled,
      vaultPathConfigured: provider.configured, vaultFound: provider.available, readable: provider.readable,
      writable: provider.writable && this.settings.mode !== 'read_only', vaultExists: provider.available,
      obsidianConfigExists: Boolean(active && fs.existsSync(path.join(active.root, '.obsidian'))),
      watcherActive: Boolean(this.watcher), lastSyncAt: this.lastSyncAt, lastError: this.errors[0],
      indexedNotes: this.fileCount, nodeCount: this.graph.nodes.length, edgeCount: this.graph.relationships.length,
      chunks: this.graph.chunks.length, recentEvents: this.events, indexedFolders,
      folders: indexedFolders.map(name => ({ name, exists: true })),
    };
  }

  reindex() {
    const previousRoot = this.activeRoot;
    const provider = this.currentProvider();
    if (!provider) return { success: false, indexed: 0, errors: ['Obsidian kasasına erişilemiyor.'], status: this.status() };
    if (previousRoot === provider.root) this.scan(provider);
    return { success: this.errors.length === 0, indexed: this.fileCount, errors: this.errors, status: this.status() };
  }

  snapshot(filters: GraphFilters = {}) {
    this.currentProvider();
    const query = filters.query?.trim().toLowerCase();
    const nodes = this.graph.nodes.filter(node =>
      (!filters.nodeType || node.type === filters.nodeType)
      && (!filters.source || node.source === filters.source)
      && (!filters.tag || node.tags.includes(filters.tag))
      && (!filters.folder || node.folder === filters.folder)
      && (!query || [node.title, node.path, ...node.aliases, ...node.tags].join(' ').toLowerCase().includes(query))
    ).slice(0, filters.limit ?? 500);
    const ids = new Set(nodes.map(node => node.id));
    const relationships = this.graph.relationships.filter(edge =>
      ids.has(edge.from) && ids.has(edge.to) && (!filters.relationshipType || edge.type === filters.relationshipType)
    );
    return {
      generatedAt: this.lastSyncAt, nodes, relationships, sources: { obsidian: nodes.length }, recommendations: [],
      metrics: [{ label: 'Nodes', value: nodes.length }, { label: 'Relationships', value: relationships.length },
        { label: 'Chunks', value: this.graph.chunks.length }],
    };
  }

  findNode(id: string) {
    this.currentProvider();
    return this.graph.nodes.find(node => node.id === id);
  }

  search(query: string, limit = 25) {
    this.currentProvider();
    const tokens = new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
    const nodes = this.snapshot({ query, limit }).nodes;
    const results = this.graph.chunks.map(chunk => {
      const words = new Set(chunk.content.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
      const score = [...tokens].filter(token => words.has(token)).length;
      return { chunk, score };
    }).filter(result => result.score > 0).sort((a, b) => b.score - a.score).slice(0, limit)
      .map(result => ({ ...result, node: this.graph.nodes.find(node => node.id === result.chunk.nodeId) }));
    return { nodes, retrieval: { query, embeddingStatus: 'embedding_provider_required', retrievalMode: 'lexical', results } };
  }

  writeCryptoLearningNote(input: { title?: string; symbol?: string; lesson: string; observations?: string[] }) {
    const title = (input.title?.trim() || `${new Date().toISOString().slice(0, 10)} - Crypto Market Learning`).replace(/[\r\n]/g, ' ');
    const block = [
      `# ${title}`, '[[Crypto Index]]', input.symbol && `Symbol: ${input.symbol}`,
      `## Lesson\n${input.lesson}`, ...(input.observations ?? []).map(observation => `- ${observation}`),
    ].filter(Boolean).join('\n\n');
    return this.writeCryptoNote('Trading/Crypto Market Learning', title, block, 'crypto-learning', true);
  }

  writeTradingNote(title: string, body: string) {
    return this.writeCryptoNote('Trading', title, `# ${title}\n\n[[Crypto Index]]\n\n${body}`, 'trading');
  }

  writeCryptoMetadataNote(input: { enabled: boolean; title: string; summary: string; facts?: string[] }) {
    if (!input.enabled) return { exported: false, action: 'skipped', errorCode: 'OBSIDIAN_DISABLED' };
    const body = [
      `# ${input.title}`, '[[Crypto Index]]', input.summary, '## Facts',
      ...(input.facts ?? []).map(fact => `- ${fact}`),
    ].join('\n\n');
    return this.writeCryptoNote('Trading/Crypto Metadata', input.title, body, 'crypto-metadata');
  }

  private writeCryptoNote(folder: string, title: string, block: string, tag: string, append = false) {
    const provider = this.currentProvider();
    if (!provider || this.settings.mode === 'read_only') return { exported: false, action: 'skipped', errorCode: 'WRITE_DISABLED' };
    const safeTitle = redactNote(title).replace(/[\r\n]/g, ' ');
    const slug = slugifyKnowledgeId(safeTitle);
    const filename = append ? slug : `${randomUUID()}-${slug}`;
    const notePath = `${folder}/${filename}.md`;
    const safeBlock = redactNote(block);
    try {
      const existing = provider.read(notePath);
      const prefix = existing ?? serializeFrontmatter({ title: safeTitle, type: 'Trade', tags: [tag] });
      provider.write(notePath, `${prefix.trimEnd()}\n\n${safeBlock}\n`);
      this.scan(provider);
      this.record('write', notePath, 'success', 'Kripto öğrenme notu kaydedildi.');
      const redacted = block !== safeBlock;
      return { exported: true, action: existing === undefined ? 'created' : 'appended', notePath,
        errorCode: redacted ? 'SECRET_DETECTED' : 'EXPORT_SUCCESS', redacted };
    } catch {
      this.record('write', notePath, 'error', 'Kripto öğrenme notu kaydedilemedi.');
      return { exported: false, action: 'skipped', errorCode: 'WRITE_FAILED' };
    }
  }
}

export const obsidianVaultService = new ObsidianVaultService();
