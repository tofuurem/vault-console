import { MutationCache, onlineManager, QueryClient } from '@tanstack/react-query';

import { normalizeVaultError, VaultError } from '@/domain/vault/errors';

export function createVaultQueryClient(): QueryClient {
  return new QueryClient({
    mutationCache: new MutationCache({
      onMutate: () => {
        if (!onlineManager.isOnline()) throw new VaultError('unavailable');
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: false,
        retry: (failureCount, cause) => {
          const error = normalizeVaultError(cause);
          return failureCount < 1 && error.retryable;
        },
      },
      mutations: {
        // Refuse an offline operation immediately. Never resume old user intent on reconnect.
        networkMode: 'always',
        retry: false,
      },
    },
  });
}
