import { parseObsidianProviderPublicStatusV1, type ObsidianProviderPublicStatusV1 } from './contracts';
import { ownerMutationFetch } from './ownerMutationClient';

export type ObsidianProviderAction = 'activate' | 'change' | 'revoke';

export async function fetchObsidianProviderStatus(signal?: AbortSignal): Promise<ObsidianProviderPublicStatusV1> {
  const response = await fetch('/api/edith/obsidian/provider/status', { signal, cache: 'no-store' });
  if (!response.ok) throw new Error(response.status === 401 ? 'Yönetici oturumu gerekli.' : 'Kasa durumu okunamadı.');
  const parsed = parseObsidianProviderPublicStatusV1((await response.json()).status);
  if (!parsed.success) throw new Error('Kasa durumunun biçimi doğrulanamadı.');
  return parsed.value;
}

export async function updateObsidianProvider(action: ObsidianProviderAction): Promise<void> {
  const response = await ownerMutationFetch(`/api/edith/obsidian/provider/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': `obsidian.${action}.${crypto.randomUUID()}` },
    body: '{}',
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error('Yönetici oturumu gerekli.');
    throw new Error(action === 'revoke' ? 'Kasa erişimi kaldırılamadı.' :
      'Kasa bağlanamadı. Sunucudaki OBSIDIAN_VAULT_PATH ayarını ve klasör erişimini kontrol edin.');
  }
}
