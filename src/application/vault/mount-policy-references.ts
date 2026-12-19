import { parseManagedPolicyHcl } from '@/domain/access-control/managed-resources';
import { normalizeVaultPath } from '@/domain/access-control/policy-matcher';
import type { VaultAccessControlGateway, VaultSession } from '@/domain/vault/contracts';
import { normalizeVaultError } from '@/domain/vault/errors';
import { mapWithConcurrency } from '@/shared/async/map-with-concurrency';

/** Check whether a policy pattern can refer to this mount or any path below it. */
export function referencesMount(pattern: string, mount: string): boolean {
  const parts = normalizeVaultPath(pattern).split('/');
  const target = mount.split('/');
  for (const [index, segment] of target.entries()) {
    const part = parts[index];
    if (!part) return false;
    if (index === parts.length - 1 && part.endsWith('*')) return segment.startsWith(part.slice(0, -1));
    if (part !== '+' && part !== segment) return false;
  }
  return true;
}

export async function findMountPolicyReferences(
  gateway: VaultAccessControlGateway, session: VaultSession, mount: string, signal: AbortSignal,
) {
  const names = await gateway.listPolicies(session, signal);
  const results = await mapWithConcurrency(names.filter((name) => name !== 'root'), 4, async (name) => {
    signal.throwIfAborted();
    try {
      const { policy } = await gateway.readPolicy(session, name, signal);
      const rules = parseManagedPolicyHcl(policy);
      if (!rules || rules.some(({ pattern }) => pattern.includes('{{'))) return { name, incomplete: true };
      return { name, matches: rules.some(({ pattern }) => referencesMount(pattern, mount)) };
    } catch (cause) {
      const error = normalizeVaultError(cause);
      if (error.code !== 'authorization' && error.code !== 'not-found') throw error;
      return { name, incomplete: true };
    }
  });
  return {
    matches: results.filter((result) => result.matches).map(({ name }) => name).sort(),
    incomplete: results.filter((result) => result.incomplete).length,
  };
}
