import { useRef, useState, type FormEvent } from 'react';

import { useDisableEngine, type EngineRemovalTarget } from '@/application/engines/useSecretEngines';
import { describeVaultError, normalizeVaultError } from '@/domain/vault/errors';
import Button from '@/components/base/Button';
import { Input } from '@/components/base/Input';

export default function DeleteMountForm({ target, enabled, onDeleted, onPendingChange }: {
  readonly target: EngineRemovalTarget;
  readonly enabled: boolean;
  readonly onPendingChange?: (pending: boolean) => void;
  readonly onDeleted: () => void;
}) {
  const [confirmation, setConfirmation] = useState('');
  const submitted = useRef(false);
  const { mutation, permission } = useDisableEngine(target, enabled);
  const kv = target.kind === 'kv-v2';
  const phrase = kv ? `DELETE ${target.path}/` : target.path;
  const action = kv ? 'Delete entire KV storage' : 'Disable engine';
  const denied = permission.data?.state === 'denied';
  const error = mutation.error && normalizeVaultError(mutation.error);
  const canSubmit = Boolean(permission.data && !denied && confirmation === phrase && !mutation.isPending);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || submitted.current) return;
    submitted.current = true;
    onPendingChange?.(true);
    try {
      await mutation.mutateAsync();
      onDeleted();
    } catch {
      setConfirmation('');
    } finally {
      submitted.current = false;
      onPendingChange?.(false);
    }
  };
  return (
    <section className="space-y-3 rounded-lg border border-danger-200 bg-danger-50/50 p-3">
      <h4 className="text-sm font-semibold text-danger-700">{action}</h4>
      <p className="break-words text-xs leading-5 text-foreground-700">
        Vault permanently removes <span className="font-mono">{target.path}/</span> and its configuration.
        {kv ? ' This includes all keys, versions and metadata, even items you cannot see.' : ' Vault also revokes its leases.'}
        {' '}This action cannot be undone.
      </p>
      {kv && <p className="text-xs text-foreground-700">Existing ACL policies may still refer to this path. Review them before reusing it.</p>}
      {permission.isPending && <p role="status" className="text-xs">Checking permissions…</p>}
      {denied && <p role="status" className="text-xs text-foreground-700">Delete requires permission on <code>sys/mounts/{target.path}</code>.</p>}
      {permission.data?.state === 'unknown' && <p className="text-xs">Permissions could not be verified. Vault will evaluate the request.</p>}
      {permission.error && <p role="alert" className="text-xs">{describeVaultError(normalizeVaultError(permission.error))}</p>}
      {!denied && (
        <form onSubmit={(event) => void submit(event)} className="space-y-3">
          <Input label={`Type ${phrase} to confirm`} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" spellCheck={false} monospace />
          {error && <p role="alert" className="text-xs text-danger-700">
            {error.code === 'unavailable'
              ? 'Vault is unavailable. Refresh the mount list and verify the result before trying again.'
              : describeVaultError(error)}
          </p>}
          <Button type="submit" size="sm" variant="danger" loading={mutation.isPending} disabled={!canSubmit}>
            {kv ? action : `Disable ${target.path}`}
          </Button>
        </form>
      )}
    </section>
  );
}
