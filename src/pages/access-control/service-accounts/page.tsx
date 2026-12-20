import type { UnwrappedSecretValue } from '@/domain/vault/sensitive-value';
import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useVaultSession } from '@/application/vault/VaultSessionContext';
import { useAppRolePermissions } from '@/application/vault/useAppRolePermissions';
import { useAuthenticatedShell } from '@/app/authenticated-shell';
import { vaultQueryKeys } from '@/application/query/vault-query-keys';
import { useSessionExpiryFromErrors } from '@/application/vault/access-lifecycle/lifecycle-queries';
import { appRoleKeys, useAppRoleGuard } from '@/application/vault/useAppRoleGuard';
import { validAppRoleName, type AppRoleSettings } from '@/domain/vault/approle';
import Button from '@/components/base/Button';
import { Input } from '@/components/base/Input';
import type { VaultSession } from '@/domain/vault/contracts';
import { describeVaultError, normalizeVaultError } from '@/domain/vault/errors';
import { kvMountPathError, normalizeKvMountPath } from '@/domain/vault/kv-mount';
import { useAppRoleGateway } from '@/application/vault/app-role-gateway';
import AppRoleGatewayProvider from '@/application/vault/AppRoleGatewayProvider';
import AccessCenterShell from '../components/AccessCenterShell';
import ServiceAccountCredentials from './ServiceAccountCredentials';
import ServiceAccountEditor from './ServiceAccountEditor';

function useRefreshAccount(mount: string) {
  const client = useQueryClient();
  return (name: string, removed = false) => {
    const account = { queryKey: appRoleKeys.account(mount, name) };
    if (removed) client.removeQueries(account);
    else void client.invalidateQueries(account);
    for (const queryKey of [appRoleKeys.list(mount), vaultQueryKeys.secretAccessSnapshot(), vaultQueryKeys.policyRecords(), vaultQueryKeys.policies()]) {
      void client.invalidateQueries({ queryKey });
    }
  };
}

function AccountActions({ settings, busy, permissions, begin }: {
  readonly settings: AppRoleSettings;
  readonly busy: boolean;
  readonly permissions: ReturnType<typeof useAppRolePermissions>;
  readonly begin: (kind: 'edit' | 'delete', settings: AppRoleSettings) => Promise<void>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="break-all text-xs">Token policies · {settings.token_policies.join(', ') || (settings.token_no_default_policy ? 'None' : 'Vault defaults')}</p>
      {permissions.edit && <Button size="sm" disabled={busy} onClick={() => void begin('edit', settings)}>Edit service account</Button>}
      {permissions.delete && <Button size="sm" disabled={busy} onClick={() => void begin('delete', settings)}>Delete service account</Button>}
    </div>
  );
}

function AccountProfile({ session, mount, accessor, name, onDeleted }: {
  readonly accessor: string;
  readonly session: VaultSession;
  readonly mount: string;
  readonly name: string;
  readonly onDeleted: () => void;
}) {
  const appRoleGateway = useAppRoleGateway();
  const refresh = useRefreshAccount(mount);
  const { expireSession } = useVaultSession();
  const { verifyRole } = useAppRoleGuard(session, mount, accessor);
  const permissions = useAppRolePermissions(mount, name);
  const [roleId, setRoleId] = useState<UnwrappedSecretValue>();
  const [action, setAction] = useState<{ kind: 'edit' | 'delete'; settings: AppRoleSettings; id?: UnwrappedSecretValue }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const role = useQuery({
    queryKey: appRoleKeys.account(mount, name),
    enabled: !permissions.pending && permissions.read,
    staleTime: 0,
    queryFn: ({ signal }) => appRoleGateway.readRole(session, mount, name, signal),
    retry: false,
  });
  useSessionExpiryFromErrors(expireSession, role.error);
  const begin = async (kind: 'edit' | 'delete', settings: AppRoleSettings) => {
    setBusy(true);
    setError('');
    try {
      // Snapshot the instance before review. Keep the ID out of persisted and query state.
      const id = roleId ?? (permissions.roleId ? await appRoleGateway.roleId(session, mount, name) : undefined);
      setAction({ kind, settings, id });
    } catch (cause) {
      const failure = normalizeVaultError(cause);
      if (failure.code === 'session-expired') expireSession();
      setError(describeVaultError(failure));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || action?.kind !== 'delete' || !permissions.delete || new FormData(event.currentTarget).get('confirmation') !== name) return;
    setBusy(true);
    try {
      const signal = await verifyRole(name, action.settings, action.id);
      signal.throwIfAborted();
      await appRoleGateway.deleteRole(session, mount, name);
      if (signal.aborted) return;
      refresh(name, true);
      onDeleted();
    } catch (cause) {
      if (normalizeVaultError(cause).code === 'session-expired') expireSession();
      setError(describeVaultError(cause));
      setBusy(false);
    }
  };
  return (
    <article className="space-y-4">
      <h2 className="break-all font-mono text-sm font-semibold">{mount}/{name}</h2>
      {role.error && <p className="text-xs" role="status">{describeVaultError(normalizeVaultError(role.error))}</p>}
      {role.data && !role.error && !action && (
        <AccountActions settings={role.data} busy={busy} permissions={permissions} begin={begin} />
      )}
      {!action && error && <p role="alert">{error}</p>}
      {action && !action.id && <p role="status">Role ID is unavailable. Only settings can be compared. Check that this role has not been replaced.</p>}
      {action?.kind === 'edit' && <ServiceAccountEditor session={session} mount={mount} accessor={accessor} existing={{ name, settings: action.settings, id: action.id }}
        onCancel={() => setAction(undefined)} onSaved={() => { setAction(undefined); refresh(name); }} />}
      {action?.kind === 'delete' && (
        <form onSubmit={(event) => void remove(event)} className="max-w-xl space-y-3 rounded-lg border border-danger-200 p-4 text-xs">
          <p>Deleting this AppRole prevents new logins. Previously issued tokens can remain active.</p>
          <Input name="confirmation" label={`Type ${name} to confirm`} required autoComplete="off" />
          <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={() => { setError(''); setAction(undefined); }}>Cancel</Button><Button type="submit" variant="danger" loading={busy}>Delete AppRole</Button></div>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      <div hidden={Boolean(action)}>
        {permissions.pending || (permissions.read && role.isPending)
          ? <p role="status" className="text-xs">Loading role and permissions…</p>
          : (!role.error || normalizeVaultError(role.error).code === 'authorization') && (
            <ServiceAccountCredentials session={session} mount={mount} mountAccessor={accessor} name={name}
              settings={role.data} permissions={permissions} roleId={roleId} setRoleId={setRoleId} />
          )}
      </div>
    </article>
  );
}

function RoleList({ session, mount, onOpen }: {
  readonly session: VaultSession; readonly mount: string; readonly onOpen: (name: string) => void;
}) {
  const appRoleGateway = useAppRoleGateway();
  const [search, setSearch] = useState('');
  const roles = useQuery({
    queryKey: appRoleKeys.list(mount),
    queryFn: ({ signal }) => appRoleGateway.listRoles(session, mount, signal),
    retry: false,
  });
  const { expireSession } = useVaultSession();
  useSessionExpiryFromErrors(expireSession, roles.error);
  const visible = roles.data?.filter((name) => name.toLowerCase().includes(search.toLowerCase()));
  return (
    <section className="max-w-xl space-y-3">
      <Input label="Find service accounts" value={search} onChange={(event) => setSearch(event.target.value)} />
      {roles.isPending && <p role="status" className="text-xs">Loading service accounts…</p>}
      {roles.error && <p role="alert" className="text-xs">{describeVaultError(normalizeVaultError(roles.error))}</p>}
      {visible?.length === 0 && <p className="text-xs">No matching service accounts.</p>}
      <ul className="divide-y divide-background-200">
        {visible?.map((name) => <li key={name}><button type="button" className="min-h-11 w-full break-all px-2 text-left font-mono text-sm hover:bg-background-100" onClick={() => onOpen(name)}>{name}</button></li>)}
      </ul>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
        if (name) onOpen(name);
      }}>
        <Input name="name" label="Open by role name" required hint="Use a known name if Vault does not grant list access." monospace />
        <Button type="submit">Open role</Button>
      </form>
    </section>
  );
}

function ServiceAccountsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { session } = useVaultSession();
  const { appRoleMounts, enginesError, refreshEngines } = useAuthenticatedShell();
  const creating = params.get('create') === '1' && !params.has('role');
  const [mountError, setMountError] = useState('');
  const paths = (appRoleMounts ?? []).map((entry) => entry.path);
  const mount = normalizeKvMountPath(params.get('mount') ?? paths[0] ?? '');
  const name = params.get('role')?.toLowerCase();
  const selected = !kvMountPathError(mount) && appRoleMounts?.find((entry) => entry.path === mount);
  const refresh = useRefreshAccount(mount);
  const selectMount = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const path = normalizeKvMountPath(String(new FormData(event.currentTarget).get('mount') ?? ''));
    const failure = kvMountPathError(path);
    setMountError(failure ?? '');
    if (failure) return;
    setParams({ mount: path });
  };
  const openRole = (role: string) => setParams({ mount, role });
  return (
    <main id="main-content" tabIndex={-1} className="flex min-w-0 flex-1">
      <AccessCenterShell activeSection="service-accounts" onSectionSelect={(section) => navigate(`/access-control/${section}`)}>
        <div className="min-w-0 flex-1 space-y-4 overflow-y-auto [overflow-wrap:anywhere] [&_form>div]:min-w-0 [&_form>div]:max-w-full p-4 sm:p-5">
          <h2 className="text-base font-semibold">Service accounts</h2>
          <form onSubmit={selectMount} className="flex flex-wrap items-end gap-2">
            <Input key={mount} name="mount" label="AppRole auth mount" defaultValue={mount} list="approle-mounts" error={mountError} placeholder="approle" required monospace />
            <datalist id="approle-mounts">{paths.map((path) => <option key={path} value={path} />)}</datalist>
            <Button type="submit">Select mount</Button>
          </form>
          {!selected && (appRoleMounts || enginesError ? (
            <div className="space-y-2 text-sm">
              <p role="status">{enginesError || 'Choose an enabled AppRole mount visible to your token.'}</p>
              <Button size="sm" onClick={refreshEngines}>Refresh mounts</Button>
            </div>
          ) : <p role="status" className="text-xs">Loading AppRole mounts…</p>)}
          {selected && (creating ? (
            <ServiceAccountEditor key={selected.accessor} mount={mount} accessor={selected.accessor} session={session!} onCancel={() => setParams({ mount })} onSaved={(role) => {
              refresh(role);
              setParams({ mount, role }, { replace: true });
            }} />
          ) : name ? (
            <>
              <Button size="sm" onClick={() => setParams({ mount })}>Back to service accounts</Button>
              {validAppRoleName(name) ? (
                <AccountProfile key={selected.accessor + '/' + name} session={session!} mount={mount} accessor={selected.accessor} name={name} onDeleted={() => setParams({ mount })} />
              ) : <p role="alert" className="text-sm">Unsupported AppRole name. Check the role name and try again.</p>}
            </>
          ) : (
            <>
              <Button variant="primary" onClick={() => setParams({ mount, create: '1' })}>Create service account</Button>
              <RoleList key={selected.accessor} session={session!} mount={mount} onOpen={openRole} />
            </>
          ))}
        </div>
      </AccessCenterShell>
    </main>
  );
}

export default function ServiceAccountsRoute() {
  return <AppRoleGatewayProvider><ServiceAccountsPage /></AppRoleGatewayProvider>;
}
