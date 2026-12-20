import { readableVersion, versionState } from '@/domain/vault/kv-version-state';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';

import type { VaultQueryState, KvSecretDetails } from '@/application/vault/useKvExplorerData';
import {
  canAttemptKvAction,
  type KvActionPermissions,
} from '@/application/vault/useKvActionPermissions';
import Badge from '@/components/base/Badge';
import Button from '@/components/base/Button';
import Tabs from '@/components/base/Tabs';
import Tooltip from '@/components/base/Tooltip';
import type { KvV2Secret, KvV2VersionMetadata } from '@/domain/vault/contracts';
import type { VaultError } from '@/domain/vault/errors';
import { secretContainerSize, secretValueType } from '@/domain/vault/secret-json';
import { formatDateTime } from '@/shared/format/date-time';
import InspectorAccessTab from './InspectorAccessTab';
import InspectorCopyMenu from './InspectorCopyMenu';
import InspectorShareDialog from './InspectorShareDialog';
import InspectorSkeleton from './InspectorSkeleton';
import { useInspectorEnvironment, type InspectorEnvironment } from './useInspectorEnvironment';

const SecretYamlView = lazy(() => import('./SecretYamlView'));

interface InspectorProps {
  readonly state: VaultQueryState<KvSecretDetails>;
  readonly mount: string;
  readonly path: string | null;
  readonly onRetry: () => void;
  readonly onView?: () => void;
  readonly onEdit?: () => void;
  readonly onWriteOnly?: () => void;
  readonly permissions?: KvActionPermissions;
  readonly onCompare?: () => void;
  readonly onDeleteLatest?: (version: number) => void;
  readonly onDeleteVersion?: (version: number) => void;
  readonly onUndelete?: (version: number) => void;
  readonly onDestroyVersion?: (version: number) => void;
  readonly onDeleteMetadata?: () => void;
  readonly onEditMetadata?: () => void;
  readonly activeTab?: string;
  readonly onTabChange?: (tab: string) => void;
  readonly favorite?: boolean;
  readonly onToggleFavorite?: () => void;
  readonly onClipboardFeedback?: (success: boolean) => void;
}

function printableValue(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value, null, 2) ?? String(value);
}

function MaskedValue({
  label,
  value,
  onClipboardFeedback,
}: {
  readonly label: string;
  readonly value: unknown;
  readonly onClipboardFeedback?: (success: boolean) => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const printable = printableValue(value);
  const type = secretValueType(value);
  const container = type === 'array' || type === 'object';

  useEffect(() => {
    setRevealed(false);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
  }, [value]);

  useEffect(() => () => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (copiedTimeoutRef.current) clearTimeout(copiedTimeoutRef.current);
  }, []);

  const reveal = () => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (revealed) {
      setRevealed(false);
      return;
    }
    setRevealed(true);
    timeoutRef.current = setTimeout(() => setRevealed(false), 8_000);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(printable);
      setCopied(true);
      if (copiedTimeoutRef.current) clearTimeout(copiedTimeoutRef.current);
      copiedTimeoutRef.current = setTimeout(() => setCopied(false), 1_500);
      onClipboardFeedback?.(true);
    } catch {
      setCopied(false);
      onClipboardFeedback?.(false);
    }
  };

  return (
    <div className="flex min-w-0 items-center gap-1.5 sm:items-start">
      <div className="min-w-0 flex-1">
        {revealed && container ? (
          <pre className="max-h-48 overflow-auto whitespace-pre rounded bg-background-100 p-2 font-mono text-[11px] leading-5 text-foreground-800"><code>{printable}</code></pre>
        ) : container ? (
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-foreground-500">
            <i className={type === 'array' ? 'ri-brackets-line' : 'ri-braces-line'} aria-hidden="true" />
            <span className="font-mono">{type}</span>
            <span className="text-foreground-300">·</span>
            <span>{secretContainerSize(value)} {secretContainerSize(value) === 1 ? 'item' : 'items'}</span>
          </div>
        ) : (
          <span className={`block min-w-0 break-all font-mono text-xs ${revealed ? 'whitespace-pre-wrap text-foreground-800' : 'select-none text-foreground-400'}`}>
            {revealed ? printable : '•'.repeat(Math.min(Math.max(printable.length, 8), 24))}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <Tooltip content={revealed ? `Hide ${label}` : `Reveal ${label} for 8 seconds`}>
          <button
            type="button"
            aria-label={`${revealed ? 'Hide' : 'Reveal'} ${label}`}
            aria-pressed={revealed}
            onClick={reveal}
            className="flex h-11 w-11 items-center justify-center rounded text-foreground-400 hover:bg-background-100 hover:text-foreground-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-6 sm:w-6"
          >
            <i className={`${revealed ? 'ri-eye-off-line' : 'ri-eye-line'} text-xs`} aria-hidden="true" />
          </button>
        </Tooltip>
        <Tooltip content={copied ? 'Copied' : 'Copy value'}>
          <button type="button" aria-label={`Copy ${label}`} onClick={() => void copy()} className="flex h-11 w-11 items-center justify-center rounded text-foreground-400 hover:bg-background-100 hover:text-foreground-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-6 sm:w-6">
            <i className={`${copied ? 'ri-check-line text-success-600' : 'ri-file-copy-line'} text-xs`} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

function InspectorValue({
  label,
  value,
  onClipboardFeedback,
}: {
  readonly label: string;
  readonly value: unknown;
  readonly onClipboardFeedback?: (success: boolean) => void;
}) {
  return (
    <MaskedValue
      label={label}
      value={value}
      onClipboardFeedback={onClipboardFeedback}
    />
  );
}

/** Deleted versions are identified by when they were deleted, not created. */
function versionTimeline(version: KvV2VersionMetadata): string {
  const created = formatDateTime(version.createdTime);
  if (version.deletionTime && !version.destroyed) {
    const label = versionState(version) === 'scheduled' ? 'Scheduled for deletion' : 'Deleted';
    return `${label} ${formatDateTime(version.deletionTime)} · created ${created}`;
  }
  return `Created ${created}`;
}

function ScopedResourceError({
  title,
  error,
  onRetry,
}: {
  readonly title: string;
  readonly error?: VaultError;
  readonly onRetry: () => void;
}) {
  return (
    <div role="alert" className="rounded-md border border-warning-200 bg-warning-50 p-3 text-xs text-warning-800">
      <p className="font-semibold">{title}</p>
      <p className="mt-1 leading-5">
        {error?.message ?? 'Vault did not return this part of the secret.'}
      </p>
      <button type="button" onClick={onRetry} className="mt-2 font-medium text-warning-900 underline underline-offset-2">
        Retry
      </button>
    </div>
  );
}

function VersionActionsMenu({
  version,
  current,
  deleted,
  permissions,
  onDeleteLatest,
  onDeleteVersion,
  onUndelete,
  onDestroyVersion,
}: {
  readonly version: number;
  readonly current: boolean;
  readonly deleted: boolean;
  readonly permissions?: KvActionPermissions;
  readonly onDeleteLatest?: (version: number) => void;
  readonly onDeleteVersion?: (version: number) => void;
  readonly onUndelete?: (version: number) => void;
  readonly onDestroyVersion?: (version: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const canSoftDelete = !deleted && (
    current
      ? canAttemptKvAction(permissions, 'canDeleteLatest')
      : canAttemptKvAction(permissions, 'canDeleteVersions')
  );
  const canUndelete = deleted && canAttemptKvAction(permissions, 'canUndelete');
  const canDestroy = canAttemptKvAction(permissions, 'canDestroy');
  const hasActions = canSoftDelete || canUndelete || canDestroy;

  useEffect(() => {
    if (!open) return;
    const closeFromOutside = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeFromKeyboard = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', closeFromOutside);
    document.addEventListener('keydown', closeFromKeyboard);
    containerRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    return () => {
      document.removeEventListener('pointerdown', closeFromOutside);
      document.removeEventListener('keydown', closeFromKeyboard);
    };
  }, [open]);

  if (!hasActions) return null;

  const run = (action: (() => void) | undefined) => {
    setOpen(false);
    triggerRef.current?.focus();
    action?.();
  };

  return (
    <div ref={containerRef} className="relative">
      <Tooltip content={`Open actions for version ${version}`}>
        <button
          ref={triggerRef}
          type="button"
          aria-label={`Version actions for version ${version}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((currentOpen) => !currentOpen)}
          className="flex h-11 items-center gap-1 rounded-md border border-background-300 bg-background-50 px-3 text-[11px] font-medium text-foreground-600 hover:bg-background-100 hover:text-foreground-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-7 sm:px-2"
        >
          Actions <i className="ri-arrow-down-s-line text-xs" aria-hidden="true" />
        </button>
      </Tooltip>
      {open && (
        <div role="menu" aria-label={`Actions for version ${version}`} className="absolute right-0 top-12 z-30 w-64 overflow-hidden rounded-md border border-background-300 bg-background-50 py-1 shadow-xl sm:top-8">
          {canUndelete && (
            <button type="button" role="menuitem" aria-label={`Undelete version ${version}`} onClick={() => run(() => onUndelete?.(version))} className="flex min-h-11 w-full items-start gap-2 px-3 py-2 text-left hover:bg-success-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-400">
              <i className="ri-arrow-go-back-line mt-0.5 text-sm text-success-600" aria-hidden="true" />
              <span><strong className="block text-xs font-medium text-foreground-800">Undelete version</strong><span className="block text-[10px] text-foreground-500">Make this soft-deleted version readable again.</span></span>
            </button>
          )}
          {canSoftDelete && (
            <button
              type="button"
              role="menuitem"
              aria-label={current ? `Delete current version ${version}` : `Delete version ${version}`}
              onClick={() => run(() => current ? onDeleteLatest?.(version) : onDeleteVersion?.(version))}
              className="flex min-h-11 w-full items-start gap-2 px-3 py-2 text-left hover:bg-danger-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-400"
            >
              <i className="ri-delete-bin-line mt-0.5 text-sm text-danger-500" aria-hidden="true" />
              <span><strong className="block text-xs font-medium text-foreground-800">Soft-delete version</strong><span className="block text-[10px] text-foreground-500">Data can be undeleted later.</span></span>
            </button>
          )}
          {canDestroy && (
            <button type="button" role="menuitem" aria-label={`Destroy version ${version}`} onClick={() => run(() => onDestroyVersion?.(version))} className="flex min-h-11 w-full items-start gap-2 border-t border-background-200 px-3 py-2 text-left hover:bg-danger-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-400">
              <i className="ri-close-circle-line mt-0.5 text-sm text-danger-600" aria-hidden="true" />
              <span><strong className="block text-xs font-medium text-danger-700">Permanently destroy version</strong><span className="block text-[10px] text-danger-600">Irreversible. The data cannot be recovered.</span></span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function Inspector(props: InspectorProps) {
  const { state, path, onRetry, activeTab: controlledTab, onTabChange } = props;
  const [internalTab, setInternalTab] = useState('data');
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = (tab: string) => {
    setInternalTab(tab);
    onTabChange?.(tab);
  };

  if (!path || state.status === 'idle') {
    return (
      <div className="flex h-full flex-col items-center justify-center px-4 text-center">
        <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-background-200">
          <i className="ri-file-info-line text-lg text-foreground-400" aria-hidden="true" />
        </div>
        <p className="text-xs text-foreground-500">Select a secret to inspect</p>
      </div>
    );
  }
  if (state.status === 'loading') {
    return <InspectorSkeleton />;
  }
  if (state.status === 'error') {
    return (
      <div role="alert" className="m-3 rounded-lg border border-warning-200 bg-warning-50 p-3 text-xs text-warning-800">
        <p className="font-semibold">{state.error.code === 'authorization' ? 'Secret data is not allowed' : 'Secret could not be loaded'}</p>
        <p className="mt-1 leading-5">{state.error.message}</p>
        <button type="button" onClick={onRetry} className="mt-2 font-medium text-warning-900 underline underline-offset-2">Retry</button>
      </div>
    );
  }
  if (state.status !== 'success') return null;

  return (
    <InspectorContent
      {...props}
      details={state.data}
      path={path}
      activeTab={activeTab}
      onActiveTabChange={setActiveTab}
    />
  );
}

interface InspectorContentProps extends Omit<
  InspectorProps,
  'state' | 'path' | 'activeTab' | 'onTabChange'
> {
  readonly details: KvSecretDetails;
  readonly path: string;
  readonly activeTab: string;
  readonly onActiveTabChange: (tab: string) => void;
}

function InspectorContent(props: InspectorContentProps) {
  const { details, activeTab: requestedTab, onActiveTabChange } = props;
  const environment = useInspectorEnvironment();
  const accessSession = environment.accessTabAvailable ? environment.session : undefined;
  const activeTab = requestedTab === 'access' && !accessSession ? 'data' : requestedTab;
  const tabs = [
    { key: 'data', label: 'Data', icon: 'ri-database-2-line' },
    {
      key: 'versions',
      label: 'Versions',
      icon: 'ri-history-line',
      ...(details.history ? { count: details.history.versions.length } : {}),
    },
    { key: 'metadata', label: 'Metadata', icon: 'ri-information-line' },
    ...(accessSession ? [{ key: 'access', label: 'Access', icon: 'ri-shield-user-line' }] : []),
  ];

  return (
    <Tabs tabs={tabs} activeTab={activeTab} onChange={onActiveTabChange}>
      {activeTab === 'data' && <InspectorDataTab {...props} environment={environment} />}
      {activeTab === 'versions' && <InspectorVersionsTab {...props} />}
      {activeTab === 'metadata' && <InspectorMetadataTab {...props} />}
      {activeTab === 'access' && accessSession && (
        <InspectorAccessTab session={accessSession} mount={props.mount} path={props.path} />
      )}
    </Tabs>
  );
}

function InspectorDataTab({
  details,
  mount,
  path,
  onRetry,
  onView,
  onEdit,
  onWriteOnly,
  permissions,
  favorite = false,
  onToggleFavorite,
  onClipboardFeedback,
  environment,
}: InspectorContentProps & { readonly environment: InspectorEnvironment }) {
  const { secret, history, dataError } = details;
  const [yaml, setYaml] = useState(false);
  const currentVersion = history?.versions.find((version) => version.version === history.currentVersion);
  const currentVersionUnavailable = Boolean(currentVersion && !readableVersion(currentVersion));
  if (!secret) {
    return (
      <div className="space-y-3 p-3">
        <div className="flex justify-end"><InspectorCopyMenu mount={mount} path={path} /></div>
        {dataError ? (
          <ScopedResourceError title={dataError.code === 'authorization' ? 'Secret data is not allowed' : 'Secret data could not be loaded'} error={dataError} onRetry={onRetry} />
        ) : currentVersionUnavailable ? (
          <div className="rounded-md border border-warning-200 bg-warning-50 p-3 text-xs text-warning-800">
            <p className="font-semibold">Current version has no readable data</p>
            <p className="mt-1 leading-5">It is deleted or destroyed. Open Versions to inspect its state.</p>
          </div>
        ) : <ScopedResourceError title="Secret data could not be loaded" onRetry={onRetry} />}
        {dataError?.code === 'authorization' && onWriteOnly && (
          <WriteOnlyNotice permissions={permissions} onWriteOnly={onWriteOnly} />
        )}
      </div>
    );
  }
  return (
    <div className="space-y-3 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><span className="text-[11px] font-medium text-foreground-500">Current version</span><span className="ml-1.5 font-mono text-xs text-foreground-800">v{secret.metadata.version}</span></div>
        <InspectorSecretActions
          mount={mount}
          path={path}
          secret={secret}
          environment={environment}
          favorite={favorite}
          onToggleFavorite={onToggleFavorite}
          onView={onView}
          onEdit={onEdit}
          permissions={permissions}
        />
      </div>
      <p className="text-[10px] text-foreground-400">Created {formatDateTime(secret.metadata.createdTime)}</p>
      <Button size="sm" aria-pressed={yaml} onClick={() => setYaml(!yaml)}>{yaml ? 'View fields' : 'View YAML'}</Button>
      {yaml ? (
        <Suspense fallback={<p role="status">Loading YAML…</p>}>
          <SecretYamlView key={`${mount}/${path}/${secret.metadata.version}`} data={secret.data} />
        </Suspense>
      ) : (
      <div className="overflow-hidden rounded-md border border-background-200">
        <div className="grid grid-cols-[minmax(90px,120px)_1fr] border-b border-background-200 bg-background-100 px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-foreground-500"><span>Key</span><span>Value</span></div>
        <div className="divide-y divide-background-100">
          {Object.entries(secret.data).map(([key, value]) => (
            <div key={`${mount}\u001f${path}\u001f${secret.metadata.version}\u001f${key}`} className="grid grid-cols-[minmax(90px,120px)_1fr] items-center px-2.5 py-1 sm:items-start sm:py-2">
              <span className="break-all pr-2 font-mono text-xs font-medium text-foreground-700">{key}</span>
              <InspectorValue label={key} value={value} onClipboardFeedback={onClipboardFeedback} />
            </div>
          ))}
        </div>
      </div>
      )}
    </div>
  );
}

function InspectorSecretActions({
  mount,
  path,
  secret,
  environment,
  favorite,
  onToggleFavorite,
  onView,
  onEdit,
  permissions,
}: Pick<InspectorContentProps, 'mount' | 'path' | 'favorite' | 'onToggleFavorite' | 'onView' | 'onEdit' | 'permissions'> & {
  readonly secret: KvV2Secret;
  readonly environment: InspectorEnvironment;
}) {
  const [shareOpen, setShareOpen] = useState(false);
  const shareSession = environment.shareAvailable && canAttemptKvAction(permissions, 'canReadData')
    ? environment.session
    : undefined;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <InspectorCopyMenu mount={mount} path={path} data={secret.data} version={secret.metadata.version} />
      {shareSession && (
        <>
          <Tooltip content="Share this version once through a single-use token">
            <button type="button" aria-label="Share once" aria-haspopup="dialog" onClick={() => setShareOpen(true)} className="flex h-11 w-11 items-center justify-center rounded-md text-foreground-400 hover:bg-background-100 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-7 sm:w-7">
              <i className="ri-share-forward-line" aria-hidden="true" />
            </button>
          </Tooltip>
          <InspectorShareDialog
            open={shareOpen}
            onClose={() => setShareOpen(false)}
            session={shareSession}
            mount={mount}
            path={path}
            version={secret.metadata.version}
          />
        </>
      )}
      {onToggleFavorite && (
        <Tooltip content={favorite ? 'Remove from favorites' : 'Add to favorites'}>
          <button type="button" aria-label={`${favorite ? 'Unpin' : 'Pin'} secret ${mount}/${path}`} aria-pressed={favorite} onClick={onToggleFavorite} className={`flex h-11 w-11 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-7 sm:w-7 ${favorite ? 'text-warning-600 hover:bg-warning-100' : 'text-foreground-400 hover:bg-background-100 hover:text-warning-600'}`}>
            <i className={favorite ? 'ri-star-fill' : 'ri-star-line'} aria-hidden="true" />
          </button>
        </Tooltip>
      )}
      {onView && <Tooltip content="View secret full screen"><button type="button" aria-label="View secret full screen" onClick={onView} className="flex h-11 w-11 items-center justify-center rounded-md text-foreground-400 hover:bg-background-100 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-7 sm:w-7"><i className="ri-eye-line" aria-hidden="true" /></button></Tooltip>}
      {onEdit && canAttemptKvAction(permissions, 'canEdit') && <button type="button" onClick={onEdit} className="h-11 rounded-md bg-primary-500 px-3 text-[11px] font-medium text-background-50 hover:bg-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-7 sm:px-2">Edit secret</button>}
    </div>
  );
}

function WriteOnlyNotice({ permissions, onWriteOnly }: Pick<InspectorContentProps, 'permissions' | 'onWriteOnly'>) {
  const preflightUnavailable = permissions?.discovery === 'unavailable';
  return (
    <div className="rounded-md border border-warning-200 bg-warning-50 p-3 text-xs text-warning-800">
      <p className="font-semibold">{preflightUnavailable ? 'Write permission could not be checked in advance' : 'Write-only access is available'}</p>
      <p className="mt-1 leading-5">{preflightUnavailable ? 'Vault will make the final authorization decision. A write still replaces the complete secret document.' : 'You can submit a complete new document, but existing fields cannot be shown or preserved.'}</p>
      <button type="button" onClick={onWriteOnly} className="mt-2 h-11 rounded-md bg-primary-500 px-3 text-[11px] font-medium text-background-50 hover:bg-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-7 sm:px-2">{preflightUnavailable ? 'Try writing a new version…' : 'Write new version…'}</button>
    </div>
  );
}

function VersionNumber({ version, destroyed }: { readonly version: number; readonly destroyed: boolean }) {
  if (!destroyed) {
    return <span className="w-10 shrink-0 font-mono text-xs font-semibold text-foreground-800">v{version}</span>;
  }
  return (
    <span className="flex w-10 shrink-0 items-center gap-0.5 font-mono text-xs font-semibold text-foreground-400">
      <i className="ri-close-circle-line text-[11px] text-danger-500" aria-hidden="true" />
      <s>v{version}</s>
    </span>
  );
}

function InspectorVersionsTab({
  details,
  onRetry,
  onCompare,
  permissions,
  onDeleteLatest,
  onDeleteVersion,
  onUndelete,
  onDestroyVersion,
}: InspectorContentProps) {
  const { history, historyError } = details;
  if (!history) {
    return <div className="p-3"><ScopedResourceError title={historyError?.code === 'authorization' ? 'Version history is not allowed' : 'Version history could not be loaded'} error={historyError} onRetry={onRetry} /></div>;
  }
  return (
    <div className="space-y-1 p-3">
      {history.versions.map((version) => {
        const current = version.version === history.currentVersion;
        const deleted = versionState(version) === 'deleted';
        return (
          <div key={version.version} className={`flex items-center gap-3 rounded-md border px-2.5 py-2 ${current ? 'border-primary-200 bg-primary-50/30' : 'border-background-200'} ${version.destroyed ? 'bg-background-100' : ''}`}>
            <VersionNumber version={version.version} destroyed={version.destroyed} />
            <div className="min-w-0 flex-1">
              {current && !deleted && !version.destroyed && <Badge variant="success">Current</Badge>}
              {deleted && <Badge variant="danger">Deleted</Badge>}
              {version.destroyed && <Badge variant="danger">Destroyed</Badge>}
              {!current && !deleted && !version.destroyed && <Badge>Older</Badge>}
              <p className="mt-0.5 truncate text-[10px] text-foreground-500">{versionTimeline(version)}</p>
            </div>
            {!version.destroyed && (
              <div className="flex shrink-0 items-center gap-1">
                {!deleted && onCompare && <Tooltip content={`Compare version ${version.version} with another version`}><button type="button" aria-label={`Compare version ${version.version}`} onClick={onCompare} className="flex h-11 items-center gap-1 rounded-md px-3 text-[11px] font-medium text-primary-600 hover:bg-primary-50 hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-7 sm:px-2"><i className="ri-scales-line text-xs" aria-hidden="true" /> Compare</button></Tooltip>}
                <VersionActionsMenu version={version.version} current={current} deleted={deleted} permissions={permissions} onDeleteLatest={onDeleteLatest} onDeleteVersion={onDeleteVersion} onUndelete={onUndelete} onDestroyVersion={onDestroyVersion} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function InspectorMetadataTab({
  details,
  mount,
  path,
  onRetry,
  permissions,
  onEditMetadata,
  onDeleteMetadata,
}: InspectorContentProps) {
  const { history, historyError } = details;
  return (
    <div className="max-w-2xl space-y-3 p-3 text-xs">
      {history ? (
        <>
          <dl className="space-y-2">
            <div className="flex justify-between gap-3"><dt className="text-foreground-500">Logical path</dt><dd className="break-all text-right font-mono text-foreground-800">{mount}/{path}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-foreground-500">Created</dt><dd className="text-right text-foreground-800">{formatDateTime(history.createdTime)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-foreground-500">Updated</dt><dd className="text-right text-foreground-800">{formatDateTime(history.updatedTime)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-foreground-500">Current version</dt><dd className="font-mono text-foreground-800">{history.currentVersion}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-foreground-500">Oldest kept version</dt><dd className="font-mono text-foreground-800">{history.oldestVersion > 0 ? `v${history.oldestVersion}` : 'All versions kept'}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-foreground-500">Maximum versions</dt><dd className="font-mono text-foreground-800">{history.maxVersions === 0 ? 'Mount default' : history.maxVersions}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-foreground-500">Check-and-set required</dt><dd className="font-medium text-foreground-800">{history.casRequired ? 'Yes' : 'No'}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-foreground-500">Delete version after</dt><dd className="font-mono text-foreground-800">{history.deleteVersionAfter === '0s' ? 'Disabled' : history.deleteVersionAfter}</dd></div>
          </dl>
          {Object.keys(history.customMetadata).length > 0 && <CustomMetadata metadata={history.customMetadata} />}
          {canAttemptKvAction(permissions, 'canReadMetadata') && canAttemptKvAction(permissions, 'canUpdateMetadata') && onEditMetadata && <Button size="sm" onClick={onEditMetadata}><i className="ri-edit-line" aria-hidden="true" /> Edit key metadata</Button>}
        </>
      ) : <ScopedResourceError title={historyError?.code === 'authorization' ? 'Secret metadata is not allowed' : 'Secret metadata could not be loaded'} error={historyError} onRetry={onRetry} />}
      {canAttemptKvAction(permissions, 'canDeleteMetadata') && onDeleteMetadata && <div className="border-t border-background-200 pt-3"><button type="button" aria-label="Delete key permanently" onClick={onDeleteMetadata} className="min-h-11 rounded px-1 text-xs font-medium text-danger-600 hover:text-danger-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger-400 sm:min-h-7">Delete key permanently…</button></div>}
    </div>
  );
}

function CustomMetadata({ metadata }: { readonly metadata: Readonly<Record<string, string>> }) {
  return (
    <div className="border-t border-background-200 pt-3">
      <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-foreground-500">Custom metadata</p>
      {Object.entries(metadata).map(([key, value]) => <p key={key} className="mb-1 flex justify-between gap-3"><span className="min-w-0 break-all font-mono text-foreground-600">{key}</span><span className="min-w-0 break-all text-right text-foreground-800">{String(value)}</span></p>)}
    </div>
  );
}
