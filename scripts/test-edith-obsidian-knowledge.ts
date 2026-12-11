import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ObsidianProviderConfigService } from '../src/edith/obsidianProviderService';
import { ObsidianVaultService } from '../src/edith/obsidianVaultService';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'obsidian-crypto-test-'));
const firstVault = path.join(root, 'İlk kasa');
const secondVault = path.join(root, 'İkinci kasa');
const env: NodeJS.ProcessEnv = { EDITH_TEST_MODE: 'true', EDITH_TEST_OBSIDIAN_SANDBOX_ROOT: firstVault };
const config = new ObsidianProviderConfigService({ env, appRoot: process.cwd() });
const vault = new ObsidianVaultService(config);

try {
  const trading = path.join(firstVault, 'Trading');
  fs.mkdirSync(trading, { recursive: true });
  fs.mkdirSync(secondVault);
  const bitcoin = path.join(trading, 'BTC.md');
  const markdown = '---\naliases: [Bitcoin]\ntags: [piyasa]\n---\n# BTC\nLikidite analizi #ölçüm\n![[grafik.png]]\n';
  fs.writeFileSync(bitcoin, markdown);
  fs.writeFileSync(path.join(trading, 'Günlük.md'), '[[Bitcoin]]\n');
  fs.writeFileSync(path.join(firstVault, 'grafik.png'), Buffer.from([0xff, 0x00]));
  fs.writeFileSync(path.join(firstVault, 'Piyasa.canvas'), JSON.stringify({
    nodes: [{ id: 'a', file: 'Trading/Günlük.md' }, { id: 'b', file: 'Trading/BTC.md' }],
    edges: [{ fromNode: 'a', toNode: 'b' }],
  }));
  assert.equal(vault.reindex().success, true);
  assert.equal(vault.status().indexedNotes, 4);
  const graph = vault.snapshot();
  const file = (filename: string) => graph.nodes.find(node => node.path === filename)!;
  const btc = file('Trading/BTC.md');
  const journal = file('Trading/Günlük.md');
  assert.deepEqual(btc.tags.sort(), ['piyasa', 'ölçüm'].sort());
  assert.equal(btc.type, 'Trade');
  assert.ok(graph.nodes.some(node => node.type === 'Vault'));
  assert.ok(graph.relationships.some(edge => edge.from === journal.id && edge.to === btc.id && edge.type === 'references'));
  assert.ok(graph.relationships.some(edge => edge.from === journal.id && edge.to === btc.id && edge.type === 'relatedTo'));
  assert.ok(graph.relationships.some(edge => edge.from === btc.id && edge.type === 'embeds' && edge.to === file('grafik.png').id));
  assert.ok(graph.relationships.some(edge => edge.from === btc.id && edge.type === 'inside_folder'));
  assert.ok(graph.relationships.some(edge => edge.from === btc.id && edge.type === 'tagged_with'));
  assert.equal(vault.search('likidite').retrieval.results[0].chunk.notePath, 'Trading/BTC.md');
  assert.equal(vault.snapshot({ folder: 'Trading', tag: 'piyasa' }).nodes[0].id, btc.id);
  assert.deepEqual(fs.readdirSync(firstVault).sort(), ['Piyasa.canvas', 'Trading', 'grafik.png'].sort());
  assert.equal(fs.readFileSync(bitcoin, 'utf8'), markdown);

  vault.updateSettings({ mode: 'read_only' });
  assert.equal(vault.writeCryptoLearningNote({ title: 'Test', lesson: 'blocked' }).exported, false);
  vault.updateSettings({ mode: 'read_write_safe' });
  const write = vault.writeCryptoLearningNote({ title: 'Test', lesson: 'Hatırlatma password=dont-write-this', symbol: 'BTC' });
  assert.equal(write.exported, true);
  assert.equal(write.redacted, true);
  const created = path.join(firstVault, write.notePath!);
  const before = fs.readFileSync(created, 'utf8');
  assert.ok(!before.includes('dont-write-this'));
  assert.equal(vault.writeCryptoLearningNote({ title: 'Test', lesson: 'Sonraki gözlem' }).action, 'appended');
  assert.ok(fs.readFileSync(created, 'utf8').startsWith(before.trimEnd()));
  assert.equal(fs.readFileSync(bitcoin, 'utf8'), markdown);
  const metadata = { title: 'Performans', summary: 'Yerel demo gözlemi', facts: ['BTC'] };
  assert.equal(vault.writeCryptoMetadataNote({ enabled: false, ...metadata }).exported, false);
  const exported = vault.writeCryptoMetadataNote({ enabled: true, ...metadata });
  assert.ok(exported.exported && exported.notePath?.startsWith('Trading/Crypto Metadata/'));
  assert.ok(vault.writeTradingNote('BTC', 'İşlem günlüğü').notePath?.startsWith('Trading/'));
  assert.equal(vault.search('dont-write-this').retrieval.results.length, 0);

  fs.renameSync(bitcoin, path.join(secondVault, 'Yeni.md'));
  assert.equal(vault.reindex().success, true);
  assert.equal(vault.findNode(btc.id), undefined);
  fs.symlinkSync(secondVault, path.join(firstVault, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(vault.reindex().success, false);
  assert.equal(vault.search('likidite').retrieval.results.length, 0);

  env.EDITH_TEST_OBSIDIAN_SANDBOX_ROOT = secondVault;
  assert.equal(vault.status().indexedNotes, 1);
  assert.equal(vault.findNode(journal.id), undefined);
  assert.equal(vault.search('likidite').retrieval.results[0].chunk.notePath, 'Yeni.md');
  delete env.EDITH_TEST_OBSIDIAN_SANDBOX_ROOT;
  assert.equal(vault.status().connectionStatus, 'configuration_required');
  assert.deepEqual(vault.snapshot().nodes, []);
  assert.equal(vault.reindex().success, false);
  console.log('Obsidian vault indexing, graph, search, crypto notes and vault isolation passed.');
} finally {
  vault.stopWatcher();
  fs.rmSync(root, { recursive: true, force: true });
}
