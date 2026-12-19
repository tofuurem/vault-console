import type { AppRoleGateway, AppRoleSettings } from '@/domain/vault/approle';
import type { VaultSession } from '@/domain/vault/contracts';
import { normalizeVaultError, VaultError } from '@/domain/vault/errors';
import { kvMountPathError } from '@/domain/vault/kv-mount';
import { unwrappedSecretValue, vaultWrappingToken } from '@/domain/vault/sensitive-value';
import { encodeVaultPath, VaultHttpClient } from '../http/vault-http-client';
import { asNumber, asObject, asString, asStringArray, optionalStringArray } from '../http/validation';

export function appRolePath(mount: string, name: string) {
  if (kvMountPathError(mount) || mount !== mount.trim().replace(/^\/+|\/+$/g, '')
    || !name || name.includes('/')) throw new VaultError('invalid-request');
  return `auth/${encodeVaultPath(mount)}/role/${encodeVaultPath(name.toLowerCase())}`;
}

export class VaultAppRoleAdapter implements AppRoleGateway {
  private readonly client: VaultHttpClient;

  constructor(client = new VaultHttpClient()) {
    this.client = client;
  }

  private request(session: VaultSession, path: string, options: Parameters<VaultHttpClient['request']>[2] = {}) {
    return this.client.request(session.serverUrl, path, { ...options, token: session.token });
  }

  private async list(session: VaultSession, path: string, signal?: AbortSignal): Promise<readonly string[]> {
    try {
      const result = asObject(await this.request(session, path, { query: { list: true }, signal }));
      return asStringArray(asObject(result.data).keys);
    } catch (cause) {
      if (normalizeVaultError(cause).code === 'not-found') return [];
      throw cause;
    }
  }

  async verifyMount(session: VaultSession, mount: string, accessor: string, signal?: AbortSignal) {
    if (!accessor || kvMountPathError(mount)) throw new VaultError('invalid-request');
    const path = 'sys/internal/ui/mounts/auth/' + encodeVaultPath(mount);
    const result = asObject(await this.request(session, path, { signal }));
    const data = asObject(result.data);
    if (data.type !== 'approle' || data.path !== mount + '/' || data.accessor !== accessor) {
      throw new VaultError('conflict');
    }
  }

  listRoles(session: VaultSession, mount: string, signal?: AbortSignal) {
    if (kvMountPathError(mount)) throw new VaultError('invalid-request');
    return this.list(session, `auth/${encodeVaultPath(mount)}/role`, signal);
  }

  async readRole(session: VaultSession, mount: string, name: string, signal?: AbortSignal): Promise<AppRoleSettings> {
    const result = asObject(await this.request(session, appRolePath(mount, name), { signal }));
    const role = asObject(result.data);
    return {
      token_policies: optionalStringArray(role.token_policies ?? role.policies),
      bind_secret_id: role.bind_secret_id !== false,
      token_no_default_policy: role.token_no_default_policy === true,
      secret_id_ttl: asNumber(role.secret_id_ttl),
      secret_id_num_uses: asNumber(role.secret_id_num_uses),
      token_ttl: asNumber(role.token_ttl),
      token_max_ttl: asNumber(role.token_max_ttl),
      secret_id_bound_cidrs: optionalStringArray(role.secret_id_bound_cidrs),
      token_bound_cidrs: optionalStringArray(role.token_bound_cidrs),
    };
  }

  async saveRole(session: VaultSession, mount: string, name: string, settings: Partial<AppRoleSettings>) {
    await this.request(session, appRolePath(mount, name), { method: 'POST', body: settings });
  }

  async deleteRole(session: VaultSession, mount: string, name: string) {
    await this.request(session, appRolePath(mount, name), { method: 'DELETE' });
  }

  async roleId(session: VaultSession, mount: string, name: string) {
    const result = asObject(await this.request(session, `${appRolePath(mount, name)}/role-id`));
    return unwrappedSecretValue(asString(asObject(result.data).role_id));
  }

  async issue(session: VaultSession, mount: string, name: string, recipient: string, ttl: number, uses: number) {
    const path = `${appRolePath(mount, name)}/secret-id`;
    const result = asObject(await this.request(session, path, {
      method: 'POST',
      wrapTtl: '5m',
      body: {
        ttl: `${ttl}s`,
        num_uses: uses,
        metadata: JSON.stringify({ recipient, issuance_id: crypto.randomUUID() }),
      },
    }));
    const wrap = asObject(result.wrap_info);
    if (asString(wrap.creation_path) !== path) throw new VaultError('invalid-response');
    return vaultWrappingToken(asString(wrap.token));
  }

  listSecretIds(session: VaultSession, mount: string, name: string, signal?: AbortSignal) {
    return this.list(session, `${appRolePath(mount, name)}/secret-id`, signal);
  }

  async readSecretId(session: VaultSession, mount: string, name: string, accessor: string) {
    const response = asObject(await this.request(session, `${appRolePath(mount, name)}/secret-id-accessor/lookup`, {
      method: 'POST',
      body: { secret_id_accessor: accessor },
    }));
    const data = asObject(response.data);
    return {
      recipient: typeof data.metadata === 'object' && data.metadata !== null
        ? String(asObject(data.metadata).recipient ?? '') : '',
      expires: asString(data.expiration_time).replace(/^0001-.*/, ''),
      uses: asNumber(data.secret_id_num_uses),
    };
  }

  async revoke(session: VaultSession, mount: string, name: string, accessor: string) {
    await this.request(session, `${appRolePath(mount, name)}/secret-id-accessor/destroy`, {
      method: 'POST',
      body: { secret_id_accessor: accessor },
    });
  }
}
