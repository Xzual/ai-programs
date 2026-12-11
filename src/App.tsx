import React from 'react';
import { CryptoExchangeTerminal } from './components/crypto/CryptoExchangeTerminal';
import { CryptoView } from './components/views/CryptoView';
import { ObsidianProviderPanel } from './components/settings/ObsidianProviderPanel';
import { KnowledgeMapView } from './components/views/KnowledgeMapView';
import { clearOwnerSessionMemory, primeOwnerSession, signInOwner, signOutOwner, type OwnerSession } from './edith/ownerMutationClient';

const pages = { crypto: 'Crypto AI', observer: 'Piyasa gözlemcisi', obsidian: 'Obsidian' };
type Page = keyof typeof pages;

function currentPage(): Page {
  const hash = window.location.hash.slice(1);
  if (hash === 'knowledge') return 'obsidian';
  return hash === 'obsidian' || hash === 'observer' ? hash : 'crypto';
}

export default function App() {
  const [page, setPage] = React.useState(currentPage);
  const [session, setSession] = React.useState<OwnerSession | null>(null);
  const authenticated = Boolean(session);
  const [showLogin, setShowLogin] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState('');
  const [vaultRevision, setVaultRevision] = React.useState(0);

  React.useEffect(() => {
    const navigate = () => setPage(currentPage());
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);

  React.useEffect(() => {
    let mounted = true;
    primeOwnerSession().then(session => {
      if (mounted) setSession(session);
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  React.useEffect(() => {
    if (!session?.expiresAt) return;
    const remaining = Date.parse(session.expiresAt) - Date.now();
    const timer = window.setTimeout(() => {
      clearOwnerSessionMemory();
      setSession(null);
    }, Math.max(0, remaining));
    return () => window.clearTimeout(timer);
  }, [session]);

  async function login(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const token = String(new FormData(form).get('token') ?? '');
    setError('');
    setPending(true);
    try {
      const current = await signInOwner(token.trim());
      form.reset();
      setSession(current);
      setShowLogin(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Oturum açılamadı.');
    } finally {
      setPending(false);
    }
  }

  async function logout() {
    setError('');
    setPending(true);
    try {
      await signOutOwner();
      setSession(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Oturum kapatılamadı.');
    } finally {
      setPending(false);
    }
  }

  return <>
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#101419] px-3 py-2 text-sm sm:px-5">
      <nav aria-label="Çalışma alanı" className="flex flex-wrap items-center gap-1">
        {Object.entries(pages).map(([id, label]) =>
          <a key={id} href={`#${id}`} aria-current={page === id ? 'page' : undefined}
            className="rounded px-3 py-2 font-medium text-slate-400 hover:text-white aria-[current=page]:bg-sky-400/10 aria-[current=page]:text-sky-300">
            {label}
          </a>)}
      </nav>
      <button className="control" disabled={pending} aria-expanded={authenticated ? undefined : showLogin}
        onClick={() => {
          if (authenticated) void logout();
          else {
            setError('');
            setShowLogin(!showLogin);
          }
        }}>
        {authenticated ? 'Oturumu kapat' : 'Yönetici girişi'}
      </button>
    </header>
    {showLogin && <form onSubmit={login} className="flex flex-wrap items-end gap-3 border-b border-white/10 bg-[#101419] px-5 py-3">
      <label className="grid gap-1 text-xs text-slate-300">Yönetici anahtarı (EDITH_OWNER_TOKEN)
        <input className="control" name="token" type="password" autoFocus required autoComplete="off" />
      </label>
      <button className="control" disabled={pending}>Oturum aç</button>
    </form>}
    {error && <p className="px-5 py-2 text-amber-300" role="alert">{error}</p>}
    {page === 'crypto' && <CryptoExchangeTerminal authenticated={authenticated} />}
    {page === 'observer' && <CryptoView authenticated={authenticated} />}
    {page === 'obsidian' && <main className="mx-auto grid max-w-screen-2xl gap-3 p-3 sm:p-5">
      <ObsidianProviderPanel authenticated={authenticated} onChange={() => setVaultRevision(value => value + 1)} />
      <KnowledgeMapView key={`${authenticated}-${vaultRevision}`} authenticated={authenticated} />
    </main>}
  </>;
}
