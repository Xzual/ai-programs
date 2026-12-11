import React from 'react';
import { BookOpenCheck, RefreshCw } from 'lucide-react';
import type { ObsidianProviderPublicStatusV1 } from '../../edith/contracts';
import { fetchObsidianProviderStatus, updateObsidianProvider, type ObsidianProviderAction } from '../../edith/obsidianProviderClient';

const reasonCopy: Record<ObsidianProviderPublicStatusV1['reasonCode'], string> = {
  VAULT_SELECTION_REQUIRED: 'Bir Obsidian kasası seçin.',
  VAULT_SELECTION_REVOKED: 'Kasa erişimi kaldırıldı.',
  VAULT_UNAVAILABLE: 'Yapılandırılmış kasaya erişilemiyor.',
  VAULT_READY: 'Kasa bağlı.',
  TEST_SANDBOX_REQUIRED: 'Test kasası yapılandırılmalı.',
  TEST_SANDBOX_READY: 'Test kasası bağlı.',
  CONFIG_INVALID: 'Kasa ayarlarını kontrol edin.',
};

export function ObsidianProviderPanel({ authenticated, onChange }: { authenticated: boolean; onChange: () => void }) {
  const [status, setStatus] = React.useState<ObsidianProviderPublicStatusV1>();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState('');
  const [confirmRevoke, setConfirmRevoke] = React.useState(false);
  const [revision, setRevision] = React.useState(0);
  React.useEffect(() => {
    setStatus(undefined);
    setError('');
    setConfirmRevoke(false);
    if (!authenticated) return;
    const controller = new AbortController();
    fetchObsidianProviderStatus(controller.signal).then(setStatus).catch(cause => {
      if (!controller.signal.aborted) setError(cause.message);
    });
    return () => controller.abort();
  }, [authenticated, revision]);

  async function update(action: ObsidianProviderAction) {
    setPending(true);
    setError('');
    try {
      await updateObsidianProvider(action);
      setConfirmRevoke(false);
      setRevision(value => value + 1);
      onChange();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Kasa ayarı güncellenemedi.');
    } finally {
      setPending(false);
    }
  }

  return <section className="rounded border border-white/10 bg-[#101419] p-4" data-testid="obsidian-provider-panel">
    <h1 className="flex items-center gap-2 text-lg font-semibold"><BookOpenCheck className="h-5 w-5 text-sky-300" /> Obsidian kasası</h1>
    <p className="mt-2 text-sm text-slate-400" aria-live="polite">
      {authenticated
        ? status ? reasonCopy[status.reasonCode] : error || 'Kasa durumu okunuyor…'
        : 'Kasa bağlantısını yönetmek için yönetici girişi yapın.'}
    </p>
    {status && <div className="mt-3 space-y-3 text-sm">
      <p className="text-slate-400">Kasa klasörünü sunucunun <code>.env</code> dosyasında <code>OBSIDIAN_VAULT_PATH</code> ile belirtin. Ayarı değiştirdikten sonra sunucuyu yeniden başlatın.</p>
      <div className="flex flex-wrap items-center gap-2">
        {status.provider !== 'sandbox_vault' && <button className="control" disabled={pending} onClick={() => void update(status.configured ? 'change' : 'activate')}>
          {status.configured ? 'Kasa ayarını uygula' : 'Yapılandırılmış kasayı bağla'}
        </button>}
        <button className="control inline-flex items-center gap-2" disabled={pending} onClick={() => setRevision(value => value + 1)}><RefreshCw size={14} /> Durumu yenile</button>
        {status.configured && status.provider !== 'sandbox_vault' && !confirmRevoke &&
          <button className="control" disabled={pending} onClick={() => setConfirmRevoke(true)}>Erişimi kaldır</button>}
      </div>
      {confirmRevoke && <div className="flex flex-wrap items-center gap-2 text-amber-200">
        Kasa bağlantısı kaldırılsın mı?
        <button className="control" disabled={pending} onClick={() => void update('revoke')}>Evet, kaldır</button>
        <button className="control" disabled={pending} onClick={() => setConfirmRevoke(false)}>Vazgeç</button>
      </div>}
    </div>}
    {error && status && <p className="mt-2 text-sm text-amber-300" role="alert">{error}</p>}
  </section>;
}
