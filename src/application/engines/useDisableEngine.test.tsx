import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { createVaultQueryClient } from '@/application/query/query-client';
import { vaultQueryKeys } from '@/application/query/vault-query-keys';
import { VaultSessionContext } from '@/application/vault/VaultSessionContext';
import type { SecretEngine, SecretEnginesGateway } from '@/domain/engines/engines';
import { VaultError } from '@/domain/vault/errors';
import { vaultSessionContextValue } from '@/test/vault-session-context';
import { EnginesGatewayProvider } from './EnginesGatewayProvider';
import { engineQueryKeys, useDisableEngine } from './useSecretEngines';

const target: SecretEngine = { path: 'team/kv', accessor: 'kv_a', kind: 'kv-v2', type: 'kv', description: '' };
const other: SecretEngine = { ...target, path: 'team/kv-other', accessor: 'kv_b' };
const path = 'sys/mounts/team/kv';

async function setup() {
  const client = createVaultQueryClient();
  const vault = vaultSessionContextValue();
  const capabilities = vi.mocked(vault.queryCapabilities).mockResolvedValue({ [path]: ['delete'] });
  const listEngines = vi.fn<SecretEnginesGateway['listEngines']>().mockResolvedValue([target, other]);
  const disableEngine = vi.fn<SecretEnginesGateway['disableEngine']>().mockResolvedValue(undefined);
  const gateway = { listEngines, disableEngine } as unknown as SecretEnginesGateway;
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <VaultSessionContext.Provider value={vault}>
        <EnginesGatewayProvider engines={gateway}>{children}</EnginesGatewayProvider>
      </VaultSessionContext.Provider>
    </QueryClientProvider>
  );
  const hook = renderHook(() => useDisableEngine(target), { wrapper });
  await waitFor(() => expect(hook.result.current.permission.data?.state).toBe('allowed'));
  return { ...hook, client, capabilities, listEngines, disableEngine };
}

describe('mount removal', () => {
  it('stops before deletion if the exact permission was withdrawn after opening', async () => {
    const { result, capabilities, disableEngine } = await setup();
    capabilities.mockResolvedValueOnce({ [path]: ['deny'] });
    await act(async () => {
      await expect(result.current.mutation.mutateAsync()).rejects.toMatchObject({ code: 'authorization' });
    });
    expect(capabilities).toHaveBeenLastCalledWith([path], expect.any(AbortSignal));
    expect(disableEngine).not.toHaveBeenCalled();
  });

  it('does not finish a pending preflight after the operator leaves the session', async () => {
    const { result, unmount, listEngines, disableEngine } = await setup();
    let finish!: (items: readonly SecretEngine[]) => void;
    listEngines.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const pending = result.current.mutation.mutateAsync();
    await waitFor(() => expect(listEngines).toHaveBeenCalledOnce());
    unmount();
    finish([target]);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(disableEngine).not.toHaveBeenCalled();
  });

  it('does not repeat DELETE after losing its response', async () => {
    const { result, disableEngine } = await setup();
    disableEngine.mockRejectedValueOnce(new VaultError('unavailable'));
    await act(async () => {
      await expect(result.current.mutation.mutateAsync()).rejects.toMatchObject({ code: 'unavailable' });
    });
    expect(disableEngine).toHaveBeenCalledOnce();
  });

  it('drops only the removed mount even when discovery cannot refetch immediately', async () => {
    const { result, client } = await setup();
    client.setQueryData(engineQueryKeys.all(), { engines: [target, other], appRoleMounts: [] });
    const keys = (mount: string) => [
      vaultQueryKeys.directory(mount, ''), vaultQueryKeys.secretMetadataSummary(mount, 'app'),
      vaultQueryKeys.mountConfig(mount), vaultQueryKeys.permissions(mount, 'app'),
    ];
    for (const key of [...keys(target.path), ...keys(other.path)]) client.setQueryData(key, 'cached');
    await act(async () => { await result.current.mutation.mutateAsync(); });
    expect(client.getQueryData(engineQueryKeys.all())).toEqual({ engines: [other], appRoleMounts: [] });
    for (const key of keys(target.path)) expect(client.getQueryData(key)).toBeUndefined();
    for (const key of keys(other.path)) expect(client.getQueryData(key)).toBe('cached');
  });
});
