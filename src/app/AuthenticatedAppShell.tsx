import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { matchPath, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';

import { useKvSearch } from '@/application/vault/search/KvSearchContext';
import { useRuntimeConfig } from '@/application/config/RuntimeConfigContext';
import { useNavigationHistory } from '@/application/navigation-history/NavigationHistoryContext';
import { NavigationHistoryProvider } from '@/application/navigation-history/NavigationHistoryProvider';
import type { NavigationPath } from '@/application/navigation-history/navigation-history';
import { useToast } from '@/application/notifications/ToastContext';
import { useShortcutCommands, useShortcuts } from '@/application/shortcuts/ShortcutContext';
import { ShortcutProvider } from '@/application/shortcuts/ShortcutProvider';
import { useVaultSession } from '@/application/vault/VaultSessionContext';
import { useKvMounts } from '@/application/vault/useKvExplorerData';
import { useKvV2Gateway } from '@/application/vault/KvV2GatewayContext';
import { KvSearchProvider } from '@/application/vault/search/KvSearchProvider';
import { useSessionPreferences } from '@/application/preferences/session-preferences';
import { useAutoRenewSession } from '@/application/vault/useAutoRenewSession';
import { useSessionClock } from '@/application/vault/useSessionClock';
import { useVaultSealedSignal } from '@/application/vault/useVaultSealedSignal';
import CommandPalette from '@/components/feature/CommandPalette';
import { ShortcutHelp } from '@/components/feature/ShortcutHelpDialog';
import CreateKvMountDialog from '@/components/feature/CreateKvMountDialog';
import SealedVaultBanner from '@/components/feature/SealedVaultBanner';
import SessionExpiryBanner from '@/components/feature/SessionExpiryBanner';
import Sidebar from '@/components/feature/Sidebar';
import TopBar from '@/components/feature/TopBar';
import type { KvV2Mount } from '@/domain/vault/contracts';
import ManageKvMountDialog from '@/components/feature/ManageKvMountDialog';
import Drawer from '@/components/base/Drawer';
import type { AuthenticatedShellContextValue } from './authenticated-shell';
import { useEngineNavigation } from './useEngineNavigation';
import { useShellCommands } from './useShellCommands';
import { directoryPathForSecret, explorerRoute } from '@/router/explorer-route';
import { normalizeVaultError } from '@/domain/vault/errors';

const NO_MOUNTS = [] as const;

export default function AuthenticatedAppShell() {
  const vault = useVaultSession();
  const gateway = useKvV2Gateway();
  return (
    <ShortcutProvider>
      <NavigationHistoryProvider session={vault.session!}>
        <KvSearchProvider
          session={vault.session!}
          gateway={gateway}
          onSessionExpired={vault.expireSession}
        >
          <AuthenticatedWorkspace />
        </KvSearchProvider>
      </NavigationHistoryProvider>
    </ShortcutProvider>
  );
}

function useForgetReplacedMounts(mounts: readonly KvV2Mount[]) {
  const search = useKvSearch();
  const history = useNavigationHistory();
  const previous = useRef(mounts);
  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = mounts;
    if (old === mounts) return;
    for (const mount of old) {
      if (mounts.some((item) => item.path === mount.path && item.accessor === mount.accessor)) continue;
      search.removeMount?.(mount.path);
      history.removeMount?.(mount.path);
    }
  }, [mounts, search, history]);
}

function AuthenticatedWorkspace() {
  const runtimeConfig = useRuntimeConfig();
  const navigate = useNavigate();
  const location = useLocation();
  useWorkspaceTitle(location.pathname, runtimeConfig.environmentName);
  const vault = useVaultSession();
  const toast = useToast();
  const shortcuts = useShortcuts();
  const [managedMount, manageMount] = useState<KvV2Mount>();
  const navigationHistory = useNavigationHistory();
  const queryClient = useQueryClient();
  const session = vault.session!;
  const sessionClock = useSessionClock({
    expiresAt: session.expiresAt,
    leaseDurationSeconds: session.leaseDurationSeconds,
    onExpire: vault.expireSession,
  });
  const renewSession = useCallback(async () => {
    try {
      await vault.renewSession();
      toast.success('Vault session renewed with the TTL returned by Vault.');
    } catch (cause) {
      const error = normalizeVaultError(cause);
      if (error.code === 'aborted' || error.code === 'session-expired') return;
      if (error.code === 'authorization' || error.code === 'invalid-request') {
        toast.warning('Vault could not renew this token. The current session remains active until its existing expiry.');
        return;
      }
      toast.error(error.message, { title: 'Session renewal failed' });
    }
  }, [toast, vault]);
  const revokeSession = useCallback(async () => {
    await vault.revokeSession();
    queryClient.clear();
    navigate('/login', { replace: true, state: { reason: 'revoked' } });
  }, [navigate, queryClient, vault]);
  const [sessionPreferences, setSessionPreferences] = useSessionPreferences();
  useAutoRenewSession({
    enabled: sessionPreferences.autoRenew && session.renewable === true,
    warning: sessionClock.warning,
    leaseKey: `${session.expiresAt ?? ''}:${session.renewedAt ?? ''}`,
    renew: vault.renewSession,
  });
  const engineNavigation = useEngineNavigation();
  const [mountsState, refreshMounts] = useKvMounts(session, engineNavigation.sharedMounts);
  const [vaultSealed, dismissSealedNotice] = useVaultSealedSignal();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const [createMountOpen, setCreateMountOpen] = useState(false);

  const mounts = mountsState.data ?? NO_MOUNTS;
  useForgetReplacedMounts(mounts);
  const explorer = matchPath('/explorer/:mount/*', location.pathname);
  const activeMount = explorer?.params.mount ? decodeURIComponent(explorer.params.mount) : '';
  const activePath = explorer?.params['*'] ?? '';
  const accessCenterActive = location.pathname.startsWith('/access-control');
  const accessNotice = (location.state as { notice?: string } | null)?.notice === 'access-control-denied';
  const showAccessControl = vault.accessControlPermission.state !== 'denied';

  useEffect(() => {
    if (mountsState.status === 'error' && mountsState.error.code === 'session-expired') {
      vault.expireSession();
    }
  }, [mountsState, vault]);

  useEffect(() => {
    setMobileNavigationOpen(false);
  }, [location.pathname, location.search]);

  const signOut = () => {
    vault.signOut();
    navigate('/login', { replace: true });
  };
  const openNavigationPath = useCallback((target: NavigationPath) => {
    navigate(target.kind === 'folder'
      ? explorerRoute(target.mount, target.path)
      : explorerRoute(
          target.mount,
          directoryPathForSecret(target.path),
          target.path,
        ));
  }, [navigate]);
  const commands = useShellCommands({
    mounts,
    activeMount,
    showAccessControl,
    refreshMounts,
    onCreateMount: () => setCreateMountOpen(true),
    onOpenPath: openNavigationPath,
    engines: engineNavigation.engines,
    onEnableEngine: engineNavigation.openEnable,
  });
  useShortcutCommands(commands);
  const context: AuthenticatedShellContextValue = {
    mountsState,
    refreshMounts,
    manageMount,
    engines: engineNavigation.loaded ? engineNavigation.engines : undefined,
    ...engineNavigation.shellActions,
  };

  const sidebarNavigation = {
    mounts,
    vaultHealth: vault.health,
    serverUrl: session.serverUrl,
    activeMount,
    activePath,
    showAccessControl,
    activeAccessCenter: accessCenterActive,
    showActivity: runtimeConfig.auditAvailable,
    activeActivity: location.pathname.startsWith('/activity'),
    activeOverview: location.pathname === '/home',
    engines: engineNavigation.engines,
    activeEngine: engineNavigation.activeEngine,
    favorites: navigationHistory.favorites,
    recents: navigationHistory.recents,
  };
  const closeNavigationThen = <T extends unknown[]>(action: (...args: T) => void) => (...args: T) => {
    setMobileNavigationOpen(false);
    action(...args);
  };

  return (
    <div data-testid="authenticated-app-shell" className="relative flex h-full flex-col bg-background-50">
      <TopBar
        session={session}
        health={vault.health}
        onSignOut={signOut}
        onOpenCommandPalette={shortcuts.openPalette}
        onClearNavigationData={navigationHistory.clearLocalNavigationData}
        remainingLabel={sessionClock.remainingLabel}
        renewal={vault.renewal}
        onRenewSession={renewSession}
        revocation={vault.revocation}
        onRevokeSession={revokeSession}
        onOpenNavigation={() => setMobileNavigationOpen(true)}
        sessionWarning={sessionClock.warning}
        autoRenew={sessionPreferences.autoRenew}
        onAutoRenewChange={(autoRenew) => setSessionPreferences({ autoRenew })}
        onVaultSealed={() => navigate('/unseal')}
      />
      <SessionExpiryBanner
        session={session}
        clock={sessionClock}
        renewal={vault.renewal}
        onRenew={renewSession}
      />
      {vaultSealed && <SealedVaultBanner onDismiss={dismissSealedNotice} />}
      {accessNotice && <AccessNotice />}
      <div className="relative flex min-h-0 flex-1">
        <Sidebar
          {...sidebarNavigation}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((current) => !current)}
          onMountSelect={(mount) => navigate(explorerRoute(mount))}
          onMountManage={manageMount}
          onCreateMount={() => setCreateMountOpen(true)}
          onAccessCenterSelect={() => navigate('/access-control/users')}
          onActivitySelect={() => navigate('/activity')}
          onOverviewSelect={() => navigate('/home')}
          onPathSelect={openNavigationPath}
          onEngineSelect={engineNavigation.selectEngine}
          onEnableEngine={engineNavigation.openEnable}
        />
        <Drawer
          open={mobileNavigationOpen}
          onClose={() => setMobileNavigationOpen(false)}
          title="Vault navigation"
          width="320px"
          side="left"
        >
          <Sidebar
            {...sidebarNavigation}
            mobile
            collapsed={false}
            onToggleCollapse={() => {}}
            onMountSelect={closeNavigationThen((mount: string) => navigate(`/explorer/${encodeURIComponent(mount)}`))}
            onMountManage={closeNavigationThen(manageMount)}
            onCreateMount={closeNavigationThen(() => setCreateMountOpen(true))}
            onAccessCenterSelect={closeNavigationThen(() => navigate('/access-control/users'))}
            onActivitySelect={closeNavigationThen(() => navigate('/activity'))}
            onOverviewSelect={closeNavigationThen(() => navigate('/home'))}
            onPathSelect={closeNavigationThen(openNavigationPath)}
            onEngineSelect={closeNavigationThen(engineNavigation.selectEngine)}
            onEnableEngine={closeNavigationThen(engineNavigation.openEnable)}
          />
        </Drawer>
        <Outlet context={context} />
        <CreateKvMountDialog
          open={createMountOpen}
          existingMountPaths={mounts.map((mount) => mount.path)}
          onClose={() => setCreateMountOpen(false)}
          onCreated={(mount) => {
            setCreateMountOpen(false);
            navigate(`/explorer/${encodeURIComponent(mount)}`);
          }}
        />
        {managedMount && <ManageKvMountDialog mount={managedMount} onClose={() => manageMount(undefined)} />}
        {engineNavigation.dialog}
        <CommandPalette />
        <ShortcutHelp />
      </div>
    </div>
  );
}

function AccessNotice() {
  return (
    <div className="flex items-center gap-2 border-b border-warning-200 bg-warning-50 px-4 py-1.5 text-xs text-warning-700" role="status">
      <i className="ri-shield-user-line shrink-0 text-sm" aria-hidden="true" />
      <span>Your Vault policy does not allow access-control administration.</span>
    </div>
  );
}


function useWorkspaceTitle(pathname: string, environment: string) {
  useEffect(() => {
    const section = pathname.split('/')[1];
    const labels: Readonly<Record<string, string>> = {
      home: 'Overview', explorer: 'KV Explorer', engines: 'Secrets engines',
      'access-control': 'Access Center', activity: 'Activity',
    };
    document.title = [environment, labels[section], 'Vault Console'].filter(Boolean).join(' · ');
    return () => { document.title = 'Vault Console'; };
  }, [pathname, environment]);
}
