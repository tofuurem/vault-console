import { onlineManager } from '@tanstack/react-query';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { useSessionExpiryFromErrors } from '@/application/vault/access-lifecycle/lifecycle-queries';
import { useVaultSession } from '@/application/vault/VaultSessionContext';
import { VaultError } from '@/domain/vault/errors';

interface LocalResult<Output> {
  readonly data?: Output;
  readonly error?: unknown;
  readonly status: 'idle' | 'pending' | 'success' | 'error';
}

/**
 * Explicit, single-use operations. Neither request variables nor results enter
 * MutationCache. A caller handling success owns the result instead of this hook.
 */
export function useLocalMutation<Input, Output>({
  mutationFn,
  onSuccess,
}: {
  readonly mutationFn: (input: Input, signal: AbortSignal) => Promise<Output>;
  readonly onSuccess?: (output: Output, input: Input) => Promise<unknown> | void;
}) {
  const { session, expireSession } = useVaultSession();
  const [state, setState] = useState<LocalResult<Output>>({ status: 'idle' });
  const [requestId, setRequestId] = useState(0);
  const active = useRef<AbortController | undefined>(undefined);
  const reset = useCallback(() => {
    active.current?.abort();
    active.current = undefined;
    setState({ status: 'idle' });
  }, []);
  useLayoutEffect(() => {
    reset();
    return () => active.current?.abort();
  }, [reset, session?.serverUrl, session?.token]);
  useSessionExpiryFromErrors(expireSession, state.error);

  const mutateAsync = async (input: Input, callbacks?: {
    readonly onSuccess?: (output: Output) => void;
    readonly onError?: (error: unknown) => void;
  }) => {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    const { signal } = request;
    setRequestId((id) => id + 1);
    setState({ status: 'pending' });
    try {
      if (!session) throw new VaultError('session-expired');
      if (!onlineManager.isOnline()) throw new VaultError('unavailable');
      const output = await mutationFn(input, signal);
      signal.throwIfAborted();
      await onSuccess?.(output, input);
      signal.throwIfAborted();
      setState({ status: 'success', data: callbacks?.onSuccess ? undefined : output });
      callbacks?.onSuccess?.(output);
      return output;
    } catch (error) {
      if (!signal.aborted) {
        setState({ status: 'error', error });
        callbacks?.onError?.(error);
      }
      throw error;
    }
  };
  return {
    requestId,
    data: state.data,
    error: state.error,
    isPending: state.status === 'pending',
    isError: state.status === 'error',
    isSuccess: state.status === 'success',
    reset,
    mutateAsync,
    mutate: (input: Input, callbacks?: Parameters<typeof mutateAsync>[1]) => {
      void mutateAsync(input, callbacks).catch(() => undefined);
    },
  };
}
