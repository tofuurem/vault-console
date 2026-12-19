import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';

import { vaultQueryKeys } from '@/application/query/vault-query-keys';
import { useSessionExpiryFromErrors } from '@/application/vault/access-lifecycle/lifecycle-queries';
import { useVaultSession } from '@/application/vault/VaultSessionContext';
import type { EnableEngineInput, SecretEngine, TuneEngineInput } from '@/domain/engines/engines';
import { normalizeVaultError, VaultError } from '@/domain/vault/errors';
import { resolvePermission } from '@/application/vault/capability-permissions';
import { useEnginesGateways } from './EnginesGatewayContext';

export const engineQueryKeys = {
  all: () => [...vaultQueryKeys.all, 'secret-engines'] as const,
  tune: (path: string) => [...engineQueryKeys.all(), 'tune', path] as const,
  /** Root for engine-specific data so a disable/enable refreshes everything under a mount. */
  mount: (path: string) => [...vaultQueryKeys.all, 'engine', path] as const,
};

/** Every secrets engine the token can see, including KV mounts. */
export function useSecretEngines() {
  const { engines } = useEnginesGateways();
  const vault = useVaultSession();
  const query = useQuery({
    queryKey: engineQueryKeys.all(),
    queryFn: ({ signal }) => engines.listEngines(vault.session!, signal),
    enabled: Boolean(vault.session),
  });
  useSessionExpiryFromErrors(vault.expireSession, query.error);
  return query;
}

export function useEngineTune(path: string, enabled: boolean) {
  const { engines } = useEnginesGateways();
  const vault = useVaultSession();
  return useQuery({
    queryKey: engineQueryKeys.tune(path),
    queryFn: ({ signal }) => engines.readTune(vault.session!, path, signal),
    enabled: enabled && Boolean(vault.session),
    retry: false,
  });
}

function useInvalidateEngines() {
  const queryClient = useQueryClient();
  return () => Promise.all([
    queryClient.invalidateQueries({ queryKey: engineQueryKeys.all() }),
    queryClient.invalidateQueries({ queryKey: vaultQueryKeys.mounts() }),
  ]);
}

export function useEnableEngine() {
  const { engines } = useEnginesGateways();
  const vault = useVaultSession();
  const invalidate = useInvalidateEngines();
  return useMutation({
    mutationFn: (input: EnableEngineInput) => engines.enableEngine(vault.session!, input),
    onSuccess: invalidate,
  });
}

export function useTuneEngine(path: string) {
  const { engines } = useEnginesGateways();
  const vault = useVaultSession();
  const queryClient = useQueryClient();
  const invalidate = useInvalidateEngines();
  return useMutation({
    mutationFn: (input: TuneEngineInput) => engines.tuneEngine(vault.session!, path, input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: engineQueryKeys.tune(path) });
      await invalidate();
    },
  });
}

export type EngineRemovalTarget = Pick<SecretEngine, 'path' | 'kind' | 'accessor'>;

export function useDisableEngine(target: EngineRemovalTarget, enabled = true) {
  const { engines } = useEnginesGateways();
  const vault = useVaultSession();
  const { session, queryCapabilities, expireSession } = vault;
  const latestSession = useRef(session);
  latestSession.current = session;
  const queryClient = useQueryClient();
  const invalidate = useInvalidateEngines();
  const { path, accessor, kind } = target;
  const policyPath = `sys/mounts/${path}`;
  const loadPermission = async (signal?: AbortSignal) => {
    try {
      return resolvePermission(await queryCapabilities([policyPath], signal), 'ready', policyPath, 'delete');
    } catch (cause) {
      const error = normalizeVaultError(cause);
      if (error.code === 'session-expired' || error.code === 'aborted') throw error;
      return resolvePermission({}, 'unavailable', policyPath, 'delete');
    }
  };
  const permission = useQuery({
    queryKey: [...engineQueryKeys.all(), 'disable', path, accessor],
    queryFn: ({ signal }) => loadPermission(signal),
    enabled: enabled && Boolean(session),
    staleTime: 0,
    retry: false,
  });
  useSessionExpiryFromErrors(expireSession, permission.error);
  const mutation = useMutation({
    mutationFn: async () => {
      if (!session) throw new VaultError('session-expired');
      const decision = await loadPermission();
      if (decision.state === 'denied') throw new VaultError('authorization');
      const mount = (await engines.listEngines(session)).find((item) => item.path === path);
      if (!accessor || mount?.accessor !== accessor || mount.kind !== kind) throw new VaultError('conflict');
      if (latestSession.current?.serverUrl !== session.serverUrl || latestSession.current.token !== session.token) {
        throw new VaultError('session-expired');
      }
      try {
        await engines.disableEngine(session, path);
      } catch (cause) {
        if (normalizeVaultError(cause).code === 'unavailable') void invalidate();
        throw cause;
      }
    },
    onSuccess: async () => {
      const scoped = {
        predicate: ({ queryKey }: { queryKey: readonly unknown[] }) =>
          queryKey[0] === 'vault' && queryKey[2] === path
          && ['engine', 'kv-directory', 'kv-secret', 'kv-permissions', 'kv-mount-config', 'kv-mount-config-permissions'].includes(String(queryKey[1])),
      };
      await queryClient.cancelQueries(scoped);
      queryClient.removeQueries(scoped);
      await invalidate();
    },
  });
  useSessionExpiryFromErrors(expireSession, mutation.error);
  return { mutation, permission };
}
