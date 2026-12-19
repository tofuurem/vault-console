import { VaultAppRoleAdapter } from './vault-approle-adapter';
import type {
  CreateVaultEntity,
  CreateVaultEntityAlias,
  CreateVaultUserpassAccount,
  UpsertVaultIdentityGroup,
  UpdateVaultEntity,
  VaultAccessControlGateway,
  VaultAclPolicy,
  VaultAuthMount,
  VaultCapability,
  VaultCapabilityMap,
  VaultIdentityAlias,
  VaultIdentityEntity,
  VaultIdentityGroup,
  VaultSession,
  VaultUserpassAccount,
} from '@/domain/vault/contracts';
import { VaultError } from '@/domain/vault/errors';
import type { VaultPassword } from '@/domain/vault/sensitive-value';
import { mapWithConcurrency } from '@/shared/async/map-with-concurrency';
import { encodeVaultPath, VaultHttpClient } from '../http/vault-http-client';
import {
  asArray,
  asObject,
  asString,
  asStringArray,
  optionalBoolean,
  optionalNumber,
  optionalString,
  optionalStringArray,
  optionalStringRecord,
} from '../http/validation';

function sessionRequest(session: VaultSession, signal?: AbortSignal) {
  return { token: session.token, signal } as const;
}

function parseAlias(value: unknown, fallbackCanonicalId: string): VaultIdentityAlias {
  const alias = asObject(value);
  return {
    id: asString(alias.id),
    name: asString(alias.name),
    canonicalId: optionalString(alias.canonical_id) ?? fallbackCanonicalId,
    mountAccessor: asString(alias.mount_accessor),
  };
}

function parseEntity(value: unknown): VaultIdentityEntity {
  const entity = asObject(value);
  const id = asString(entity.id);
  return {
    id,
    name: asString(entity.name),
    disabled: optionalBoolean(entity.disabled),
    policies: optionalStringArray(entity.policies),
    groupIds: optionalStringArray(entity.group_ids),
    aliases: entity.aliases === null || entity.aliases === undefined
      ? []
      : asArray(entity.aliases).map((alias) => parseAlias(alias, id)),
    metadata: optionalStringRecord(entity.metadata),
  };
}

function parseGroup(value: unknown): VaultIdentityGroup {
  const group = asObject(value);
  const type = asString(group.type);
  if (type !== 'internal' && type !== 'external') throw new VaultError('invalid-response');
  return {
    id: asString(group.id),
    name: asString(group.name),
    type,
    policies: optionalStringArray(group.policies),
    memberEntityIds: optionalStringArray(group.member_entity_ids),
    memberGroupIds: optionalStringArray(group.member_group_ids),
    metadata: optionalStringRecord(group.metadata),
  };
}

function groupPayload(group: UpsertVaultIdentityGroup): Readonly<Record<string, unknown>> {
  return {
    name: group.name,
    type: 'internal',
    policies: group.policies,
    member_entity_ids: group.memberEntityIds,
    member_group_ids: group.memberGroupIds,
    metadata: group.metadata,
  };
}

export class VaultAccessControlAdapter implements VaultAccessControlGateway {
  private readonly client: VaultHttpClient;

  constructor(client = new VaultHttpClient()) {
    this.client = client;
  }

  async listAppRoleAssignments(session: VaultSession, mount: string, signal?: AbortSignal) {
    const gateway = new VaultAppRoleAdapter(this.client);
    const roles = await gateway.listRoles(session, mount, signal);
    return mapWithConcurrency(roles, 4, async (name) => {
      const role = await gateway.readRole(session, mount, name, signal);
      return { name, policies: role.token_policies, noDefaultPolicy: role.token_no_default_policy === true };
    });
  }

  async listAuthMounts(session: VaultSession, signal?: AbortSignal): Promise<readonly VaultAuthMount[]> {
    const response = asObject(
      await this.client.request(session.serverUrl, 'sys/auth', sessionRequest(session, signal)),
    );
    return Object.entries(asObject(response.data)).map(([path, value]) => {
      const mount = asObject(value);
      return {
        path: path.replace(/\/+$/, ''),
        accessor: asString(mount.accessor),
        type: asString(mount.type),
        description: optionalString(mount.description) ?? '',
      };
    });
  }

  async listPolicies(session: VaultSession, signal?: AbortSignal): Promise<readonly string[]> {
    const response = asObject(
      await this.client.request(session.serverUrl, 'sys/policies/acl', {
        ...sessionRequest(session, signal),
        query: { list: true },
      }),
    );
    if (response.policies !== undefined) return asStringArray(response.policies);
    return asStringArray(asObject(response.data).keys);
  }

  async readPolicy(
    session: VaultSession,
    name: string,
    signal?: AbortSignal,
  ): Promise<VaultAclPolicy> {
    const response = asObject(
      await this.client.request(
        session.serverUrl,
        `sys/policies/acl/${encodeURIComponent(name)}`,
        sessionRequest(session, signal),
      ),
    );
    const data = response.data === undefined ? response : asObject(response.data);
    return {
      name: optionalString(data.name) ?? name,
      policy: asString(data.rules ?? data.policy),
    };
  }

  async writePolicy(
    session: VaultSession,
    policy: VaultAclPolicy,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.client.request(session.serverUrl, `sys/policies/acl/${encodeURIComponent(policy.name)}`, {
      method: 'POST',
      token: session.token,
      body: { policy: policy.policy },
      signal,
    });
  }

  async deletePolicy(session: VaultSession, name: string, signal?: AbortSignal): Promise<void> {
    await this.client.request(session.serverUrl, `sys/policies/acl/${encodeURIComponent(name)}`, {
      method: 'DELETE',
      token: session.token,
      signal,
    });
  }

  async listGroups(session: VaultSession, signal?: AbortSignal): Promise<readonly VaultIdentityGroup[]> {
    let response: Record<string, unknown>;
    try {
      response = asObject(
        await this.client.request(session.serverUrl, 'identity/group/id', {
          token: session.token,
          query: { list: true },
          signal,
        }),
      );
    } catch (error) {
      if (error instanceof VaultError && error.code === 'not-found') return [];
      throw error;
    }
    const ids = asStringArray(asObject(response.data).keys);
    const groups = await mapWithConcurrency(
      ids,
      4,
      async (id): Promise<VaultIdentityGroup> => {
        const groupResponse = asObject(
          await this.client.request(
            session.serverUrl,
            `identity/group/id/${encodeURIComponent(id)}`,
            sessionRequest(session, signal),
          ),
        );
        return parseGroup(groupResponse.data);
      },
    );
    return groups;
  }

  async readGroup(
    session: VaultSession,
    groupId: string,
    signal?: AbortSignal,
  ): Promise<VaultIdentityGroup> {
    const response = asObject(
      await this.client.request(
        session.serverUrl,
        `identity/group/id/${encodeURIComponent(groupId)}`,
        sessionRequest(session, signal),
      ),
    );
    return parseGroup(response.data);
  }

  async createGroup(
    session: VaultSession,
    group: UpsertVaultIdentityGroup,
    signal?: AbortSignal,
  ): Promise<string> {
    const response = asObject(
      await this.client.request(session.serverUrl, 'identity/group', {
        method: 'POST',
        token: session.token,
        body: groupPayload(group),
        signal,
      }),
    );
    return asString(asObject(response.data).id);
  }

  async updateGroup(
    session: VaultSession,
    groupId: string,
    group: UpsertVaultIdentityGroup,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.client.request(
      session.serverUrl,
      `identity/group/id/${encodeURIComponent(groupId)}`,
      {
        method: 'POST',
        token: session.token,
        body: groupPayload(group),
        signal,
      },
    );
  }

  async deleteGroup(
    session: VaultSession,
    groupId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.client.request(
      session.serverUrl,
      `identity/group/id/${encodeURIComponent(groupId)}`,
      { method: 'DELETE', token: session.token, signal },
    );
  }

  async updateGroupMembers(
    session: VaultSession,
    group: VaultIdentityGroup,
    memberEntityIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<void> {
    await this.updateGroup(session, group.id, {
      name: group.name,
      policies: group.policies,
      memberEntityIds,
      memberGroupIds: group.memberGroupIds,
      metadata: group.metadata,
    }, signal);
  }

  async listUserpassAccounts(
    session: VaultSession,
    mount: string,
    signal?: AbortSignal,
  ): Promise<readonly VaultUserpassAccount[]> {
    const mountPath = encodeVaultPath(mount);
    let response: Record<string, unknown>;
    try {
      response = asObject(
        await this.client.request(session.serverUrl, `auth/${mountPath}/users`, {
          token: session.token,
          query: { list: true },
          signal,
        }),
      );
    } catch (error) {
      if (error instanceof VaultError && error.code === 'not-found') return [];
      throw error;
    }
    const usernames = asStringArray(asObject(response.data).keys);
    const accounts = await mapWithConcurrency(
      usernames,
      4,
      async (username) => this.readUserpassAccount(session, mount, username, signal),
    );
    return accounts.filter((account): account is VaultUserpassAccount => account !== null);
  }

  async readUserpassAccount(
    session: VaultSession,
    mount: string,
    username: string,
    signal?: AbortSignal,
  ): Promise<VaultUserpassAccount | null> {
    try {
      const response = asObject(
        await this.client.request(
          session.serverUrl,
          `auth/${encodeVaultPath(mount)}/users/${encodeURIComponent(username)}`,
          sessionRequest(session, signal),
        ),
      );
      const account = asObject(response.data);
      const tokenBoundCidrs = account.token_bound_cidrs === undefined
        ? undefined
        : optionalStringArray(account.token_bound_cidrs);
      return {
        username,
        mount: encodeVaultPath(mount),
        tokenPolicies: optionalStringArray(account.token_policies ?? account.policies),
        ...(optionalNumber(account.token_ttl) !== undefined
          ? { tokenTtlSeconds: optionalNumber(account.token_ttl) }
          : {}),
        ...(optionalNumber(account.token_max_ttl) !== undefined
          ? { tokenMaxTtlSeconds: optionalNumber(account.token_max_ttl) }
          : {}),
        ...(optionalNumber(account.token_explicit_max_ttl) !== undefined
          ? { tokenExplicitMaxTtlSeconds: optionalNumber(account.token_explicit_max_ttl) }
          : {}),
        ...(tokenBoundCidrs !== undefined ? { tokenBoundCidrs } : {}),
        ...(optionalString(account.token_type) !== undefined
          ? { tokenType: optionalString(account.token_type) }
          : {}),
        ...(optionalNumber(account.token_num_uses) !== undefined
          ? { tokenNumUses: optionalNumber(account.token_num_uses) }
          : {}),
        ...(optionalNumber(account.token_period) !== undefined
          ? { tokenPeriodSeconds: optionalNumber(account.token_period) }
          : {}),
        ...(account.token_no_default_policy !== undefined
          ? { tokenNoDefaultPolicy: optionalBoolean(account.token_no_default_policy) }
          : {}),
      };
    } catch (error) {
      if (error instanceof VaultError && error.code === 'not-found') return null;
      throw error;
    }
  }

  async createUserpassAccount(
    session: VaultSession,
    mount: string,
    account: CreateVaultUserpassAccount,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.client.request(
      session.serverUrl,
      `auth/${encodeVaultPath(mount)}/users/${encodeURIComponent(account.username)}`,
      {
        method: 'POST',
        token: session.token,
        body: { password: account.password.reveal(), token_policies: account.tokenPolicies },
        signal,
      },
    );
  }

  async deleteUserpassAccount(
    session: VaultSession,
    mount: string,
    username: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.client.request(
      session.serverUrl,
      `auth/${encodeVaultPath(mount)}/users/${encodeURIComponent(username)}`,
      { method: 'DELETE', token: session.token, signal },
    );
  }

  async updateUserpassPolicies(
    session: VaultSession,
    mount: string,
    username: string,
    policies: readonly string[],
    signal?: AbortSignal,
  ): Promise<void> {
    await this.client.request(
      session.serverUrl,
      `auth/${encodeVaultPath(mount)}/users/${encodeURIComponent(username)}/policies`,
      {
        method: 'POST',
        token: session.token,
        body: { token_policies: policies },
        signal,
      },
    );
  }

  async resetUserpassPassword(
    session: VaultSession,
    mount: string,
    username: string,
    password: VaultPassword,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.client.request(
      session.serverUrl,
      `auth/${encodeVaultPath(mount)}/users/${encodeURIComponent(username)}/password`,
      {
        method: 'POST',
        token: session.token,
        body: { password: password.reveal() },
        signal,
      },
    );
  }

  async readEntityByName(
    session: VaultSession,
    name: string,
    signal?: AbortSignal,
  ): Promise<VaultIdentityEntity> {
    const response = asObject(
      await this.client.request(
        session.serverUrl,
        `identity/entity/name/${encodeURIComponent(name)}`,
        sessionRequest(session, signal),
      ),
    );
    return parseEntity(response.data);
  }

  async listEntities(
    session: VaultSession,
    signal?: AbortSignal,
  ): Promise<readonly VaultIdentityEntity[]> {
    let response: Record<string, unknown>;
    try {
      response = asObject(
        await this.client.request(session.serverUrl, 'identity/entity/id', {
          token: session.token,
          query: { list: true },
          signal,
        }),
      );
    } catch (error) {
      if (error instanceof VaultError && error.code === 'not-found') return [];
      throw error;
    }
    const ids = asStringArray(asObject(response.data).keys);
    return mapWithConcurrency(
      ids,
      4,
      (id) => this.readEntity(session, id, signal),
    );
  }

  async readEntity(
    session: VaultSession,
    entityId: string,
    signal?: AbortSignal,
  ): Promise<VaultIdentityEntity> {
    const response = asObject(
      await this.client.request(
        session.serverUrl,
        `identity/entity/id/${encodeURIComponent(entityId)}`,
        sessionRequest(session, signal),
      ),
    );
    return parseEntity(response.data);
  }

  async lookupEntityByAlias(
    session: VaultSession,
    name: string,
    mountAccessor: string,
    signal?: AbortSignal,
  ): Promise<VaultIdentityEntity | null> {
    try {
      const payload = await this.client.request(session.serverUrl, 'identity/lookup/entity', {
        method: 'POST',
        token: session.token,
        body: { alias_name: name, alias_mount_accessor: mountAccessor },
        signal,
      });
      if (payload === null) return null;
      const response = asObject(payload);
      return response.data === null ? null : parseEntity(response.data);
    } catch (error) {
      if (error instanceof VaultError && error.code === 'not-found') return null;
      throw error;
    }
  }

  async createEntity(
    session: VaultSession,
    entity: CreateVaultEntity,
    signal?: AbortSignal,
  ): Promise<string> {
    const response = asObject(
      await this.client.request(session.serverUrl, 'identity/entity', {
        method: 'POST',
        token: session.token,
        body: { name: entity.name, policies: entity.policies, metadata: entity.metadata ?? {} },
        signal,
      }),
    );
    return asString(asObject(response.data).id);
  }

  async updateEntity(
    session: VaultSession,
    entityId: string,
    entity: UpdateVaultEntity,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.client.request(
      session.serverUrl,
      `identity/entity/id/${encodeURIComponent(entityId)}`,
      {
        method: 'POST',
        token: session.token,
        body: {
          name: entity.name,
          disabled: entity.disabled,
          policies: entity.policies,
          metadata: entity.metadata,
        },
        signal,
      },
    );
  }

  async deleteEntity(session: VaultSession, entityId: string, signal?: AbortSignal): Promise<void> {
    await this.client.request(
      session.serverUrl,
      `identity/entity/id/${encodeURIComponent(entityId)}`,
      { method: 'DELETE', token: session.token, signal },
    );
  }

  async createEntityAlias(
    session: VaultSession,
    alias: CreateVaultEntityAlias,
    signal?: AbortSignal,
  ): Promise<string> {
    const response = asObject(
      await this.client.request(session.serverUrl, 'identity/entity-alias', {
        method: 'POST',
        token: session.token,
        body: {
          name: alias.name,
          canonical_id: alias.canonicalId,
          mount_accessor: alias.mountAccessor,
          custom_metadata: alias.customMetadata ?? {},
        },
        signal,
      }),
    );
    return asString(asObject(response.data).id);
  }

  async deleteEntityAlias(
    session: VaultSession,
    aliasId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.client.request(
      session.serverUrl,
      `identity/entity-alias/id/${encodeURIComponent(aliasId)}`,
      { method: 'DELETE', token: session.token, signal },
    );
  }

  async getCapabilities(
    session: VaultSession,
    paths: readonly string[],
    signal?: AbortSignal,
  ): Promise<VaultCapabilityMap> {
    const response = asObject(
      await this.client.request(session.serverUrl, 'sys/capabilities-self', {
        method: 'POST',
        token: session.token,
        body: { paths },
        signal,
      }),
    );
    const data = asObject(response.data);
    const nested = data.capabilities;
    const single = Array.isArray(nested) ? asStringArray(nested) : undefined;
    const raw = nested !== undefined && single === undefined
      ? asObject(nested)
      : data;
    const supported = (value: unknown): readonly VaultCapability[] => (
      asStringArray(value).filter((capability): capability is VaultCapability => (
        capability === 'create'
        || capability === 'read'
        || capability === 'update'
        || capability === 'patch'
        || capability === 'delete'
        || capability === 'list'
        || capability === 'sudo'
        || capability === 'subscribe'
        || capability === 'recover'
        || capability === 'deny'
        || capability === 'root'
      ))
    );
    return Object.fromEntries(
      paths.map((path) => [
        path,
        supported(single && paths.length === 1 ? single : raw[path] ?? []),
      ]),
    );
  }
}
