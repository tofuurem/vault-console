import { useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRuntimeConfig } from '@/application/config/RuntimeConfigContext';
import { useNavigationHistory } from '@/application/navigation-history/NavigationHistoryContext';
import { useToast } from '@/application/notifications/ToastContext';
import { useKvSearch } from '@/application/vault/search/KvSearchContext';
import { useVaultSession } from '@/application/vault/VaultSessionContext';
import type { KvV2Mount } from '@/domain/vault/contracts';
import DeleteMountForm from './DeleteMountForm';
import MountPolicyReview from './MountPolicyReview';
import Modal from '@/components/base/Modal';

export default function ManageKvMountDialog({ mount, onClose }: {
  readonly mount: KvV2Mount;
  readonly onClose: () => void;
}) {
  const pending = useRef(false);
  const search = useKvSearch();
  const history = useNavigationHistory();
  const toast = useToast();
  const navigate = useNavigate();
  const { environmentName } = useRuntimeConfig();
  const { session } = useVaultSession();
  const onDeleted = () => {
    search.removeMount?.(mount.path);
    history.removeMount?.(mount.path);
    toast.success(`Deleted KV storage ${mount.path}/.`);
    onClose();
    navigate('/home', { replace: true });
  };
  return (
    <Modal open onClose={() => { if (!pending.current) onClose(); }} title="Manage KV storage">
      <div className="space-y-4 p-4">
        <dl className="grid gap-2 break-all text-xs">
          <div><dt className="font-semibold">Storage</dt><dd>{mount.path}/ · KV v2</dd></div>
          <div><dt className="font-semibold">Vault server</dt><dd>{session?.serverUrl}</dd></div>
          {environmentName && <div><dt className="font-semibold">Environment</dt><dd>{environmentName}</dd></div>}
          <div><dt className="font-semibold">Accessor</dt><dd>{mount.accessor}</dd></div>
          {mount.description && <div><dt className="font-semibold">Description</dt><dd>{mount.description}</dd></div>}
        </dl>
        <MountPolicyReview mount={mount.path} />
        <DeleteMountForm target={{ ...mount, kind: 'kv-v2' }} enabled onDeleted={onDeleted}
          onPendingChange={(value) => { pending.current = value; }} />
      </div>
    </Modal>
  );
}
