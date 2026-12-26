import { DraftNavigationGuard } from '@/components/base/useDirtyWorkspaceGuard';
import { useState } from 'react';

import { useNewSecretDraft, type SecretEditDraft } from './useSecretEditDraft';
import SecretFieldsEditor from './SecretFieldsEditor';
import Button from '@/components/base/Button';
import Drawer from '@/components/base/Drawer';
import type { KvV2WriteStrategy } from '@/domain/vault/kv-v2';
import { normalizeVaultError } from '@/domain/vault/errors';
import JsonSecretEditor from './JsonSecretEditor';

interface WriteOnlySecretDrawerProps {
  readonly open: boolean;
  readonly mount: string;
  readonly path: string | null;
  readonly currentVersion?: number;
  readonly onClose: () => void;
  readonly onSave: (
    data: Readonly<Record<string, unknown>>,
    strategy: KvV2WriteStrategy,
  ) => Promise<void>;
}

export default function WriteOnlySecretDrawer(props: WriteOnlySecretDrawerProps) {
  if (!props.open || !props.path) return null;
  return <WriteOnlyForm key={JSON.stringify([props.mount, props.path])} {...props} path={props.path} />;
}

function WriteOnlyForm({
  open,
  mount,
  path,
  currentVersion: latestVersion,
  onClose,
  onSave,
}: WriteOnlySecretDrawerProps & { readonly path: string }) {
  const [currentVersion] = useState(latestVersion);
  const versionChanged = latestVersion !== currentVersion;
  const [step, setStep] = useState<'edit' | 'review'>('edit');
  const draft = useNewSecretDraft(open && step === 'edit');
  const [unknownStrategy, setUnknownStrategy] = useState<'create-only' | 'unconditional'>('create-only');
  const [replacementAcknowledged, setReplacementAcknowledged] = useState(false);
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [focusErrorSignal, setFocusErrorSignal] = useState(0);
  const [reviewData, setReviewData] = useState<Readonly<Record<string, unknown>>>();
  const strategy: KvV2WriteStrategy = currentVersion === undefined
    ? { type: unknownStrategy }
    : { type: 'check-and-set', version: currentVersion };

  const requestClose = () => {
    if (!saving) onClose();
  };
  const review = () => {
    const nextErrors: string[] = [];
    const data = draft.review(nextErrors);
    setErrors(nextErrors);
    if (!data || nextErrors.length) {
      if (!data && draft.mode === 'json') setFocusErrorSignal((current) => current + 1);
      return;
    }
    setReviewData(data);
    setReplacementAcknowledged(false);
    setStep('review');
  };
  const save = async () => {
    if (!reviewData || versionChanged) return;
    setSaving(true);
    setSaveError('');
    try {
      await onSave(reviewData, strategy);
      setSaving(false);
      onClose();
    } catch (cause) {
      const error = normalizeVaultError(cause);
      setSaveError(
        error.code === 'conflict'
          ? 'The CAS check failed. Obtain metadata read access and retry with the current version.'
          : error.code === 'invalid-request' && strategy.type === 'unconditional'
            ? 'Vault rejected the write. This key may require CAS; obtain metadata read access to use its current version.'
            : error.message,
      );
      setSaving(false);
    }
  };

  return (
    <Drawer open={open} onClose={requestClose} title="Write secret without read access" width="600px">
      <DraftNavigationGuard dirty={open && draft.dirty} />
      <div className="space-y-4 p-4">
        <div className="rounded-md border border-warning-200 bg-warning-50 px-3 py-2 text-xs leading-5 text-warning-800">
          <p className="font-semibold">Existing fields are unknown.</p>
          <p>This write replaces the complete secret document. Fields you do not provide cannot be preserved.</p>
        </div>

        {versionChanged && (
          <p role="alert" className="text-xs text-danger-700">
            The secret version changed. Copy your edits before closing and reopening the secret.
          </p>
        )}
        {(errors.length > 0 || saveError) && (
          <div role="alert" className="rounded-md border border-danger-200 bg-danger-50 px-3 py-2 text-xs text-danger-700">
            {errors.map((error) => <p key={error}>{error}</p>)}
            {saveError && <p>{saveError}</p>}
          </div>
        )}

        <div className="grid grid-cols-[80px_1fr] gap-x-3 gap-y-1 rounded-md border border-background-200 bg-background-100/50 p-3 text-xs">
          <span className="text-foreground-500">Target</span>
          <span className="break-all font-mono text-foreground-800">{mount}/{path}</span>
          <span className="text-foreground-500">Read access</span>
          <span className="text-foreground-800">Unavailable</span>
        </div>

        {step === 'edit' ? (
          <WriteOnlyEditStep
            draft={draft}
            focusErrorSignal={focusErrorSignal}
            saving={saving}
            currentVersion={currentVersion}
            unknownStrategy={unknownStrategy}
            onUnknownStrategyChange={setUnknownStrategy}
            onCancel={requestClose}
            onReview={review}
          />
        ) : (
          <WriteOnlyReviewStep
            mount={mount}
            path={path}
            strategy={strategy}
            versionChanged={versionChanged}
            keyCount={Object.keys(reviewData ?? {}).length}
            acknowledged={replacementAcknowledged}
            onAcknowledgedChange={setReplacementAcknowledged}
            saving={saving}
            onBack={() => setStep('edit')}
            onCancel={requestClose}
            onSave={() => void save()}
          />
        )}
      </div>
    </Drawer>
  );
}

interface WriteOnlyEditStepProps {
  readonly draft: SecretEditDraft;
  readonly focusErrorSignal: number;
  readonly saving: boolean;
  readonly currentVersion?: number;
  readonly unknownStrategy: 'create-only' | 'unconditional';
  readonly onUnknownStrategyChange: (value: 'create-only' | 'unconditional') => void;
  readonly onCancel: () => void;
  readonly onReview: () => void;
}

function WriteOnlyEditStep(props: WriteOnlyEditStepProps) {
  const { draft } = props;
  const rawMode = draft.mode === 'json';
  const parsed = draft.validation.result;
  return (
    <>
      <div>
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-semibold text-foreground-700">Complete replacement data</h3>
            <button type="button" onClick={() => draft.switchMode(rawMode ? 'fields' : 'json')} className="rounded border border-background-300 px-1.5 py-0.5 text-[10px] text-foreground-500 hover:text-foreground-800">
              {rawMode ? 'Structured fields' : 'Raw JSON'}
            </button>
          </div>
        </div>
        {draft.modeNotice && <p role="status">{draft.modeNotice}</p>}
        {rawMode ? (
          <div className="flex min-h-[320px] flex-col">
            <JsonSecretEditor
              value={draft.rawJson}
              onChange={draft.setRawJson}
              onFormat={draft.formatJson}
              validationError={parsed?.ok === false ? parsed.message : undefined}
              validationLocation={parsed?.ok === false ? parsed.location : undefined}
              focusErrorSignal={props.focusErrorSignal}
              disabled={props.saving}
              largeDocument={draft.validation.isLarge}
              validationPending={draft.validation.status === 'pending'}
            />
          </div>
        ) : (
          <SecretFieldsEditor fields={draft.fields} onChange={draft.setFields} disabled={props.saving} />
        )}
      </div>
      <WriteOnlyStrategy
        currentVersion={props.currentVersion}
        value={props.unknownStrategy}
        onChange={props.onUnknownStrategyChange}
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" onClick={props.onCancel}>Cancel</Button>
        <Button size="sm" variant="primary" onClick={props.onReview}>Review write</Button>
      </div>
    </>
  );
}

function WriteOnlyStrategy({
  currentVersion,
  value,
  onChange,
}: {
  readonly currentVersion?: number;
  readonly value: 'create-only' | 'unconditional';
  readonly onChange: (value: 'create-only' | 'unconditional') => void;
}) {
  if (currentVersion !== undefined) {
    return <div className="rounded-md border border-success-200 bg-success-50 px-3 py-2 text-[11px] leading-5 text-success-700">Metadata is readable. Check-and-set is fixed to current version {currentVersion}.</div>;
  }
  return (
    <fieldset className="space-y-2 rounded-md border border-background-200 p-3">
      <legend className="px-1 text-xs font-semibold text-foreground-700">Write strategy</legend>
      <label className="flex cursor-pointer items-start gap-2 text-xs text-foreground-700">
        <input type="radio" name="write-only-strategy" value="create-only" checked={value === 'create-only'} onChange={() => onChange('create-only')} />
        <span><strong>Create only (CAS 0)</strong><span className="mt-0.5 block text-[11px] text-foreground-500">Fails safely if this secret already exists.</span></span>
      </label>
      <label className="flex cursor-pointer items-start gap-2 text-xs text-foreground-700">
        <input type="radio" name="write-only-strategy" value="unconditional" checked={value === 'unconditional'} onChange={() => onChange('unconditional')} />
        <span><strong>Write without CAS</strong><span className="mt-0.5 block text-[11px] text-danger-600">Can replace an existing secret without detecting concurrent changes.</span></span>
      </label>
    </fieldset>
  );
}

function strategyLabel(strategy: KvV2WriteStrategy): string {
  if (strategy.type === 'check-and-set') return `Check-and-set version ${strategy.version}`;
  if (strategy.type === 'create-only') return 'Create only · CAS 0';
  return 'No CAS · replacement allowed';
}

function guardLabel(strategy: KvV2WriteStrategy): string {
  if (strategy.type === 'check-and-set') return `CAS ${strategy.version}`;
  if (strategy.type === 'create-only') return 'CAS 0';
  return 'None';
}

function WriteOnlyReviewStep({
  mount,
  path,
  strategy,
  versionChanged,
  keyCount,
  acknowledged,
  onAcknowledgedChange,
  saving,
  onBack,
  onCancel,
  onSave,
}: {
  readonly mount: string;
  readonly path: string;
  readonly strategy: KvV2WriteStrategy;
  readonly versionChanged: boolean;
  readonly keyCount: number;
  readonly acknowledged: boolean;
  readonly onAcknowledgedChange: (value: boolean) => void;
  readonly saving: boolean;
  readonly onBack: () => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}) {
  const needsAcknowledgement = strategy.type === 'unconditional';
  return (
    <>
      <div><p className="font-mono text-[10px] font-semibold uppercase tracking-[0.15em] text-warning-700">{strategyLabel(strategy)}</p><h3 className="mt-1 text-sm font-semibold text-foreground-900">Confirm complete secret write</h3></div>
      <dl className="space-y-2 rounded-md border border-background-200 bg-background-100/60 p-3 text-xs">
        <div className="flex justify-between gap-4"><dt className="text-foreground-500">Target path</dt><dd className="break-all text-right font-mono text-foreground-800">{mount}/{path}</dd></div>
        <div className="flex justify-between"><dt className="text-foreground-500">Submitted keys</dt><dd className="font-mono text-foreground-800">{keyCount}</dd></div>
        <div className="flex justify-between gap-4"><dt className="text-foreground-500">Concurrency guard</dt><dd className="text-right font-medium text-foreground-800">{guardLabel(strategy)}</dd></div>
      </dl>
      <p className="text-[11px] leading-5 text-foreground-500">Values stay hidden during review and are sent directly to Vault.</p>
      {needsAcknowledgement && (
        <label className="flex cursor-pointer items-start gap-2 rounded-md border border-danger-200 bg-danger-50 p-3 text-xs text-danger-700">
          <input type="checkbox" checked={acknowledged} onChange={(event) => onAcknowledgedChange(event.target.checked)} />
          <span>I understand that this can replace an existing secret without checking its current version.</span>
        </label>
      )}
      <div className="flex justify-between gap-2">
        <Button size="sm" onClick={onBack} disabled={saving}>Back</Button>
        <div className="flex gap-2">
          <Button size="sm" onClick={onCancel} disabled={saving}>Cancel</Button>
          <Button size="sm" variant="primary" onClick={onSave} loading={saving} disabled={versionChanged || (needsAcknowledgement && !acknowledged)}>Write complete secret</Button>
        </div>
      </div>
    </>
  );
}
