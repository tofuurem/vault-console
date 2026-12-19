import { describe, expect, it, vi } from 'vitest';
import { VaultError } from '@/domain/vault/errors';
import { vaultAccessControlGatewayMock } from '@/test/vault-access-control-gateway';
import { testVaultSession } from '@/test/vault-session-context';
import { findMountPolicyReferences, referencesMount } from './mount-policy-references';

describe('KV mount ACL review', () => {
  it.each([
    ['team/api/data/key', true], ['team/api/metadata/*', true], ['team/api-old/*', false],
    ['team/+/data/key', true], ['team/*', true], ['team/ap*', true], ['/+/api/*', true],
    ['team/other/data/key', false], ['team', false], ['*', true],
  ] as const)('checks %s against a nested mount', (pattern, expected) => {
    expect(referencesMount(pattern, 'team/api')).toBe(expected);
  });

  it('shows readable external references and flags hidden or unsupported policies', async () => {
    const gateway = vaultAccessControlGatewayMock({
      listPolicies: async () => ['hidden', 'unparsed', 'external', 'root'],
      readPolicy: async (_, name) => {
        if (name === 'hidden') throw new VaultError('authorization');
        return { name, policy: name === 'external' ? 'path "team/api/data/*" { capabilities = ["read"] }' : '{}' };
      },
    });
    const read = vi.spyOn(gateway, 'readPolicy');
    const result = await findMountPolicyReferences(gateway, testVaultSession, 'team/api', new AbortController().signal);
    expect(result).toEqual({ matches: ['external'], incomplete: 2 });
    expect(read).toHaveBeenCalledTimes(3);
  });
});
