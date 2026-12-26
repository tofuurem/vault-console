import { DraftNavigationGuard } from '@/components/base/useDirtyWorkspaceGuard';
import { useEffect, useId, useRef, useState } from 'react';

import Button from '@/components/base/Button';
import Tabs from '@/components/base/Tabs';
import { useConfirmDialog } from '@/components/base/useConfirmDialog';
import { useDialogFocus } from '@/components/base/useDialogFocus';
import type { KvV2Secret } from '@/domain/vault/contracts';
import { normalizeVaultError } from '@/domain/vault/errors';
import {
  formatSecretJson,
  redactSecretValue,
} from '@/domain/vault/secret-json';
import SecretDataTree from '@/components/feature/SecretDataTree';
import SecretEditPanel from './SecretEditPanel';
import { useSecretEditDraft } from './useSecretEditDraft';
import { formatDateTime } from '@/shared/format/date-time';

export type SecretWorkspaceMode = 'view' | 'edit';

interface SecretWorkspaceProps {
  readonly open: boolean;
  readonly initialMode: SecretWorkspaceMode;
  readonly secret?: KvV2Secret;
  readonly canEdit: boolean;
  readonly onClose: () => void;
  readonly onSave: (data: Readonly<Record<string, unknown>>) => Promise<void>;
}

export default function SecretWorkspace(props: SecretWorkspaceProps) {
  const { secret, open } = props;
  if (!open || !secret) return null;
  return <OpenSecretWorkspace key={JSON.stringify([secret.mount, secret.path])} {...props} secret={secret} />;
}

function editBlockReason(base: KvV2Secret, latest: KvV2Secret, canEdit: boolean) {
  if (!canEdit) return 'Edit permission is no longer available.';
  if (base.metadata.version !== latest.metadata.version || base.metadata.createdTime !== latest.metadata.createdTime) {
    return 'The secret changed in Vault. Copy your edits before cancelling and reopening the latest version.';
  }
  return '';
}

function OpenSecretWorkspace({
  initialMode,
  secret: latest,
  canEdit,
  onClose,
  onSave,
}: SecretWorkspaceProps & { readonly secret: KvV2Secret }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Refetches may update the viewer, but never rebase an edit onto another version.
  const [base, setBase] = useState(initialMode === 'edit' && canEdit ? latest : undefined);
  const secret = base ?? latest;
  const mode = base ? 'edit' : 'view';
  const blocked = editBlockReason(secret, latest, canEdit);
  const [activeTab, setActiveTab] = useState('tree');
  const [revealAll, setRevealAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [focusErrorSignal, setFocusErrorSignal] = useState(0);
  const draft = useSecretEditDraft(secret.data, mode === 'edit');
  const [confirm, confirmDialog] = useConfirmDialog();
  const resetDraft = draft.reset;

  useEffect(() => {
    setActiveTab('tree');
    setRevealAll(false);
    resetDraft(secret.data);
    setSaving(false);
    setSaveError('');
    setCopyStatus('');
    setFocusErrorSignal(0);
  }, [resetDraft, secret]);

  const { dirty } = draft;

  const confirmDiscard = async () => !dirty || confirm({
    title: 'Discard unsaved changes?',
    message: 'Your edits to this secret have not been saved to Vault and will be lost.',
    confirmLabel: 'Discard changes',
    cancelLabel: 'Keep editing',
  });
  const requestClose = () => {
    if (saving) return;
    if (mode !== 'edit') {
      onClose();
      return;
    }
    void confirmDiscard().then((discard) => {
      if (discard) onClose();
    });
  };
  useDialogFocus(true, dialogRef, requestClose);

  const enterEdit = () => {
    draft.reset(secret.data);
    setSaveError('');
    setBase(latest);
  };
  const cancelEdit = async () => {
    if (!(await confirmDiscard())) return;
    draft.reset(secret.data);
    setSaveError('');
    setBase(undefined);
  };
  const copyJson = async () => {
    try {
      await navigator.clipboard.writeText(formatSecretJson(secret.data));
      setCopyStatus('JSON copied');
      setTimeout(() => setCopyStatus(''), 1_500);
    } catch {
      setCopyStatus('Clipboard unavailable');
    }
  };
  const save = async () => {
    if (!dirty || blocked) return;
    const checked = draft.check();
    if (!checked.ok) {
      if (checked.reason === 'json') setFocusErrorSignal((current) => current + 1);
      else setSaveError(checked.messages.join(' '));
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      await onSave(checked.data);
      setSaving(false);
      onClose();
    } catch (cause) {
      const error = normalizeVaultError(cause);
      setSaveError(error.code === 'conflict'
        ? 'Vault has a newer version. Reload the secret before applying these changes.'
        : error.message);
      setSaving(false);
    }
  };
  const rawReadValue = formatSecretJson(
    (revealAll ? secret.data : redactSecretValue(secret.data)) as Readonly<Record<string, unknown>>,
  );

  return (
    <div className="fixed inset-0 z-workspace bg-background-50">
      {confirmDialog}
      <DraftNavigationGuard dirty={mode === 'edit' && dirty} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={saving}
        tabIndex={-1}
        className="flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain bg-background-50"
      >
        <header className="shrink-0 border-b border-background-200 bg-background-50">
          <div className="flex min-h-14 flex-wrap items-center gap-3 px-3 py-2 sm:px-5">
            <button type="button" aria-label="Close secret workspace" onClick={requestClose} disabled={saving} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-foreground-500 hover:bg-background-100 hover:text-foreground-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 disabled:opacity-50 sm:h-8 sm:w-8">
              <i className="ri-arrow-left-line text-base" aria-hidden="true" />
            </button>
            <div className="min-w-[180px] flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id={titleId} className="break-all font-mono text-sm font-semibold text-foreground-900">{secret.mount}/{secret.path}</h2>
                <span className="rounded bg-primary-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-primary-700">v{secret.metadata.version}</span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${mode === 'edit' ? 'bg-warning-100 text-warning-700' : 'bg-background-200 text-foreground-500'}`}>{mode}</span>
              </div>
              <p className="mt-0.5 text-[10px] text-foreground-400">Created {formatDateTime(secret.metadata.createdTime)} · save creates v{secret.metadata.version + 1}</p>
            </div>

            <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
              {mode === 'view' ? (
                <>
                  <span role="status" aria-live="polite" className="sr-only">{copyStatus}</span>
                  <Button size="sm" onClick={() => void copyJson()}><i className="ri-file-copy-line" aria-hidden="true" /> Copy JSON</Button>
                  <Button size="sm" aria-pressed={revealAll} onClick={() => setRevealAll((current) => !current)}><i className={`${revealAll ? 'ri-eye-off-line' : 'ri-eye-line'}`} aria-hidden="true" /> {revealAll ? 'Mask values' : 'Reveal values'}</Button>
                  {canEdit && <Button size="sm" variant="primary" onClick={enterEdit}><i className="ri-edit-line" aria-hidden="true" /> Edit secret</Button>}
                </>
              ) : (
                <>
                  <Button size="sm" onClick={() => void cancelEdit()} disabled={saving}>Cancel edit</Button>
                  <Button size="sm" variant="primary" onClick={() => void save()} loading={saving} disabled={!dirty || Boolean(blocked)}>Save version {secret.metadata.version + 1}</Button>
                </>
              )}
            </div>
          </div>
        </header>

        {mode === 'view' ? (
          <main className="min-h-0 flex-1 overflow-hidden" id="secret-workspace-content">
            <Tabs
              tabs={[
                { key: 'tree', label: 'Tree', icon: 'ri-node-tree' },
                { key: 'json', label: 'JSON', icon: 'ri-braces-line' },
              ]}
              activeTab={activeTab}
              onChange={setActiveTab}
            >
              {activeTab === 'tree' ? (
                <div className="mx-auto h-full max-w-[1600px] overflow-auto p-3 sm:p-5">
                  <SecretDataTree data={secret.data} revealAll={revealAll} />
                </div>
              ) : (
                <div className="h-full overflow-auto bg-background-100 p-3 sm:p-5">
                  <pre className="mx-auto min-h-full max-w-[1600px] overflow-auto rounded-lg border border-background-300 bg-background-50 p-4 font-mono text-xs leading-6 text-foreground-800"><code>{rawReadValue}</code></pre>
                </div>
              )}
            </Tabs>
          </main>
        ) : (
          <SecretEditPanel
            draft={draft}
            currentVersion={secret.metadata.version}
            saving={saving}
            saveError={blocked || saveError}
            focusErrorSignal={focusErrorSignal}
          />
        )}
      </div>
    </div>
  );
}
