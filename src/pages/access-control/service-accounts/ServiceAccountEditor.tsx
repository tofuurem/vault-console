import type { UnwrappedSecretValue } from '@/domain/vault/sensitive-value';
import { useAuthenticatedShell } from '@/app/authenticated-shell';
import { useAccessControlGateway } from '@/application/vault/AccessControlGatewayContext';
import { ensureAppRolePolicy, planAppRoleDirectPolicy } from '@/application/vault/app-role-direct-policy';
import { usePolicyNames } from '@/application/vault/useAccessControlData';
import { compileKvV2Policy } from '@/domain/access-control/kv-v2-policy-compiler';
import type { KvAccessTreeNode } from '@/domain/access-control/effective-access';
import type { KvPermissionLevel } from '@/domain/access-control/permission-presets';
import { useAppRoleGuard } from '@/application/vault/useAppRoleGuard';
import { useVaultSession } from '@/application/vault/VaultSessionContext';
import { useSessionExpiryFromErrors } from '@/application/vault/access-lifecycle/lifecycle-queries';
import { useQueryClient } from '@tanstack/react-query';
import { vaultQueryKeys } from '@/application/query/vault-query-keys';
import type { PolicySource } from '@/domain/access-control/types';
import CustomAccessTarget from '../components/create-user/CustomAccessTarget';
import type { DirectKvAccessRule } from '../components/create-user/access';
import { useState, type FormEvent } from 'react';
import { DraftNavigationGuard } from '@/components/base/useDirtyWorkspaceGuard';
import Button from '@/components/base/Button';
import { Input } from '@/components/base/Input';
import type { VaultSession } from '@/domain/vault/contracts';
import { describeVaultError, normalizeVaultError, VaultError } from '@/domain/vault/errors';
import { APPROLE_FIELDS, validAppRoleName, type AppRoleSettings } from '@/domain/vault/approle';
import { useAppRoleGateway } from '@/application/vault/app-role-gateway';

const DIRECT_SOURCE: PolicySource = { kind: 'user-rule', id: 'app-role-direct', label: 'AppRole direct KV access' };

const DEFAULT_SETTINGS: AppRoleSettings = {
  bind_secret_id: true,
  token_policies: [],
  secret_id_ttl: 3600,
  secret_id_num_uses: 1,
  token_ttl: 900,
  token_max_ttl: 3600,
  secret_id_bound_cidrs: [],
  token_bound_cidrs: [],
};

const LABELS = {
  secret_id_ttl: 'Secret ID lifetime (seconds)',
  secret_id_num_uses: 'Secret ID uses',
  token_ttl: 'Token lifetime (seconds)',
  token_max_ttl: 'Maximum token lifetime (seconds)',
};

function words(value: unknown) {
  return String(value ?? '').split(/[\s,]+/).filter(Boolean);
}

function hasPendingDraft(changed: boolean, review: boolean, busy: boolean, directRules: number) {
  return !(review && busy) && (changed || review || directRules > 0);
}

export default function ServiceAccountEditor({ session, mount, accessor, existing, onSaved, onCancel }: {
  readonly accessor: string;
  readonly session: VaultSession;
  readonly mount: string;
  readonly existing?: { name: string; settings: AppRoleSettings; id?: UnwrappedSecretValue };
  readonly onSaved: (name: string) => void;
  readonly onCancel: () => void;
}) {
  const appRoleGateway = useAppRoleGateway();
  const accessGateway = useAccessControlGateway();
  const { mountsState } = useAuthenticatedShell();
  const [policies] = usePolicyNames(session);
  const original = existing?.settings ?? DEFAULT_SETTINGS;
  const { expireSession, queryCapabilities } = useVaultSession();
  const { verifyRole } = useAppRoleGuard(session, mount, accessor);
  const client = useQueryClient();
  useSessionExpiryFromErrors(expireSession, policies.status === 'error' ? policies.error : null);
  const [directRules, setDirectRules] = useState<readonly DirectKvAccessRule[]>([]);
  const mountRoots: readonly KvAccessTreeNode[] = (mountsState.data ?? []).map((kv) => ({
    id: `${kv.path}:`, label: kv.path, mount: kv.path, path: '', target: 'folder',
  }));
  const setDirectRule = (node: KvAccessTreeNode, level: KvPermissionLevel) => setDirectRules((current) => {
    const other = current.filter((rule) => rule.nodeId !== node.id);
    return level === 'inherited' ? other : [...other, {
      nodeId: node.id, mount: node.mount, path: node.path, target: node.target ?? 'folder', level,
    }];
  });
  const [draft, setDraft] = useState<{name: string; settings: AppRoleSettings}>();
  const [directPolicy, setDirectPolicy] = useState<Awaited<ReturnType<typeof planAppRoleDirectPolicy>>>();
  const [policyWritten, setPolicyWritten] = useState(false);
  const [changed, setChanged] = useState(false);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const initial = draft?.settings ?? original;
  const assigned = draft?.settings.token_policies ?? [];
  const effectivePolicies = directPolicy
    ? [...assigned.filter((policy) => !policy.startsWith(directPolicy.prefix)), directPolicy.name]
    : assigned;
  const prepare = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const name = existing?.name ?? String(fields.get('name') ?? '').trim().toLowerCase();
    if (!validAppRoleName(name)) {
      setError('Enter a role name with letters, numbers, dots, underscores or hyphens.');
      return;
    }
    const tokenPolicies = String(fields.get('policies') ?? '').split(',').map((policy) => policy.trim()).filter(Boolean);
    const missing = policies.status === 'success' && tokenPolicies.find((policy) =>
      !policies.data.includes(policy) && !original.token_policies.includes(policy));
    if (missing) {
      setError('Unknown token policy: ' + missing);
      return;
    }
    if (Number(fields.get('token_max_ttl')) && Number(fields.get('token_ttl')) > Number(fields.get('token_max_ttl'))) {
      setError('Token lifetime cannot exceed the maximum token lifetime.');
      return;
    }
    setPolicyWritten(false);
    setDraft({
      name,
      settings: {
        bind_secret_id: original.bind_secret_id,
        token_no_default_policy: original.token_no_default_policy,
        token_policies: [...new Set(tokenPolicies)],
        secret_id_ttl: Number(fields.get('secret_id_ttl')),
        secret_id_num_uses: Number(fields.get('secret_id_num_uses')),
        token_ttl: Number(fields.get('token_ttl')),
        token_max_ttl: Number(fields.get('token_max_ttl')),
        secret_id_bound_cidrs: words(fields.get('secret_id_bound_cidrs')),
        token_bound_cidrs: words(fields.get('token_bound_cidrs')),
      },
    });
    setError('');
    setBusy(true);
    try {
      const path = 'auth/' + mount + '/role/' + name;
      const caps = await queryCapabilities([path]).catch((cause: unknown) => {
        if (normalizeVaultError(cause).code === 'authorization') return undefined;
        throw cause;
      });
      const grants = caps?.[path];
      if (grants && (grants.includes('deny') || !grants.some((grant) =>
        grant === 'root' || grant === 'update' || (!existing && grant === 'create')))) {
        setError('Your token cannot save this AppRole.');
        return;
      }
      setDirectPolicy(directRules.length === 0 ? undefined : await planAppRoleDirectPolicy(
        mount, name, compileKvV2Policy(directRules.map((rule) => ({ ...rule, source: DIRECT_SOURCE }))).hcl,
      ));
      setReview(true);
    } catch (cause) {
      if (cause instanceof VaultError) setError(describeVaultError(cause));
      else setError('Could not prepare the KV policy. Check the selected paths and use a secure connection to Vault Console.');
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    try {
      const signal = await verifyRole(draft.name, existing?.settings, existing?.id);
      signal.throwIfAborted();
      if (directPolicy) {
        await ensureAppRolePolicy(accessGateway, session, directPolicy, signal);
        signal.throwIfAborted();
        setPolicyWritten(true);
        void client.invalidateQueries({ queryKey: vaultQueryKeys.policies() });
        // A policy write can take time. Do not overwrite a concurrent role edit.
        await verifyRole(draft.name, existing?.settings, existing?.id);
        signal.throwIfAborted();
      }
      await appRoleGateway.saveRole(session, mount, draft.name, {
        ...draft.settings,
        token_policies: effectivePolicies,
      });
      if (signal.aborted) return;
      onSaved(draft.name);
    } catch (cause) {
      if (normalizeVaultError(cause).code === 'session-expired') expireSession();
      setError(describeVaultError(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="max-w-2xl space-y-4 rounded-lg border border-background-200 bg-background-50 p-4">
      <DraftNavigationGuard dirty={hasPendingDraft(changed, review, busy, directRules.length)} />
      <h2 className="text-sm font-semibold">{existing ? 'Edit service account' : 'Create service account'}</h2>
      {review && draft ? (
        <div className="space-y-3">
          <AccountReview mount={mount} name={draft.name} settings={draft.settings} effectivePolicies={effectivePolicies} directPolicy={directPolicy} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => setReview(false)}>Back</Button>
            <Button loading={busy} variant="primary" onClick={() => void apply()}>Apply</Button>
          </div>
        </div>
      ) : (
        <form id="service-account-settings" onChangeCapture={() => setChanged(true)} className="space-y-3" onSubmit={(event) => void prepare(event)}>
          <Input label="Role name" name="name" required disabled={Boolean(existing)} defaultValue={existing?.name ?? draft?.name} monospace />
          <Input label="Token policies" name="policies" defaultValue={initial.token_policies.join(', ')} hint="Enter existing ACL policy names separated by commas." monospace />
          <div className="grid gap-3 sm:grid-cols-2">
            {APPROLE_FIELDS.map((field) => <Input key={field} label={LABELS[field]} name={field} type="number" min={0} step={1} defaultValue={initial[field]} required />)}
            <Input name="secret_id_bound_cidrs" label="Secret ID CIDRs" defaultValue={initial.secret_id_bound_cidrs.join(', ')} monospace />
            <Input name="token_bound_cidrs" label="Token CIDRs" defaultValue={initial.token_bound_cidrs.join(', ')} monospace />
          </div>
          <p className="text-xs text-foreground-600">Zero means unlimited Secret ID uses or lifetime. A token lifetime of zero uses the Vault default.</p>

        </form>
      )}
      {!review && (
        <>
          <ServiceAccountAccessOptions policies={policies.data ?? []} mounts={mountRoots} rules={directRules} onChange={setDirectRule} />
          <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={onCancel}>Cancel</Button><Button type="submit" form="service-account-settings" loading={busy} variant="primary">Review</Button></div>
        </>
      )}
      {error && <p role="alert" className="text-xs text-danger-700">{error}
        {policyWritten && ' The generated policy is available in Vault. Retry Apply to finish assigning it.'}
      </p>}
    </section>
  );
}


function ServiceAccountAccessOptions({ policies, mounts, rules, onChange }: {
  readonly policies: readonly string[];
  readonly mounts: readonly KvAccessTreeNode[];
  readonly rules: readonly DirectKvAccessRule[];
  readonly onChange: (node: KvAccessTreeNode, level: KvPermissionLevel) => void;
}) {
  return (
    <>
      {policies.length > 0 && (
        <details className="text-xs">
          <summary>Available token policies</summary>
          <p className="mt-1 break-words font-mono">{policies.join(', ')}</p>
        </details>
      )}
      {mounts.length > 0 && (
        <details className="space-y-2 text-xs">
          <summary>Add direct KV access</summary>
          <CustomAccessTarget mounts={mounts} source={DIRECT_SOURCE} directRules={rules} onDirectRuleChange={onChange} />
        </details>
      )}
    </>
  );
}

function AccountReview({ mount, name, settings, effectivePolicies, directPolicy }: {
  readonly mount: string;
  readonly name: string;
  readonly settings: AppRoleSettings;
  readonly effectivePolicies: readonly string[];
  readonly directPolicy?: Awaited<ReturnType<typeof planAppRoleDirectPolicy>>;
}) {
  return (
    <>
      <p className="break-all text-sm"><strong>Review</strong> · {mount}/{name}</p>
      <dl className="grid min-w-0 grid-cols-1 gap-2 text-xs">
        <div><dt>Token policies</dt><dd className="break-all font-mono">{effectivePolicies.join(', ') || (settings.token_no_default_policy ? 'None' : 'Vault defaults')}</dd></div>
        <div><dt>Secret ID required</dt><dd>{settings.bind_secret_id ? 'Yes' : 'No'}</dd></div>
        <div><dt>Include default policy</dt><dd>{settings.token_no_default_policy ? 'No' : 'Yes'}</dd></div>
        {APPROLE_FIELDS.map((field) => <div key={field}><dt>{LABELS[field]}</dt><dd>{settings[field]}</dd></div>)}
        <div><dt>Secret ID CIDRs</dt><dd>{settings.secret_id_bound_cidrs.join(', ') || 'Any'}</dd></div>
        <div><dt>Token CIDRs</dt><dd>{settings.token_bound_cidrs.join(', ') || 'Any'}</dd></div>
      </dl>
      {directPolicy && (
        <details open className="text-xs">
          <summary>Direct KV policy · {directPolicy.name}</summary>
          <p className="my-2">This assignment replaces the previous generated policy for this account.</p>
          <pre className="overflow-auto rounded bg-background-100 p-2">{directPolicy.policy}</pre>
        </details>
      )}
    </>
  );
}
