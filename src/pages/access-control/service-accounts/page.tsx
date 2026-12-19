import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useVaultSession } from '@/application/vault/VaultSessionContext';
import { useAppRolePermissions } from '@/application/vault/useAppRolePermissions';
import { useAuthMounts } from '@/application/vault/useAccessControlData';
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

function AccountProfile({ session, mount, name, onDeleted }: {
  readonly session: VaultSession;
  readonly mount: string;
  readonly name: string;
  readonly onDeleted: () => void;
}) {
  const appRoleGateway = useAppRoleGateway();
  const queryClient = useQueryClient();
  const permissions = useAppRolePermissions(mount, name);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const role = useQuery({
    queryKey: ['vault', 'approle', mount, name],
    queryFn: ({ signal }) => appRoleGateway.readRole(session, mount, name, signal),
    retry: false,
  });
  const remove = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || new FormData(event.currentTarget).get('confirmation') !== name) return;
    setBusy(true);
    try {
      await appRoleGateway.deleteRole(session, mount, name);
      await queryClient.invalidateQueries({ queryKey: ['vault', 'approle-list', mount] });
      await queryClient.invalidateQueries({ queryKey: ['vault', 'secret-access-snapshot'] });
      onDeleted();
    } catch (cause) {
      setError(describeVaultError(normalizeVaultError(cause)));
      setBusy(false);
    }
  };
  return (
    <article className="space-y-4">
      <h2 className="break-all font-mono text-sm font-semibold">{mount}/{name}</h2>
      {role.error && <p className="text-xs" role="status">{describeVaultError(normalizeVaultError(role.error))}</p>}
      {role.data && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="break-all text-xs">Token policies · {role.data.token_policies.join(', ') || 'Vault defaults'}</p>
          {permissions.edit && <Button size="sm" onClick={() => setEditing(true)}>Edit service account</Button>}
          {permissions.delete && <Button size="sm" onClick={() => setConfirmDelete(true)}>Delete service account</Button>}
        </div>
      )}
      {editing && role.data && <ServiceAccountEditor session={session} mount={mount} existing={{ name, settings: role.data }}
        onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); void role.refetch(); void queryClient.invalidateQueries({ queryKey: ['vault', 'secret-access-snapshot'] }); }} />}
      {confirmDelete && (
        <form onSubmit={(event) => void remove(event)} className="max-w-xl space-y-3 rounded-lg border border-danger-200 p-4 text-xs">
          <p>Deleting this AppRole prevents new logins. Previously issued tokens can remain active.</p>
          <Input name="confirmation" label={`Type ${name} to confirm`} required autoComplete="off" />
          <div className="flex gap-2"><Button disabled={busy} onClick={() => setConfirmDelete(false)}>Cancel</Button><Button type="submit" variant="danger" loading={busy}>Delete AppRole</Button></div>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      <ServiceAccountCredentials session={session} mount={mount} name={name} settings={role.data} permissions={permissions} />
    </article>
  );
}

function RoleList({ session, mount, onOpen }: {
  readonly session: VaultSession; readonly mount: string; readonly onOpen: (name: string) => void;
}) {
  const appRoleGateway = useAppRoleGateway();
  const [search, setSearch] = useState('');
  const roles = useQuery({
    queryKey: ['vault', 'approle-list', mount],
    queryFn: ({ signal }) => appRoleGateway.listRoles(session, mount, signal),
    retry: false,
  });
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
  const [mounts] = useAuthMounts(session!);
  const [creating, setCreating] = useState(false);
  const [mountError, setMountError] = useState('');
  const queryClient = useQueryClient();
  const paths = (mounts.data ?? []).filter((entry) => entry.type === 'approle').map((entry) => entry.path);
  const mount = normalizeKvMountPath(params.get('mount') ?? paths[0] ?? '');
  const name = params.get('role')?.toLowerCase();
  const validMount = !kvMountPathError(mount);
  const selectMount = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const path = normalizeKvMountPath(String(new FormData(event.currentTarget).get('mount') ?? ''));
    const failure = kvMountPathError(path);
    setMountError(failure ?? '');
    if (failure) return;
    setCreating(false);
    setParams({ mount: path });
  };
  const openRole = (role: string) => setParams({ mount, role });
  return (
    <main id="main-content" tabIndex={-1} className="flex min-w-0 flex-1">
      <AccessCenterShell activeSection="service-accounts" onSectionSelect={(section) => navigate(`/access-control/${section}`)}>
        <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          <h1 className="text-base font-semibold">Service accounts</h1>
          <form onSubmit={selectMount} className="flex flex-wrap items-end gap-2">
            <Input key={mount} name="mount" label="AppRole auth mount" defaultValue={mount} list="approle-mounts" error={mountError} placeholder="approle" required monospace />
            <datalist id="approle-mounts">{paths.map((path) => <option key={path} value={path} />)}</datalist>
            <Button type="submit">Select mount</Button>
          </form>
          {!validMount && <p className="text-sm">Choose an enabled AppRole mount. Your Vault administrator can provide its path if it is unavailable in the list.</p>}
          {validMount && (creating ? (
            <ServiceAccountEditor key={mount} mount={mount} session={session!} onCancel={() => setCreating(false)} onSaved={(role) => {
              void queryClient.invalidateQueries({ queryKey: ['vault', 'approle-list', mount] });
              void queryClient.invalidateQueries({ queryKey: ['vault', 'secret-access-snapshot'] });
              setCreating(false);
              openRole(role);
            }} />
          ) : name ? (
            <>
              <Button size="sm" onClick={() => setParams({ mount })}>Back to service accounts</Button>
              <AccountProfile key={`${mount}/${name}`} session={session!} mount={mount} name={name} onDeleted={() => setParams({ mount })} />
            </>
          ) : (
            <>
              <Button variant="primary" onClick={() => setCreating(true)}>Create service account</Button>
              <RoleList session={session!} mount={mount} onOpen={openRole} />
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
