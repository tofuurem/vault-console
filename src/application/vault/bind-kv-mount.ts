import type { KvV2Gateway, KvV2Mount, VaultSession } from '@/domain/vault/contracts';
import { VaultError } from '@/domain/vault/errors';

/** CAS protects a version within one mount. A replacement can start again at v1. */
export function bindKvMount(gateway: KvV2Gateway, expected: KvV2Mount): KvV2Gateway {
  const guarded = <Args extends unknown[], Result>(
    write: (session: VaultSession, path: string, ...args: Args) => Promise<Result>,
  ) => async (session: VaultSession, path: string, ...args: Args) => {
    const last = args.at(-1);
    const signal = last instanceof AbortSignal ? last : undefined;
    signal?.throwIfAborted();
    const mounts = await gateway.listMounts(session, signal);
    signal?.throwIfAborted();
    const actual = mounts.find((item) => item.path === path);
    if (path !== expected.path || !expected.accessor || actual?.accessor !== expected.accessor) {
      throw new VaultError('conflict');
    }
    return write.call(gateway, session, path, ...args);
  };
  return {
    listMounts: gateway.listMounts.bind(gateway),
    createKvV2Mount: (...args) => gateway.createKvV2Mount(...args),
    listPaths: (...args) => gateway.listPaths(...args),
    readSecret: (...args) => gateway.readSecret(...args),
    readSecretMetadata: (...args) => gateway.readSecretMetadata(...args),
    readMountConfig: (...args) => gateway.readMountConfig(...args),
    writeSecret: guarded(gateway.writeSecret),
    updateSecretMetadata: guarded(gateway.updateSecretMetadata),
    updateMountConfig: guarded(gateway.updateMountConfig),
    deleteLatestSecret: guarded(gateway.deleteLatestSecret),
    deleteVersions: guarded(gateway.deleteVersions),
    undeleteVersions: guarded(gateway.undeleteVersions),
    destroyVersions: guarded(gateway.destroyVersions),
    deleteMetadata: guarded(gateway.deleteMetadata),
  };
}
