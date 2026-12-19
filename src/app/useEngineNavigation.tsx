import { useCallback, useMemo, useState } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router-dom';

import { useEnginesGateways } from '@/application/engines/EnginesGatewayContext';
import { normalizeVaultError } from '@/domain/vault/errors';
import type { KvV2Mount } from '@/domain/vault/contracts';
import type { VaultQueryState } from '@/application/vault/useKvExplorerData';
import { useMountDiscovery } from '@/application/engines/useSecretEngines';
import EnableEngineDialog from '@/components/feature/EnableEngineDialog';
import { engineRoute, resolveEngineRoute } from '@/router/engine-route';
import { explorerRoute } from '@/router/explorer-route';

const NO_ENGINES = [] as const;

/** Sidebar state for non-KV secrets engines plus the enable-engine dialog. */
export function useEngineNavigation() {
  const location = useLocation();
  const navigate = useNavigate();
  const [enableOpen, setEnableOpen] = useState(false);
  const query = useMountDiscovery();
  const { sharedMountDiscovery } = useEnginesGateways();
  const allEngines = query.data?.engines ?? NO_ENGINES;
  const engines = useMemo(() => allEngines.filter((engine) => engine.kind !== 'kv-v2'), [allEngines]);
  const mounts = useMemo(() => allEngines.filter((engine) => engine.kind === 'kv-v2').map((engine): KvV2Mount => ({
    path: engine.path, version: 2, accessor: engine.accessor, description: engine.description,
  })), [allEngines]);
  const refresh = () => { void query.refetch(); };
  const state: VaultQueryState<readonly KvV2Mount[]> = query.error
    ? { status: 'error', error: normalizeVaultError(query.error), data: query.data ? mounts : undefined }
    : query.isPending ? { status: 'loading' } : { status: 'success', data: mounts };
  const openEnable = useCallback(() => setEnableOpen(true), []);
  const match = matchPath('/engines/*', location.pathname);
  const activeEngine = match
    ? resolveEngineRoute(match.params['*'] ?? '', engines.map((engine) => engine.path))?.mount ?? ''
    : '';
  const dialog = (
    <EnableEngineDialog
      open={enableOpen}
      existingPaths={allEngines.map((engine) => engine.path)}
      onClose={() => setEnableOpen(false)}
      onEnabled={(path, kind) => {
        setEnableOpen(false);
        navigate(kind === 'kv-v2' ? explorerRoute(path) : engineRoute(path));
      }}
    />
  );
  return {
    engines,
    loaded: !query.isPending,
    shellActions: {
      enginesError: query.error ? normalizeVaultError(query.error).message : undefined,
      refreshEngines: refresh,
      onEnableEngine: openEnable,
      appRoleMounts: query.data?.appRoleMounts,
    },
    sharedMounts: sharedMountDiscovery ? { state, refresh } : undefined,
    activeEngine,
    openEnable,
    selectEngine: (path: string) => navigate(engineRoute(path)),
    dialog,
  };
}
