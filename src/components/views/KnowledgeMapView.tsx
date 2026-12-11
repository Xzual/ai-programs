import React from 'react';
import { FileText, Folder, Network, RefreshCw, Tag } from 'lucide-react';
import { ownerMutationFetch } from '../../edith/ownerMutationClient';

interface GraphNode {
  id: string;
  title: string;
  type: string;
  tags: string[];
  path?: string;
  folder?: string;
  summary?: string;
}
interface GraphEdge { id: string; from: string; to: string; type: string }
interface VaultGraph { nodes: GraphNode[]; relationships: GraphEdge[] }
interface VaultStatus { connectionStatus: string; indexedNotes: number; lastSyncAt?: string }

const icons = { Folder, Tag, Vault: Network } as const;

function GraphCanvas({ graph, selected, select }: {
  graph: VaultGraph; selected: GraphNode; select: (id: string) => void;
}) {
  const connected = graph.relationships.filter(edge => edge.from === selected.id || edge.to === selected.id);
  const peers = new Set(connected.map(edge => edge.from === selected.id ? edge.to : edge.from));
  const visible = [selected, ...graph.nodes.filter(node => peers.has(node.id) && node.id !== selected.id)];
  if (visible.length === 1) visible.push(...graph.nodes.filter(node => node.id !== selected.id));
  const nodes = visible.slice(0, 11);
  const positioned = nodes.map((node, index) => {
    if (index === 0) return { node, x: 50, y: 50 };
    const angle = (index - 1) / (nodes.length - 1) * 2 * Math.PI - Math.PI / 2;
    return { node, x: 50 + 36 * Math.cos(angle), y: 47 + 34 * Math.sin(angle) };
  });
  const byId = new Map(positioned.map(item => [item.node.id, item]));
  return <div className="relative min-h-[27rem] overflow-hidden bg-[radial-gradient(ellipse_at_center,#132a3b,#0d131d_75%)]" aria-label="Not bağlantıları">
    <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
      {graph.relationships.map(edge => {
        const from = byId.get(edge.from);
        const to = byId.get(edge.to);
        return from && to ? <line key={edge.id} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="#528bad" strokeWidth=".28" /> : null;
      })}
    </svg>
    {positioned.map(({ node, x, y }) => {
      const Icon = icons[node.type as keyof typeof icons] ?? FileText;
      return <button key={node.id} onClick={() => select(node.id)} title={node.title} aria-label={node.title} aria-pressed={node.id === selected.id}
        className="absolute grid size-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-sky-400/30 bg-[#131d2a] text-sky-200 aria-pressed:border-sky-300 aria-pressed:bg-sky-950 aria-pressed:shadow-[0_0_18px_#38bdf84d]"
        style={{ left: `${x}%`, top: `${y}%` }}>
        <Icon size={15} />
        <span className="absolute left-1/2 top-full mt-1 max-w-20 -translate-x-1/2 truncate text-xs text-slate-200 sm:max-w-32">{node.title}</span>
      </button>;
    })}
  </div>;
}

export function KnowledgeMapView({ authenticated }: { authenticated: boolean }) {
  const [query, setQuery] = React.useState('');
  const [type, setType] = React.useState('');
  const [graph, setGraph] = React.useState<VaultGraph>({ nodes: [], relationships: [] });
  const [status, setStatus] = React.useState<VaultStatus>();
  const [selectedId, setSelectedId] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [syncError, setSyncError] = React.useState('');
  const [revision, setRevision] = React.useState(0);

  React.useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      const params = new URLSearchParams({ limit: '1000', query, nodeType: type });
      try {
        const [graphResponse, statusResponse] = await Promise.all([
          fetch(`/api/knowledge/graph?${params}`, { signal: controller.signal, cache: 'no-store' }),
          fetch('/api/knowledge/status', { signal: controller.signal, cache: 'no-store' }),
        ]);
        if (graphResponse.status === 401 || statusResponse.status === 401) throw new Error('Notları görüntülemek için yönetici girişi yapın.');
        if (!graphResponse.ok || !statusResponse.ok) throw new Error('Obsidian verileri alınamadı.');
        const [{ graph: result }, { status: current }] = await Promise.all([graphResponse.json(), statusResponse.json()]);
        if (!Array.isArray(result?.nodes) || !Array.isArray(result?.relationships) || !current) throw new Error('Kasa yanıtı okunamadı.');
        if (!controller.signal.aborted) { setGraph(result); setStatus(current); setError(''); }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Obsidian verileri alınamadı.');
          setGraph({ nodes: [], relationships: [] });
          setStatus(undefined);
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(load, 10000);
      }
    };
    timer = setTimeout(load, 180);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, type, revision]);

  async function syncVault() {
    setBusy(true);
    setSyncError('');
    try {
      const response = await ownerMutationFetch('/api/knowledge/sync', { method: 'POST' });
      if (!response.ok) throw new Error('Kasa dizini yenilenemedi. Kasa bağlantısını kontrol edin.');
      setRevision(value => value + 1);
    } catch (cause) {
      setSyncError(cause instanceof Error ? cause.message : 'Kasa dizini yenilenemedi.');
    } finally { setBusy(false); }
  }

  const selected = graph.nodes.find(node => node.id === selectedId) ?? graph.nodes.find(node => node.type === 'Vault') ?? graph.nodes[0];
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const connections = selected ? graph.relationships.filter(edge => edge.from === selected.id || edge.to === selected.id) : [];
  const types = [...new Set([...graph.nodes.map(node => node.type), type].filter(Boolean))].sort();
  return <section aria-labelledby="graph-title" className="overflow-hidden rounded border border-white/10 bg-[#101419]">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-4">
      <div><h2 id="graph-title" className="font-semibold">Bağlantı haritası</h2>
        {status && <p className="mt-1 text-xs text-slate-400">{status.indexedNotes} not · {graph.relationships.length} bağlantı{status.lastSyncAt && ` · Son tarama ${new Date(status.lastSyncAt).toLocaleString('tr-TR')}`}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <input type="search" className="control w-44" aria-label="Kasada ara" placeholder="Kasada ara…" value={query} onChange={event => setQuery(event.target.value)} />
        <select className="control" aria-label="Düğüm türü" value={type} onChange={event => setType(event.target.value)}>
          <option value="">Tüm türler</option>{types.map(value => <option key={value}>{value}</option>)}
        </select>
        <button className="control inline-flex items-center gap-2" disabled={!authenticated || busy} onClick={() => void syncVault()}><RefreshCw size={14} /> {busy ? 'Taranıyor…' : 'Yeniden tara'}</button>
      </div>
    </header>
    {(error || syncError) && <p role="alert" className="p-3 text-sm text-amber-300">{error || syncError}</p>}
    {selected ? <div className="grid gap-px bg-white/10 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <GraphCanvas graph={graph} selected={selected} select={setSelectedId} />
      <aside className="min-w-0 space-y-3 bg-[#101419] p-4 text-sm">
        <label className="grid gap-1 text-xs text-slate-400">Düğüm
          <select aria-label="Düğüm" className="control w-full" value={selected.id} onChange={event => setSelectedId(event.target.value)}>{graph.nodes.map(node => <option key={node.id} value={node.id}>{node.title}</option>)}</select>
        </label>
        <h3 className="break-words font-semibold">{selected.title}</h3>
        <p className="break-words text-xs text-slate-400">{[selected.type, selected.path ?? selected.folder, ...(selected.tags ?? []).map(tag => '#' + tag)].filter(Boolean).join(' · ')}</p>
        {selected.summary && <p className="break-words text-slate-300">{selected.summary}</p>}
        <h4 className="text-xs font-semibold text-slate-400">Bağlı düğümler ({connections.length})</h4>
        <ul className="max-h-56 space-y-1 overflow-y-auto">{connections.map(edge => {
          const peer = byId.get(edge.from === selected.id ? edge.to : edge.from);
          return peer && <li key={edge.id}><button className="control flex w-full justify-between gap-2 text-left" onClick={() => setSelectedId(peer.id)}>
            <span className="truncate">{peer.title}</span><small className="text-slate-400">{edge.type}</small>
          </button></li>;
        })}</ul>
      </aside>
    </div> : !error && <p className="p-6 text-sm text-slate-400">{!status ? 'Harita yükleniyor…' : query || type ? 'Aramayla eşleşen not bulunamadı.' : 'Bağlı kasada dizine alınmış not yok.'}</p>}
  </section>;
}
