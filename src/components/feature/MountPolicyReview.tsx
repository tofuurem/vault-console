import { useQuery } from '@tanstack/react-query';
import { useAccessControlGateway } from '@/application/vault/AccessControlGatewayContext';
import { useVaultSession } from '@/application/vault/VaultSessionContext';
import { useSessionExpiryFromErrors } from '@/application/vault/access-lifecycle/lifecycle-queries';
import { describeVaultError } from '@/domain/vault/errors';
import Button from '@/components/base/Button';

export default function MountPolicyReview({ mount }: { readonly mount: string }) {
  const { session, expireSession } = useVaultSession();
  const gateway = useAccessControlGateway();
  const review = useQuery({
    queryKey: ['vault', 'mount-policy-references', mount],
    queryFn: async ({ signal }) => {
      const { findMountPolicyReferences } = await import('@/application/vault/mount-policy-references');
      return findMountPolicyReferences(gateway, session!, mount, signal);
    },
    enabled: false,
    retry: false,
    gcTime: 0,
  });
  useSessionExpiryFromErrors(expireSession, review.error);
  return (
    <div className="space-y-2 break-words text-xs leading-5">
      <p>Existing policies can still apply when this path is reused. Check visible ACL policies for matching paths, including wildcards.</p>
      <Button size="sm" loading={review.isFetching} onClick={() => void review.refetch()}>Check ACL references</Button>
      {review.error && <p role="alert">{describeVaultError(review.error)}</p>}
      {review.data && !review.isFetching && !review.error && (
        <div role="status">
          <p>Matching paths in {review.data.matches.length} policies. Rules may grant or deny access.</p>
          {review.data.incomplete > 0 && (
            <p className="text-warning-800">Partial review. {review.data.incomplete} policies could not be read or interpreted.</p>
          )}
          <ul className="max-h-28 overflow-y-auto break-all font-mono">
            {review.data.matches.map((name) => <li key={name}>{name}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
