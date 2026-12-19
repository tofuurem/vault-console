import type { VaultSession } from './contracts';
import type { UnwrappedSecretValue, VaultWrappingToken } from './sensitive-value';

export const APPROLE_FIELDS = [
  'secret_id_ttl', 'secret_id_num_uses', 'token_ttl', 'token_max_ttl',
] as const;

export interface AppRoleSettings {
  readonly token_policies: readonly string[];
  readonly bind_secret_id: boolean;
  readonly token_no_default_policy?: boolean;
  readonly secret_id_ttl: number;
  readonly secret_id_num_uses: number;
  readonly token_ttl: number;
  readonly token_max_ttl: number;
  readonly secret_id_bound_cidrs: readonly string[];
  readonly token_bound_cidrs: readonly string[];
}

export function validAppRoleName(name: string): boolean {
  return /^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(name);
}

export interface AppRoleGateway {
  verifyMount(session: VaultSession, mount: string, accessor: string, signal?: AbortSignal): Promise<void>;
  listRoles(session: VaultSession, mount: string, signal?: AbortSignal): Promise<readonly string[]>;
  readRole(session: VaultSession, mount: string, name: string, signal?: AbortSignal): Promise<AppRoleSettings>;
  saveRole(session: VaultSession, mount: string, name: string, settings: Partial<AppRoleSettings>): Promise<void>;
  deleteRole(session: VaultSession, mount: string, name: string): Promise<void>;
  roleId(session: VaultSession, mount: string, name: string): Promise<UnwrappedSecretValue>;
  issue(session: VaultSession, mount: string, name: string, recipient: string, ttl: number, uses: number): Promise<VaultWrappingToken>;
  listSecretIds(session: VaultSession, mount: string, name: string, signal?: AbortSignal): Promise<readonly string[]>;
  readSecretId(session: VaultSession, mount: string, name: string, accessor: string): Promise<AppRoleIssuance>;
  revoke(session: VaultSession, mount: string, name: string, accessor: string): Promise<void>;
}

export interface AppRoleIssuance {
  readonly recipient: string;
  readonly expires: string;
  readonly uses: number;
}
