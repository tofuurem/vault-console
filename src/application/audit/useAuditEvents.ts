import { useEffect } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';

import { vaultQueryKeys } from '@/application/query/vault-query-keys';
import { useSessionExpiryFromErrors } from '@/application/vault/access-lifecycle/lifecycle-queries';
import { useVaultSession } from '@/application/vault/VaultSessionContext';
import { normalizeVaultError } from '@/domain/vault/errors';
import { auditFilterKey, type AuditFilter } from '@/domain/audit/audit-events';
import { useAuditGateway } from './AuditGatewayContext';

const auditKeys = {
  allEvents: [...vaultQueryKeys.all, 'audit-events'] as const,
  status: () => [...vaultQueryKeys.all, 'audit-status'] as const,
  events: (filter: AuditFilter) => [...auditKeys.allEvents, ...auditFilterKey(filter)] as const,
};

/** Newest-first audit events for the current filter, paged backwards in time. */
export function useAuditEvents(filter: AuditFilter, onDenied: () => void) {
  const client = useQueryClient();
  const gateway = useAuditGateway();
  const vault = useVaultSession();
  const session = vault.session!;
  const status = useQuery({
    queryKey: auditKeys.status(),
    gcTime: 0,
    staleTime: 0,
    queryFn: ({ signal }) => gateway.status(session, signal),
    retry: false,
  });
  const events = useInfiniteQuery({
    queryKey: auditKeys.events(filter),
    enabled: status.isSuccess && status.data.available,
    gcTime: 0,
    queryFn: ({ pageParam, signal }) => gateway.events(session, filter, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last, _pages, _lastParam, seen) => {
      const cursor = last.nextCursor ?? last.nextBefore;
      return last.exhausted || !cursor || cursor.startsWith('0001-') || seen.includes(cursor)
        ? undefined
        : cursor;
    },
    retry: false,
    staleTime: 0,
  });
  useSessionExpiryFromErrors(vault.expireSession, status.error, events.error);
  const denied = [status.error, events.error].some((error) => {
    if (!error) return false;
    const code = normalizeVaultError(error).code;
    return code === 'authorization' || code === 'session-expired';
  });
  useEffect(() => {
    if (!denied) return;
    // Removing the queries cancels reads for the current and earlier filters.
    onDenied();
    client.removeQueries({ queryKey: auditKeys.allEvents });
    client.removeQueries({ queryKey: auditKeys.status() });
  }, [client, denied, onDenied]);
  return { status, events, denied };
}
