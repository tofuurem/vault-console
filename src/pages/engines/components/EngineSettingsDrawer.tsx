import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import { sameMount, useEngineTune, useTuneEngine, type TuneSnapshot } from '@/application/engines/useSecretEngines';
import { useToast } from '@/application/notifications/ToastContext';
import Button from '@/components/base/Button';
import ContentSkeleton from '@/components/base/ContentSkeleton';
import Drawer from '@/components/base/Drawer';
import DeleteMountForm from '@/components/feature/DeleteMountForm';
import { Input, Textarea } from '@/components/base/Input';
import {
  durationError,
  engineLabel,
  formatTtlSeconds,
  secondsToDuration,
  type SecretEngine,
  type TuneEngineInput,
} from '@/domain/engines/engines';
import { describeVaultError, normalizeVaultError } from '@/domain/vault/errors';

interface EngineSettingsDrawerProps {
  readonly engine: SecretEngine;
  readonly open: boolean;
  readonly onClose: () => void;
}

/** Tune lease limits and description, or disable the mount entirely. */
export default function EngineSettingsDrawer({ engine, open, onClose }: EngineSettingsDrawerProps) {
  const deleting = useRef(false);
  const navigate = useNavigate();
  const toast = useToast();
  return (
    <Drawer open={open} onClose={() => { if (!deleting.current) onClose(); }} title={`${engine.path}/ settings`} width="480px">
      <div className="space-y-5 p-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
          <dt className="text-foreground-500">Type</dt>
          <dd className="text-foreground-800">{engineLabel(engine)} <span className="font-mono text-foreground-500">({engine.type})</span></dd>
          <dt className="text-foreground-500">Accessor</dt>
          <dd className="break-all font-mono text-foreground-800">{engine.accessor}</dd>
          {engine.version && (
            <>
              <dt className="text-foreground-500">Plugin version</dt>
              <dd className="font-mono text-foreground-800">{engine.version}</dd>
            </>
          )}
        </dl>

        {open && <EngineTuneEditor engine={engine} />}

        <DeleteMountForm
          key={`${engine.path}-${engine.accessor}-${String(open)}`}
          target={engine}
          enabled={open}
          onPendingChange={(pending) => { deleting.current = pending; }}
          onDeleted={() => {
            toast.success(`Disabled ${engine.path}/.`);
            onClose();
            navigate('/home', { replace: true });
          }}
        />
      </div>
    </Drawer>
  );
}

function EngineTuneEditor({ engine }: { readonly engine: SecretEngine }) {
  const { query: tune, reload } = useEngineTune(engine);
  const [snapshot, setSnapshot] = useState<TuneSnapshot>();
  const [revision, setRevision] = useState(0);
  // A background refresh must not replace the values the user started editing.
  if (!snapshot && tune.isSuccess && tune.isFetchedAfterMount && !tune.isFetching) {
    setSnapshot({ target: engine, settings: tune.data });
  }
  const reset = (next?: TuneSnapshot) => {
    setSnapshot(next);
    setRevision((value) => value + 1);
  };
  return (
    <>
      {!snapshot && !tune.isError && <ContentSkeleton variant="list" label="Loading engine settings" />}
      {(tune.isError || reload.isError) && (
        <p role="alert" className="rounded-md border border-warning-200 bg-warning-50 px-3 py-2 text-xs leading-5 text-warning-900">
          Settings could not be read: {normalizeVaultError(reload.error ?? tune.error).message}
        </p>
      )}
      {snapshot && (
        <TuneForm
          key={revision}
          engine={engine}
          snapshot={snapshot}
          reloading={reload.isPending}
          onReload={() => reload.mutate(undefined, { onSuccess: reset })}
          onSaved={reset}
        />
      )}
    </>
  );
}

function TuneForm({ engine, snapshot, reloading, onReload, onSaved }: {
  readonly engine: SecretEngine;
  readonly snapshot: TuneSnapshot;
  readonly reloading: boolean;
  readonly onReload: () => void;
  readonly onSaved: () => void;
}) {
  const toast = useToast();
  const mutation = useTuneEngine(engine);
  const initial = snapshot.settings;
  const [description, setDescription] = useState(initial.description);
  const [defaultTtl, setDefaultTtl] = useState(secondsToDuration(initial.defaultLeaseTtlSeconds));
  const [maxTtl, setMaxTtl] = useState(secondsToDuration(initial.maxLeaseTtlSeconds));
  const changed = !sameMount(snapshot.target, engine);
  const busy = reloading || mutation.isPending;
  const defaultError = durationError(defaultTtl);
  const maxError = durationError(maxTtl);
  const saveError = mutation.isError ? normalizeVaultError(mutation.error) : undefined;
  const edits: TuneEngineInput = {
    ...(description !== initial.description && { description }),
    ...(defaultTtl !== secondsToDuration(initial.defaultLeaseTtlSeconds) && { defaultLeaseTtl: defaultTtl }),
    ...(maxTtl !== secondsToDuration(initial.maxLeaseTtlSeconds) && { maxLeaseTtl: maxTtl }),
  };
  const blocked = changed || busy || !Object.keys(edits).length;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (blocked || defaultError || maxError) return;
    mutation.mutate({ snapshot, edits }, {
      onSuccess: () => {
        onSaved();
        toast.success(`Saved settings for ${engine.path}/.`);
      },
    });
  };

  return (
    <form className="space-y-3" onSubmit={submit}>
      <Textarea
        label="Description"
        disabled={busy}
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        rows={2}
        maxLength={512}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Default lease TTL"
          disabled={busy}
          value={defaultTtl}
          onChange={(event) => setDefaultTtl(event.target.value)}
          placeholder="System default"
          hint={`Loaded: ${formatTtlSeconds(initial.defaultLeaseTtlSeconds)}`}
          error={defaultError}
          monospace
        />
        <Input
          label="Max lease TTL"
          disabled={busy}
          value={maxTtl}
          onChange={(event) => setMaxTtl(event.target.value)}
          placeholder="System default"
          hint={`Loaded: ${formatTtlSeconds(initial.maxLeaseTtlSeconds)}`}
          error={maxError}
          monospace
        />
      </div>
      {(changed || saveError) && (
        <p role="alert" className="rounded-md border border-danger-200 bg-danger-50 px-3 py-2 text-xs text-danger-700">
          {changed || saveError?.code === 'conflict'
            ? 'The mount or settings changed. Your edits are still here. Reloading discards them.'
            : saveError && describeVaultError(saveError)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {(changed || saveError) && (
          <Button type="button" size="sm" disabled={busy} onClick={onReload}>
            Reload settings
          </Button>
        )}
        <Button disabled={blocked} type="submit" size="sm" variant="primary" loading={mutation.isPending}>Save settings</Button>
      </div>
    </form>
  );
}
