import { onlineManager, type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef } from 'react';

import { vaultQueryKeys } from '@/application/query/vault-query-keys';
import { useSessionExpiryFromErrors } from '@/application/vault/access-lifecycle/lifecycle-queries';
import { useVaultSession } from '@/application/vault/VaultSessionContext';
import type { EnableEngineInput, EngineTune, MountDiscovery, SecretEngine, TuneEngineInput } from '@/domain/engines/engines';
import { normalizeVaultError, VaultError } from '@/domain/vault/errors';
import { resolvePermission } from '@/application/vault/capability-permissions';
import { useLocalMutation } from './useLocalMutation';
import { useEnginesGateways } from './EnginesGatewayContext';

export const engineQueryKeys = {
  all: () => [...vaultQueryKeys.all, 'secret-engines'] as const,
  tune: (path: string) => [...engineQueryKeys.all(), 'tune', path] as const,
  /** Root for engine-specific data so a disable/enable refreshes everything under a mount. */
  mount: (path: string) => [...vaultQueryKeys.all, 'engine', path] as const,
};

function clearMountQueries(client: QueryClient, path: string) {
  // Removing the queries also cancels any in-flight reads before the new mount is rendered.
  client.removeQueries({ queryKey: engineQueryKeys.tune(path) });
  client.removeQueries({
    predicate: ({ queryKey }) => queryKey[0] === 'vault' && queryKey[2] === path
      && ['engine', 'kv-directory', 'kv-secret', 'kv-permissions', 'kv-mount-config', 'kv-mount-config-permissions'].includes(String(queryKey[1])),
  });
}

/** Every secrets engine the token can see, including KV mounts. */
export function useMountDiscovery() {
  const { engines } = useEnginesGateways();
  const vault = useVaultSession();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: engineQueryKeys.all(),
    queryFn: async ({ signal }) => {
      const next = engines.discoverMounts
        ? await engines.discoverMounts(vault.session!, signal)
        : { engines: await engines.listEngines(vault.session!, signal), appRoleMounts: [] };
      signal.throwIfAborted();
      const current = client.getQueryData<MountDiscovery>(engineQueryKeys.all());
      const accessors = new Map(next.engines.map((engine) => [engine.path, engine.accessor]));
      for (const engine of current?.engines ?? []) {
        if (accessors.get(engine.path) !== engine.accessor) clearMountQueries(client, engine.path);
      }
      return next;
    },
    enabled: Boolean(vault.session),
  });
  useSessionExpiryFromErrors(vault.expireSession, query.error);
  return query;
}

export function useEngineTune(engine: SecretEngine) {
  const { engines } = useEnginesGateways();
  const { session, expireSession } = useVaultSession();
  const client = useQueryClient();
  const options = (target: SecretEngine) => ({
    queryKey: [...engineQueryKeys.tune(target.path), target.kind, target.accessor],
    staleTime: 0,
    queryFn: ({ signal }: { signal: AbortSignal }) => engines.readTune(session!, target.path, signal),
    retry: false,
  });
  const query = useQuery({ ...options(engine), enabled: Boolean(session) });
  useSessionExpiryFromErrors(expireSession, query.error);

  const currentMount = () => client.getQueryData<MountDiscovery>(engineQueryKeys.all())
    ?.engines.find((item) => item.path === engine.path);
  const reload = useLocalMutation({
    mutationFn: async (_input: void, signal): Promise<TuneSnapshot> => {
      await client.invalidateQueries({ queryKey: engineQueryKeys.all(), exact: true }, { throwOnError: true });
      signal.throwIfAborted();
      const target = currentMount();
      if (!target) throw new VaultError('conflict');
      const settings = await client.fetchQuery(options(target));
      signal.throwIfAborted();
      const latest = currentMount();
      if (!latest || !sameMount(target, latest)) throw new VaultError('conflict');
      return { target, settings };
    },
  });
  return { query, reload };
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

export interface TuneSnapshot {
  readonly target: Pick<SecretEngine, 'path' | 'kind' | 'accessor'>;
  readonly settings: EngineTune;
}

export function sameMount(a: TuneSnapshot['target'], b: TuneSnapshot['target']) {
  return Boolean(a.accessor) && a.path === b.path && a.kind === b.kind && a.accessor === b.accessor;
}

export function useTuneEngine(engine: SecretEngine) {
  const { engines } = useEnginesGateways();
  const { session } = useVaultSession();
  const invalidate = useInvalidateEngines();
  const mutation = useLocalMutation({
    mutationFn: async ({ snapshot, edits }: { snapshot: TuneSnapshot; edits: TuneEngineInput }, signal) => {
      const { target, settings } = snapshot;
      if (!session || !sameMount(target, engine)) throw new VaultError('conflict');
      const mount = (await engines.listEngines(session, signal)).find((item) => item.path === target.path);
      signal.throwIfAborted();
      if (!mount || !sameMount(target, mount)) throw new VaultError('conflict');
      const current = await engines.readTune(session, target.path, signal);
      signal.throwIfAborted();
      if (current.description !== settings.description ||
          current.defaultLeaseTtlSeconds !== settings.defaultLeaseTtlSeconds ||
          current.maxLeaseTtlSeconds !== settings.maxLeaseTtlSeconds) throw new VaultError('conflict');
      if (!onlineManager.isOnline()) throw new VaultError('unavailable');
      // Vault tune has no CAS. A concurrent change after these checks can still race this write.
      await engines.tuneEngine(session, target.path, edits);
    },
    onSuccess: invalidate,
  });
  const { reset } = mutation;
  useLayoutEffect(() => {
    reset();
  }, [reset, engine.path, engine.accessor, engine.kind]);
  return mutation;
}

export type EngineRemovalTarget = Pick<SecretEngine, 'path' | 'kind' | 'accessor'>;

export function useDisableEngine(target: EngineRemovalTarget, enabled = true) {
  const { engines } = useEnginesGateways();
  const vault = useVaultSession();
  const { session, queryCapabilities, expireSession } = vault;
  const currentCheck = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => {
    const controller = new AbortController();
    currentCheck.current = controller;
    return () => controller.abort();
  }, [enabled, session?.serverUrl, session?.token, target.path, target.accessor, target.kind]);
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
    // Never enqueue a destructive request for automatic replay after reconnect.
    networkMode: 'always',
    retry: false,
    mutationFn: async () => {
      const signal = currentCheck.current?.signal;
      if (!session || !enabled || !signal || signal.aborted) throw new VaultError('aborted');
      const decision = await loadPermission(signal);
      signal.throwIfAborted();
      if (decision.state === 'denied') throw new VaultError('authorization');
      const mount = (await engines.listEngines(session, signal)).find((item) => item.path === path);
      if (!accessor || mount?.accessor !== accessor || mount.kind !== kind) throw new VaultError('conflict');
      signal.throwIfAborted();
      try {
        await engines.disableEngine(session, path);
      } catch (cause) {
        if (normalizeVaultError(cause).code === 'unavailable') void invalidate();
        throw cause;
      }
    },
    onSuccess: async () => {
      clearMountQueries(queryClient, path);
      queryClient.setQueryData<MountDiscovery>(engineQueryKeys.all(), (data) =>
        data && { ...data, engines: data.engines.filter((item) => item.accessor !== accessor || item.path !== path) });
      await invalidate();
    },
  });
  useSessionExpiryFromErrors(expireSession, mutation.error);
  return { mutation, permission };
}
