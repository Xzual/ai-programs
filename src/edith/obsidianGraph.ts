import { createHash } from 'node:crypto';
import { posix as path } from 'node:path';
import type { ParsedObsidianDocument } from './obsidianParser';

export interface VaultDocument {
  path: string;
  modifiedAt: string;
  parsed?: ParsedObsidianDocument;
}

export interface VaultGraphNode {
  id: string;
  title: string;
  type: string;
  path?: string;
  folder?: string;
  source: 'obsidian';
  tags: string[];
  aliases: string[];
  importance: number;
  recentActivityAt: string;
  properties: Record<string, unknown>;
  summary?: string;
}

export interface VaultGraphRelationship {
  id: string;
  from: string;
  to: string;
  type: string;
  strength: number;
  source: 'obsidian';
  evidence: string;
  updatedAt: string;
}

export interface VaultChunk {
  id: string;
  nodeId: string;
  notePath: string;
  content: string;
  ordinal: number;
  embeddingStatus: 'embedding_provider_required';
}

export interface VaultGraph {
  nodes: VaultGraphNode[];
  relationships: VaultGraphRelationship[];
  chunks: VaultChunk[];
}

function lexicalChunks(body: string): string[] {
  const chunks: string[] = [];
  let text = body.replace(/\r\n/g, '\n').trim();
  const size = 1200;
  while (text.length > size) {
    const window = text.slice(0, size);
    const paragraph = window.lastIndexOf('\n\n');
    const word = Math.max(window.lastIndexOf(' '), window.lastIndexOf('\n'));
    const end = paragraph >= size / 2 ? paragraph : word >= size / 2 ? word : size;
    chunks.push(text.slice(0, end).trimEnd());
    text = text.slice(end).trimStart();
  }
  if (text) chunks.push(text);
  return chunks;
}

function lookupKey(value: string): string {
  return value.normalize('NFC').toLowerCase();
}

function addLookup(index: Map<string, Set<VaultGraphNode>>, key: string, node: VaultGraphNode) {
  const normalized = lookupKey(key);
  const candidates = index.get(normalized) ?? new Set<VaultGraphNode>();
  candidates.add(node);
  index.set(normalized, candidates);
}

function noteImportance(parsed: ParsedObsidianDocument) {
  const base = parsed.nodeType === 'Project' ? 0.78
    : ['Person', 'Organization'].includes(parsed.nodeType) ? 0.68 : 0.5;
  return Math.min(1, base + parsed.wikilinks.length * 0.025 + parsed.tags.length * 0.015);
}

const vaultId = 'vault:obsidian';
const projectSections = new Map([
  ['partners', 'Note'], ['activities', 'Note'], ['budget', 'Note'], ['meetings', 'Note'],
  ['emails', 'Note'], ['tasks', 'Task'], ['documents', 'File'],
]);

export function buildVaultGraph(documents: VaultDocument[], indexedAt: string): VaultGraph {
  const nodes = new Map<string, VaultGraphNode>();
  const relationships = new Map<string, VaultGraphRelationship>();
  const chunks: VaultChunk[] = [];
  const pathIndex = new Map<string, Set<VaultGraphNode>>();
  const nameIndex = new Map<string, Set<VaultGraphNode>>();
  const documentNodes = new Map<VaultDocument, VaultGraphNode>();

  function addNode(id: string, title: string, type: string, details: Partial<VaultGraphNode> = {}) {
    const existing = nodes.get(id);
    if (existing) return existing;
    const node: VaultGraphNode = {
      id, title, type, source: 'obsidian', recentActivityAt: indexedAt,
      tags: [], aliases: [], importance: 0.5, properties: {}, ...details,
    };
    nodes.set(id, node);
    return node;
  }

  function connect(from: string, to: string, type: string, evidence: string, strength = 0.65) {
    const id = 'edge:' + createHash('sha256').update(JSON.stringify([from, to, type])).digest('hex');
    if (!relationships.has(id)) {
      relationships.set(id, { id, from, to, type, evidence, strength, source: 'obsidian', updatedAt: indexedAt });
    }
  }

  addNode(vaultId, 'Obsidian Vault', 'Vault', { importance: 0.92 });
  for (const document of documents) {
    const { parsed, modifiedAt } = document;
    const filePath = document.path.replace(/\\/g, '/');
    const parts = filePath.split('/');
    const filename = parts.pop()!;
    const folder = parts.join('/');
    const title = parsed?.title || filename;
    const tags = [...new Set((parsed?.tags ?? []).map(tag => tag.replace(/^#/, '').trim()).filter(Boolean))];
    if (parsed?.properties.canvas && !tags.includes('canvas')) tags.push('canvas');
    const node = addNode('file:' + filePath, title, parsed?.nodeType ?? 'File', {
      path: filePath, folder, tags, aliases: parsed?.aliases ?? [],
      recentActivityAt: modifiedAt, importance: parsed ? noteImportance(parsed) : 0.35,
      properties: parsed?.properties ?? { attachment: true, extension: path.extname(filename) },
      summary: parsed?.body.trim().slice(0, 240),
    });
    documentNodes.set(document, node);
    addLookup(pathIndex, filePath, node);
    for (const name of [filename, filename.replace(/\.(md|canvas)$/i, ''), title, ...node.aliases]) {
      addLookup(nameIndex, name, node);
    }
    let parent = vaultId;
    let folderPath = '';
    for (const part of parts) {
      folderPath = folderPath ? folderPath + '/' + part : part;
      const parentPath = path.dirname(folderPath);
      const folderNode = addNode('folder:' + folderPath, folderPath, 'Folder', {
        path: folderPath, folder: parentPath === '.' ? '' : parentPath,
      });
      connect(folderNode.id, parent, 'inside_folder', folderPath);
      parent = folderNode.id;
    }
    if (parsed?.nodeType === 'Project') {
      for (const match of parsed.body.matchAll(/^#{1,6}[ \t]+(.+)$/gm)) {
        const heading = match[1].trim().replace(/#+$/, '').trimEnd();
        const type = projectSections.get(heading.toLowerCase());
        if (!type) continue;
        const section = addNode('section:' + JSON.stringify([filePath, heading]), title + ' ' + heading, type, {
          folder, recentActivityAt: modifiedAt, properties: { projectSection: heading },
        });
        connect(node.id, section.id, 'belongsTo', filePath + '#' + heading);
      }
    }
    connect(node.id, parent, 'inside_folder', filePath);
    for (const tag of tags) {
      const tagNode = addNode('tag:' + lookupKey(tag), '#' + tag, 'Tag', { tags: [tag] });
      connect(node.id, tagNode.id, 'tagged_with', '#' + tag);
    }
    if (parsed) {
      for (const [ordinal, content] of lexicalChunks(parsed.body).entries()) {
        const hash = createHash('sha256').update(content).digest('hex').slice(0, 12);
        chunks.push({ id: `chunk:${node.id}:${ordinal}:${hash}`, nodeId: node.id,
          notePath: filePath, content, ordinal, embeddingStatus: 'embedding_provider_required' });
      }
    }
  }

  function resolveLink(raw: string, source: VaultGraphNode, attachment = false): VaultGraphNode | undefined {
    const target = raw.split(/[|#]/, 1)[0].trim().replace(/^<|>$/g, '').replace(/\\/g, '/');
    if (!target || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(target)) return;
    const folder = source.folder ?? '';
    const relative = /^\.\.?\//.test(target);
    const explicitPath = relative || target.includes('/');
    const localPath = path.join(folder, target);
    const vaultPath = target.replace(/^\/+/, '');
    const candidates = relative ? [localPath] : explicitPath ? [vaultPath, localPath] : [localPath, vaultPath];
    for (const candidate of candidates) {
      for (const suffix of ['', '.md', '.canvas']) {
        const fullPath = candidate + suffix;
        const exact = nodes.get('file:' + fullPath);
        if (exact) return exact;
        const matches = pathIndex.get(lookupKey(fullPath));
        if (matches?.size === 1) return matches.values().next().value;
      }
    }
    if (!explicitPath) {
      const matches = nameIndex.get(lookupKey(target));
      if (matches?.size === 1) return matches.values().next().value;
      const local = [...(matches ?? [])].filter(node => node.folder === folder);
      if (local.length === 1) return local[0];
    }
    const unresolved = relative ? localPath : vaultPath;
    const isFile = attachment || Boolean(path.extname(unresolved) && !/\.(?:md|canvas)$/i.test(unresolved));
    return addNode('unresolved:' + unresolved, unresolved, isFile ? 'File' : 'Note', {
      importance: 0.25, properties: { unresolved: true },
    });
  }

  for (const [document, node] of documentNodes) {
    const parsed = document.parsed;
    if (!parsed) continue;
    for (const relation of parsed.relationships) {
      const target = resolveLink(relation.targetTitle, node);
      const source = relation.sourceTitle ? resolveLink(relation.sourceTitle, node) : node;
      if (target && source) connect(source.id, target.id, relation.type, relation.evidence, 0.72);
    }
    for (const link of parsed.wikilinks) {
      const target = resolveLink(link, node);
      if (target) connect(node.id, target.id, 'references', `[[${link}]]`, 0.72);
    }
    for (const attachment of parsed.attachments) {
      let link = attachment;
      try { link = decodeURIComponent(attachment); } catch { /* A literal percent is valid in a filename. */ }
      const target = resolveLink(link, node, true);
      if (target) connect(node.id, target.id, 'embeds', attachment);
    }
  }
  return { nodes: [...nodes.values()], relationships: [...relationships.values()], chunks };
}
