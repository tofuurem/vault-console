import { useQuery } from '@tanstack/react-query';
import { resolvePermission } from './capability-permissions';
import { useVaultSession } from './VaultSessionContext';
import { useSessionExpiryFromErrors } from './access-lifecycle/lifecycle-queries';
import { kvMountPathError } from '@/domain/vault/kv-mount';

export function useAppRolePermissions(mount: string, name: string) {
  const vault = useVaultSession();
  const base = `auth/${mount}/role/${name}`;
  const paths = {
    edit: base,
    lookup: `${base}/secret-id-accessor/lookup`,
    roleId: `${base}/role-id`,
    issue: `${base}/secret-id`,
    revoke: `${base}/secret-id-accessor/destroy`,
  };
  const query = useQuery({
    queryKey: ['vault', 'approle-permissions', mount, name],
    queryFn: ({ signal }) => vault.queryCapabilities(Object.values(paths), signal),
    enabled: Boolean(vault.session && !kvMountPathError(mount) && name && !name.includes('/')),
    retry: false,
  });
  useSessionExpiryFromErrors(vault.expireSession, query.error);
  const forPath = (path: string, capability: 'update' | 'delete' | 'read' | 'list') =>
    resolvePermission(query.data ?? {}, query.isSuccess ? 'ready' : 'unavailable', path, capability);
  return {
    pending: query.isPending,
    read: forPath(base, 'read').state !== 'denied',
    list: forPath(paths.issue, 'list').state !== 'denied',
    lookup: forPath(paths.lookup, 'update').state !== 'denied',
    edit: forPath(paths.edit, 'update').state !== 'denied',
    delete: forPath(paths.edit, 'delete').state !== 'denied',
    roleId: forPath(paths.roleId, 'read').state !== 'denied',
    issue: forPath(paths.issue, 'update').state !== 'denied',
    revoke: forPath(paths.revoke, 'update').state !== 'denied',
  };
}
