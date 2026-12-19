import { useState, type FormEvent } from 'react';
import { mapWithConcurrency } from '@/shared/async/map-with-concurrency';
import { useQuery } from '@tanstack/react-query';
import Button from '@/components/base/Button';
import { Input } from '@/components/base/Input';
import { useVaultSession } from '@/application/vault/VaultSessionContext';
import type { VaultSession } from '@/domain/vault/contracts';
import { describeVaultError, normalizeVaultError } from '@/domain/vault/errors';
import type { UnwrappedSecretValue, VaultWrappingToken } from '@/domain/vault/sensitive-value';
import type { AppRoleSettings, AppRoleIssuance } from '@/domain/vault/approle';
import { useAppRoleGateway } from '@/application/vault/app-role-gateway';

function CopyCredential({ label, credential }: {
  readonly label: string;
  readonly credential: UnwrappedSecretValue | VaultWrappingToken;
}) {
  const [reveal, setReveal] = useState(false);
  const [status, setStatus] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(credential.reveal());
      setStatus('Copied');
    } catch {
      setStatus('Clipboard unavailable. Reveal the value to copy it manually.');
    }
  };
  return (
    <div className="space-y-2">
      <Input label={label} type={reveal ? 'text' : 'password'} value={credential.reveal()} autoComplete="off" data-1p-ignore readOnly monospace />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => setReveal(!reveal)}>{reveal ? 'Hide' : 'Reveal'} {label}</Button>
        <Button size="sm" onClick={() => void copy()}>Copy {label}</Button>
        <span className="text-xs" role="status">{status}</span>
      </div>
    </div>
  );
}



function Issuance({ accessor, details, onLookup, onRevoke, disabled }: {
  readonly accessor: string;
  readonly details?: AppRoleIssuance;
  readonly onLookup: () => void;
  readonly onRevoke?: () => void;
  readonly disabled: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <li className="space-y-2 border-t border-background-200 py-3 text-xs">
      <p className="break-all font-mono">{accessor}</p>
      {details && <p>{details.recipient || 'Unlabelled'} · expires {details.expires || 'never'} · uses {details.uses || 'unlimited'}</p>}
      <div className="flex flex-wrap gap-2">
        {!details && <Button size="sm" disabled={disabled} onClick={onLookup}>View issuance</Button>}
        {onRevoke && <Button size="sm" disabled={disabled} variant={confirm ? 'danger' : 'ghost'} onClick={confirm ? onRevoke : () => setConfirm(true)}>
          {confirm ? 'Confirm revoke Secret ID' : 'Revoke Secret ID'}
        </Button>}
        {confirm && <Button size="sm" disabled={disabled} onClick={() => setConfirm(false)}>Cancel</Button>}
      </div>
      {confirm && <p role="status">This blocks new logins with this Secret ID. Tokens already issued can remain active.</p>}
    </li>
  );
}

function finiteDefault(limit: number | undefined, fallback: number) {
  return limit ? Math.min(limit, fallback) : fallback;
}

export default function ServiceAccountCredentials({ session, mount, name, settings, permissions }: {
  readonly session: VaultSession;
  readonly mount: string;
  readonly name: string;
  readonly settings?: AppRoleSettings;
  readonly permissions: { readonly roleId: boolean; readonly issue: boolean; readonly revoke: boolean };
}) {
  const appRoleGateway = useAppRoleGateway();
  const { expireSession } = useVaultSession();
  const [roleId, setRoleId] = useState<UnwrappedSecretValue>();
  const [wrapped, setWrapped] = useState<VaultWrappingToken>();
  const [recipientFilter, setRecipientFilter] = useState('');
  const [expiryFilter, setExpiryFilter] = useState('any');
  const [details, setDetails] = useState<Readonly<Record<string, AppRoleIssuance>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const accessors = useQuery({
    queryKey: ['vault', 'approle-secret-id-accessors', mount, name],
    queryFn: ({ signal }) => appRoleGateway.listSecretIds(session, mount, name, signal),
    retry: false,
  });

  const execute = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      const failure = normalizeVaultError(cause);
      if (failure.code === 'session-expired') expireSession();
      setError(describeVaultError(failure));
    } finally {
      setBusy(false);
    }
  };

  const loadDetails = () => void execute(async () => {
    const all = await mapWithConcurrency(accessors.data ?? [], 4, async (accessor) =>
      [accessor, await appRoleGateway.readSecretId(session, mount, name, accessor)] as const);
    setDetails(Object.fromEntries(all));
  });
  const issuances = filterIssuances(accessors.data ?? [], details, recipientFilter, expiryFilter);

  const issue = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void execute(async () => {
      setWrapped(await appRoleGateway.issue(session, mount, name, String(fields.get('recipient')).trim(), Number(fields.get('ttl')), Number(fields.get('uses'))));
      await accessors.refetch();
    });
  };
  return (
    <section className="max-w-2xl space-y-4 rounded-lg border border-background-200 bg-background-50 p-4">
      <h2 className="text-sm font-semibold">Credentials</h2>
      {permissions.roleId && (roleId ? <CopyCredential label="Role ID" credential={roleId} /> : (
        <Button disabled={busy} onClick={() => void execute(async () => setRoleId(await appRoleGateway.roleId(session, mount, name)))}>Get Role ID</Button>
      ))}
      {permissions.issue && (wrapped ? (
        <div className="space-y-3 rounded-lg border border-warning-200 bg-warning-50 p-3 text-xs">
          <p>The wrapping token can be opened once within five minutes. Send it separately from the Role ID. The recipient can open it in /unwrap or configure Vault Agent with the expected issuance path.</p>
          <p className="break-all">Expected issuance path · <code>auth/{mount}/role/{name}/secret-id</code></p>
          <CopyCredential label="Wrapping token" credential={wrapped} />
          <Button onClick={() => setWrapped(undefined)}>Clear wrapping token</Button>
        </div>
      ) : (
        <form className="space-y-3" onSubmit={issue}>
          <Input name="recipient" label="Recipient label" hint="Vault records this label in its audit log. Use an instance name." required maxLength={80} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input name="ttl" label="Secret ID lifetime (seconds)" type="number" min={1} max={settings?.secret_id_ttl || undefined} defaultValue={finiteDefault(settings?.secret_id_ttl, 3600)} required />
            <Input name="uses" label="Secret ID uses" type="number" min={1} max={settings?.secret_id_num_uses || undefined} defaultValue={1} required />
          </div>
          <Button type="submit" variant="primary" loading={busy}>Issue wrapped Secret ID</Button>
          <p className="text-xs text-foreground-600">For rotation, issue a replacement, install it on the application and then revoke the previous Secret ID.</p>
        </form>
      ))}
      {error && <p role="alert" className="text-xs text-danger-700">{error}</p>}
      <details className="text-xs">
        <summary>Vault Agent configuration</summary>
        <pre className="mt-2 overflow-auto rounded bg-background-100 p-2">{`auto_auth {
  method "approle" {
    mount_path = "auth/${mount}"
    config = {
      role_id_file_path = "/run/vault/role-id"
      secret_id_file_path = "/run/vault/wrapping-token"
      secret_id_response_wrapping_path = "auth/${mount}/role/${name}/secret-id"
    }
  }
}`}</pre>
      </details>
      <h3 className="text-sm font-semibold">Issued Secret IDs</h3>
      {accessors.isPending && <p role="status" className="text-xs">Loading issuances…</p>}
      {accessors.error && <p role="alert" className="text-xs">{describeVaultError(normalizeVaultError(accessors.error))}</p>}
      {accessors.data?.length === 0 && <p className="text-xs">No active Secret IDs were returned.</p>}
      {Boolean(accessors.data?.length) && (
        <IssuanceFilters recipient={recipientFilter} expiry={expiryFilter} onRecipient={setRecipientFilter}
          onExpiry={setExpiryFilter} loadDetails={loadDetails} disabled={busy} />
      )}
      <ul>
        {issuances.map((accessor) => (
          <Issuance key={accessor} accessor={accessor} details={details[accessor]} disabled={busy}
            onLookup={() => void execute(async () => {
              const entry = await appRoleGateway.readSecretId(session, mount, name, accessor);
              setDetails((current) => ({ ...current, [accessor]: entry }));
            })}
            onRevoke={permissions.revoke ? () => void execute(async () => {
              await appRoleGateway.revoke(session, mount, name, accessor);
              await accessors.refetch();
            }) : undefined}
          />
        ))}
      </ul>
    </section>
  );
}


function filterIssuances(accessors: readonly string[], details: Readonly<Record<string, AppRoleIssuance>>, recipient: string, expiry: string) {
  const search = recipient.trim().toLowerCase();
  const tomorrow = Date.now() + 86_400_000;
  return accessors.filter((accessor) => {
    const metadata = details[accessor];
    if (search && !metadata?.recipient.toLowerCase().includes(search)) return false;
    if (expiry === 'any') return true;
    if (!metadata) return false;
    return expiry === 'day' ? Date.parse(metadata.expires) <= tomorrow : !metadata.expires || metadata.expires.startsWith('0001-');
  });
}

function IssuanceFilters({ recipient, expiry, onRecipient, onExpiry, loadDetails, disabled }: {
  readonly recipient: string;
  readonly expiry: string;
  readonly onRecipient: (value: string) => void;
  readonly onExpiry: (value: string) => void;
  readonly loadDetails: () => void;
  readonly disabled: boolean;
}) {
  return (
    <details className="space-y-2 text-xs">
      <summary>Filter issuances</summary>
      <p>Load issuance details to search labels or filter by expiration.</p>
      <div className="flex flex-wrap items-end gap-2">
        <Input label="Find recipients" value={recipient} onChange={(event) => onRecipient(event.target.value)} />
        <label className="grid gap-1">Expiration
          <select value={expiry} onChange={(event) => onExpiry(event.target.value)}
            className="h-11 rounded border border-background-300 bg-background-50 px-2 sm:h-8">
            <option value="any">Any</option>
            <option value="day">Within one day</option>
            <option value="never">No expiry</option>
          </select>
        </label>
        <Button size="sm" disabled={disabled} onClick={loadDetails}>Load issuance details</Button>
      </div>
    </details>
  );
}
