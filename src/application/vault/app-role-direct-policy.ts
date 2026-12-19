import type { VaultAccessControlGateway, VaultSession } from '@/domain/vault/contracts';
import { normalizeVaultError, VaultError } from '@/domain/vault/errors';

async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function planAppRoleDirectPolicy(mount: string, role: string, hcl: string) {
  const prefix = `vc-service-${(await digest(JSON.stringify([mount, role]))).slice(0, 24)}-`;
  const name = prefix + (await digest(hcl)).slice(0, 24);
  return { name, prefix, policy: `# Vault Console service account policy\n${hcl}` };
}

export async function ensureAppRolePolicy(
  gateway: VaultAccessControlGateway,
  session: VaultSession,
  direct: Awaited<ReturnType<typeof planAppRoleDirectPolicy>>,
  signal?: AbortSignal,
) {
  try {
    const current = await gateway.readPolicy(session, direct.name, signal);
    if (current.policy.trim() !== direct.policy.trim()) throw new VaultError('conflict');
  } catch (cause) {
    if (normalizeVaultError(cause).code !== 'not-found') throw cause;
    signal?.throwIfAborted();
    await gateway.writePolicy(session, { name: direct.name, policy: direct.policy }, signal);
  }
}
