import { useLayoutEffect, useRef } from 'react';
import type { UnwrappedSecretValue } from '@/domain/vault/sensitive-value';
import type { AppRoleSettings } from '@/domain/vault/approle';
import type { VaultSession } from '@/domain/vault/contracts';
import { normalizeVaultError, VaultError } from '@/domain/vault/errors';
import { useAppRoleGateway } from './app-role-gateway';

export const appRoleKeys = {
  list: (mount: string) => ['vault', 'approle-list', mount] as const,
  account: (mount: string, name: string) => ['vault', 'approle', mount, name] as const,
  issuances: (mount: string, name: string) => [...appRoleKeys.account(mount, name), 'issuances'] as const,
};

/** A reviewed operation is scoped to the mount instance, session and active panel. */
export function useAppRoleGuard(session: VaultSession, mount: string, accessor: string) {
  const gateway = useAppRoleGateway();
  const current = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => {
    const controller = new AbortController();
    current.current = controller;
    return () => controller.abort();
  }, [session.serverUrl, session.token, mount, accessor]);

  const verifyMount = async () => {
    const signal = current.current?.signal;
    if (!signal || signal.aborted) throw new VaultError('aborted');
    await gateway.verifyMount(session, mount, accessor, signal);
    signal.throwIfAborted();
    return signal;
  };

  const verifyIdentity = async (name: string, id: UnwrappedSecretValue, signal: AbortSignal) => {
    signal.throwIfAborted();
    const latest = await gateway.roleId(session, mount, name);
    signal.throwIfAborted();
    if (latest.reveal() !== id.reveal()) throw new VaultError('conflict');
  };

  const verifyRole = async (name: string, expected?: AppRoleSettings, id?: UnwrappedSecretValue) => {
    const signal = await verifyMount();
    const actual = await gateway.readRole(session, mount, name, signal).catch((cause: unknown) => {
      if (!expected && normalizeVaultError(cause).code === 'not-found') return undefined;
      throw cause;
    });
    signal.throwIfAborted();
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new VaultError('conflict');
    if (id) await verifyIdentity(name, id, signal);
    return signal;
  };
  return { verifyMount, verifyRole, verifyIdentity };
}
