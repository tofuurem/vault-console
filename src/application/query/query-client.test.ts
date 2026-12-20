import { onlineManager } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { createVaultQueryClient } from './query-client';

it('rejects an offline mutation instead of replaying it after navigation', async () => {
  const client = createVaultQueryClient();
  client.mount();
  const mutationFn = vi.fn(async () => undefined);
  const mutation = client.getMutationCache().build(client, { mutationFn });
  try {
    onlineManager.setOnline(false);
    await expect(mutation.execute(undefined)).rejects.toMatchObject({ code: 'unavailable' });
    onlineManager.setOnline(true);
    await client.resumePausedMutations();
    expect(mutationFn).not.toHaveBeenCalled();
    expect(mutation.state.isPaused).toBe(false);
  } finally {
    onlineManager.setOnline(true);
    client.clear();
    client.unmount();
  }
});
