import React from 'react';
import { Activity, Play, RefreshCw, Square } from 'lucide-react';
import { ownerMutationFetch } from '../../edith/ownerMutationClient';

interface CryptoStatus {
  healthy: boolean;
  error?: string;
  runtime?: {
    observerRunning: boolean;
    state: string;
    mode: string;
    watchedSymbols: string[];
    currentSymbol?: string;
    lastObservationAt?: string;
    lastStartedAt?: string;
    lastStoppedAt?: string;
  };
  health?: { binanceMarketData?: string };
}

interface Observation {
  id?: string | number;
  symbol?: string;
  timestamp?: string;
  technical_summary?: string;
  learning_note?: string;
}

function formatTime(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('tr-TR');
}

export function CryptoView({ authenticated }: { authenticated: boolean }) {
  const [status, setStatus] = React.useState<CryptoStatus>();
  const [observations, setObservations] = React.useState<Observation[]>([]);
  const [vault, setVault] = React.useState<{ indexedNotes: number; connectionStatus: string }>();
  const [command, setCommand] = React.useState<'start' | 'stop'>();
  const [error, setError] = React.useState('');
  const [loadError, setLoadError] = React.useState('');
  const [revision, setRevision] = React.useState(0);
  React.useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const read = async (path: string) => {
      const response = await fetch(path, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error('Servis yanıt vermedi.');
      return response.json();
    };
    const load = async () => {
      try {
        const [serviceResult, vaultResult] = await Promise.allSettled([
          read('/api/edith/crypto/status'), read('/api/obsidian/status'),
        ]);
        if (controller.signal.aborted) return;
        const service: CryptoStatus | undefined = serviceResult.status === 'fulfilled' ? serviceResult.value.status : undefined;
        setStatus(service);
        setVault(vaultResult.status === 'fulfilled' ? vaultResult.value.status : undefined);
        if (typeof service?.healthy !== 'boolean') throw new Error('Kripto servisinin durumu okunamadı.');
        setLoadError('');
        if (service.healthy) {
          const result = await read('/api/observations?limit=12');
          if (!Array.isArray(result.observations)) throw new Error('Piyasa gözlemleri alınamadı.');
          if (!controller.signal.aborted) setObservations(result.observations);
        } else {
          setObservations([]);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setObservations([]);
          setLoadError(cause instanceof Error ? cause.message : 'Gözlemciye ulaşılamadı.');
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(load, 10000);
      }
    };
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [revision]);

  async function runCommand(action: 'start' | 'stop') {
    setCommand(action);
    setError('');
    try {
      const response = await ownerMutationFetch(`/api/edith/crypto/${action}`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok || !data.success || data.status?.error) {
        throw new Error(data.safeMessage || data.status?.error || 'Gözlemci komutu tamamlanamadı.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Gözlemci komutu tamamlanamadı.');
    } finally {
      setCommand(undefined);
      setRevision(value => value + 1);
    }
  }

  const runtime = status?.runtime;
  const running = Boolean(runtime?.observerRunning);
  const fields = [
    ['Servis', status ? status.healthy ? 'Çevrimiçi' : 'Çevrimdışı' : '—'],
    ['Gözlemci', runtime?.state ?? '—'],
    ['Çalışma modu', runtime?.mode ?? '—'],
    ['Binance piyasa verisi', status?.health?.binanceMarketData ?? '—'],
    ['Güncel parite', runtime?.currentSymbol ?? '—'],
    ['Son gözlem', formatTime(runtime?.lastObservationAt)],
    ['Başlama zamanı', formatTime(runtime?.lastStartedAt)],
    ['Durdurulma zamanı', formatTime(runtime?.lastStoppedAt)],
  ];
  return <main className="mx-auto grid max-w-screen-xl gap-3 p-3 sm:p-5">
    <section className="rounded border border-white/10 bg-[#101419] p-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-lg font-semibold"><Activity size={19} className="text-sky-300" /> Crypto Market Observer</h1>
        <div className="flex flex-wrap gap-2">
          <button className="control inline-flex items-center gap-2" disabled={!authenticated || Boolean(command) || running}
            onClick={() => void runCommand('start')}><Play size={14} /> Gözlemciyi başlat</button>
          <button className="control inline-flex items-center gap-2" disabled={!authenticated || Boolean(command) || !running}
            onClick={() => void runCommand('stop')}><Square size={14} /> Durdur</button>
          <button className="control inline-flex items-center gap-2" onClick={() => setRevision(value => value + 1)}><RefreshCw size={14} /> Yenile</button>
        </div>
      </header>
      {!authenticated && <p className="mt-3 text-sm text-slate-400">Gözlemciyi başlatmak veya durdurmak için yönetici girişi yapın.</p>}
      {(error || loadError || status?.error) && <p className="mt-3 break-words text-sm text-amber-300" role="status">{error || loadError || status?.error}</p>}
      <dl className="mt-4 grid gap-px border border-white/10 bg-white/10 sm:grid-cols-2 lg:grid-cols-4">
        {fields.map(([label, value]) => <div key={label} className="bg-[#101419] p-3">
          <dt className="text-xs text-slate-400">{label}</dt><dd className="mt-1 font-mono text-sm">{value}</dd>
        </div>)}
      </dl>
      {!!runtime?.watchedSymbols?.length && <p className="mt-3 text-sm text-slate-300">İzlenen pariteler · {runtime.watchedSymbols.join(', ')}</p>}
    </section>
    <section className="rounded border border-white/10 bg-[#101419] p-4">
      <h2 className="font-semibold">Son piyasa gözlemleri</h2>
      {observations.length ? <ul className="mt-3 divide-y divide-white/10">
        {observations.map((item, index) => <li key={item.id ?? index} className="flex flex-wrap gap-3 py-2 text-sm">
          <time className="text-slate-400">{formatTime(item.timestamp)}</time><strong>{item.symbol}</strong><span>{item.technical_summary || item.learning_note}</span>
        </li>)}
      </ul> : <p className="mt-2 text-sm text-slate-400">Gösterilecek gözlem yok.</p>}
    </section>
    <a className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/10 bg-[#101419] p-4 hover:border-sky-400/50" href="#obsidian">
      <span className="font-semibold">Obsidian kasası</span>
      <span className="text-sm text-sky-300">{vault ? `${vault.connectionStatus} · ${vault.indexedNotes} not` : 'Kasa durumunu görüntüle'} →</span>
    </a>
  </main>;
}
