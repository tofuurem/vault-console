import { describe, expect, it, vi } from 'vitest';
import { testVaultSession as session } from '@/test/vault-session-context';
import { VaultHttpClient, type VaultFetch } from '../http/vault-http-client';
import { VaultAppRoleAdapter } from './vault-approle-adapter';

function setup(body: unknown) {
  const fetchRequest = vi.fn<VaultFetch>().mockResolvedValue(new Response(JSON.stringify(body)));
  return { fetchRequest, gateway: new VaultAppRoleAdapter(new VaultHttpClient(fetchRequest)) };
}

describe('AppRole API', () => {
  it.each([
    ['approle', 'team/ci/', 'replacement'],
    ['kubernetes', 'team/ci/', 'original'],
    ['approle', 'team/', 'original'],
  ])('does not accept a different auth mount (%s, %s, %s)', async (type, path, accessor) => {
    const { gateway } = setup({ data: { type, path, accessor } });
    await expect(gateway.verifyMount(session, 'team/ci', 'original')).rejects.toMatchObject({ code: 'conflict' });
  });

  it('never accepts a wrapped response from another issuance path', async () => {
    const { gateway, fetchRequest } = setup({
      wrap_info: { creation_path: 'auth/ci/role/test/secret-id', token: 'wrapped' },
    });
    await expect(gateway.issue(session, 'team/ci', 'test', 'runner', 90, 1)).rejects.toMatchObject({ code: 'invalid-response' });
    const [url, init] = fetchRequest.mock.calls[0];
    expect(String(url)).toContain('/auth/team/ci/role/test/secret-id');
    expect(new Headers(init?.headers).get('X-Vault-Wrap-TTL')).toBe('5m');
    expect(JSON.parse(String(init?.body))).toMatchObject({ ttl: '90s', num_uses: 1 });
  });

  it('shows a zero timestamp as an issuance without expiry', async () => {
    const { gateway } = setup({
      data: { expiration_time: '0001-01-01T00:00:00Z', secret_id_num_uses: 0, metadata: { recipient: 'ci' } },
    });
    expect(await gateway.readSecretId(session, 'team/ci', 'test', 'accessor')).toEqual({
      expires: '', recipient: 'ci', uses: 0,
    });
  });
});
