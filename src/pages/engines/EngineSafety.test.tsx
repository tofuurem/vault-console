import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { engineQueryKeys } from '@/application/engines/useSecretEngines';
import { VaultSessionContext } from '@/application/vault/VaultSessionContext';
import { vaultToken } from '@/domain/vault/sensitive-value';
import { testVaultSession, vaultSessionContextValue } from '@/test/vault-session-context';
import type { VaultApiResponse } from '@/domain/engines/engines';
import { VaultError } from '@/domain/vault/errors';
import { fakeEnginesGateway, fakeVaultApi, renderWithEngines, testEngine } from '@/test/engines';
import EnginesPage from './page';

const mount = testEngine('aws', 'aws');
const response = (secret: string): VaultApiResponse => ({ data: { example: secret }, warnings: [] });
const button = (name: string) => screen.findByRole('button', { name });

function setup() {
  const api = fakeVaultApi();
  const engines = fakeEnginesGateway([mount]);
  const view = renderWithEngines(<EnginesPage />, { engines, api, url: '/engines/aws/roles', route: '/engines/*' });
  return { ...view, user: userEvent.setup(), api, engines };
}

async function revealed() {
  const view = setup();
  vi.mocked(view.api.read).mockResolvedValueOnce(response('first-value'));
  await view.user.click(await button('Read'));
  await view.user.click(await button('Reveal all'));
  expect(screen.getByText('first-value')).toBeVisible();
  return view;
}

describe('explicit engine requests', () => {
  it('never queues a disconnected delete for reconnect', async () => {
    const { api, user, client } = setup();
    await user.click(await button('Delete'));
    const dialog = await screen.findByRole('dialog', { name: 'Delete path' });
    onlineManager.setOnline(false);
    try {
      await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
      expect(client.getMutationCache().getAll()).toHaveLength(0);
    } finally {
      await act(async () => onlineManager.setOnline(true));
    }
    expect(api.remove).not.toHaveBeenCalled();
  });


  it('masks each read at the same path and drops it on Clear', async () => {
    const { api, user, client } = await revealed();
    vi.mocked(api.read).mockResolvedValueOnce(response('next-value'));
    await user.click(await button('Read'));
    await waitFor(() => expect(screen.queryByText('first-value')).not.toBeInTheDocument());
    expect(screen.queryByText('next-value')).not.toBeInTheDocument();
    await user.click(await button('Reveal all'));
    expect(screen.getByText('next-value')).toBeVisible();
    await user.click(await button('Clear'));
    expect(screen.queryByRole('region', { name: 'Read aws/roles' })).not.toBeInTheDocument();
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });

  it('drops revealed data on a failed read', async () => {
    const { api, user } = await revealed();
    vi.mocked(api.read).mockRejectedValueOnce(new VaultError('unavailable'));
    await user.click(await button('Read'));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByText('first-value')).not.toBeInTheDocument();
    expect(api.read).toHaveBeenCalledTimes(2);
  });

  it('clears on cancelled Write and hides the new write result without caching body or response', async () => {
    const { api, user, client } = await revealed();
    await user.click(await button('Write'));
    await user.click(await button('Cancel'));
    expect(screen.queryByText('first-value')).not.toBeInTheDocument();
    vi.mocked(api.read).mockResolvedValueOnce(response('another-value'));
    await user.click(await button('Read'));
    await user.click(await button('Reveal all'));
    vi.mocked(api.write).mockResolvedValueOnce(response('written-value'));
    await user.click(await button('Write'));
    const body = screen.getByLabelText('Request body (JSON)');
    await user.clear(body);
    await user.type(body, '{{"password":"private-body"}');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Write' }));
    expect(await screen.findByRole('region', { name: 'Response from aws/roles' })).toBeVisible();
    expect(screen.queryByText('written-value')).not.toBeInTheDocument();
    await user.click(await button('Clear'));
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });

  it('expires the session on an explicit read without caching the failure', async () => {
    const vault = vaultSessionContextValue();
    const api = fakeVaultApi({ read: async () => { throw new VaultError('session-expired'); } });
    const { client } = renderWithEngines(<EnginesPage />, {
      vault, engines: fakeEnginesGateway([mount]), api, url: '/engines/aws/roles', route: '/engines/*',
    });
    await userEvent.setup().click(await button('Read'));
    await waitFor(() => expect(vault.expireSession).toHaveBeenCalledOnce());
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });

  it('ignores a read that finishes after navigation', async () => {
    const { api, user, client } = setup();
    let finish!: (value: VaultApiResponse) => void;
    vi.mocked(api.read).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await user.click(await button('Read'));
    await user.click(await button('aws/'));
    await act(async () => finish(response('late-value')));
    expect(screen.queryByRole('region', { name: 'Read aws/roles' })).not.toBeInTheDocument();
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });
});

const current = { description: 'new settings', defaultLeaseTtlSeconds: 60, maxLeaseTtlSeconds: 3600 };

async function editSettings() {
  const view = setup();
  await view.user.click(await button('Engine settings'));
  const field = await screen.findByLabelText('Max lease TTL');
  await view.user.type(field, '7h');
  return { ...view, field };
}

describe('tuning a mount', () => {
  it.each(['accessor', 'kind', 'settings', 'unavailable'])('keeps the draft on %s conflict or check failure', async (reason) => {
    const { engines, user, field } = await editSettings();
    if (reason === 'accessor') vi.mocked(engines.listEngines).mockResolvedValue([{ ...mount, accessor: 'replacement' }]);
    if (reason === 'kind') vi.mocked(engines.listEngines).mockResolvedValue([{ ...mount, kind: 'pki' }]);
    if (reason === 'settings') vi.mocked(engines.readTune).mockResolvedValue(current);
    if (reason === 'unavailable') vi.mocked(engines.readTune).mockRejectedValue(new VaultError('unavailable'));
    await user.click(await button('Save settings'));
    expect(await button('Reload settings')).toBeVisible();
    expect(field).toHaveValue('7h');
    expect(engines.tuneEngine).not.toHaveBeenCalled();
  });

  it('keeps the original draft through discovery of a replacement, then reloads its settings', async () => {
    const { client, engines, user, field } = await editSettings();
    vi.mocked(engines.listEngines).mockResolvedValue([{ ...mount, accessor: 'replacement' }]);
    vi.mocked(engines.readTune).mockResolvedValue(current);
    await act(async () => { await client.invalidateQueries({ queryKey: engineQueryKeys.all() }); });
    const reload = await button('Reload settings');
    expect(field).toHaveValue('7h');
    expect(await button('Save settings')).toBeDisabled();
    await user.click(reload);
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue('new settings'));
    expect(engines.tuneEngine).not.toHaveBeenCalled();
  });

  it('does not bind a late reload to a new accessor after discovery changes mid-read', async () => {
    const { client, engines, user } = await editSettings();
    vi.mocked(engines.readTune).mockResolvedValueOnce(current);
    await user.click(await button('Save settings'));
    let finish!: (value: typeof current) => void;
    vi.mocked(engines.readTune)
      .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValue({ ...current, description: 'replacement settings' });
    await user.click(await button('Reload settings'));
    await waitFor(() => expect(engines.readTune).toHaveBeenCalledTimes(3));
    vi.mocked(engines.listEngines).mockResolvedValue([{ ...mount, accessor: 'replacement' }]);
    await act(async () => { await client.invalidateQueries({ queryKey: engineQueryKeys.all(), exact: true }); });
    await screen.findByText('replacement');
    await act(async () => finish({ ...current, description: 'obsolete settings' }));
    expect(screen.getByLabelText('Max lease TTL')).toHaveValue('7h');
    expect(await button('Save settings')).toBeDisabled();
    await user.click(await button('Reload settings'));
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue('replacement settings'));
    expect(engines.tuneEngine).not.toHaveBeenCalled();
  });

  it('does not replay a save after reconnecting', async () => {
    const { engines, user, field } = await editSettings();
    onlineManager.setOnline(false);
    try {
      await user.click(await button('Save settings'));
      expect(await button('Reload settings')).toBeVisible();
      expect(field).toHaveValue('7h');
    } finally {
      await act(async () => onlineManager.setOnline(true));
    }
    expect(engines.tuneEngine).not.toHaveBeenCalled();
  });

  it('does not retry a write after a lost response', async () => {
    const { engines, user, field } = await editSettings();
    vi.mocked(engines.tuneEngine).mockRejectedValue(new VaultError('unavailable'));
    await user.click(await button('Save settings'));
    expect(await button('Reload settings')).toBeVisible();
    expect(field).toHaveValue('7h');
    expect(engines.tuneEngine).toHaveBeenCalledOnce();
  });

  it('discards revealed data and stops pending settings checks across sessions', async () => {
    const engines = fakeEnginesGateway([mount]);
    const api = fakeVaultApi({ read: async () => response('old-session-secret') });
    let replace!: () => void;
    function Session() {
      const [vault, setVault] = useState(vaultSessionContextValue);
      replace = () => setVault(vaultSessionContextValue({ session: { ...testVaultSession, token: vaultToken('hvs.next') } }));
      return <VaultSessionContext.Provider value={vault}><EnginesPage /></VaultSessionContext.Provider>;
    }
    const { client } = renderWithEngines(<Session />, { engines, api, url: '/engines/aws/roles', route: '/engines/*' });
    const user = userEvent.setup();
    await user.click(await button('Read'));
    await user.click(await button('Reveal all'));
    expect(screen.getByText('old-session-secret')).toBeVisible();
    await user.click(await button('Engine settings'));
    await user.type(await screen.findByLabelText('Max lease TTL'), '7h');
    let finish!: (value: typeof current) => void;
    vi.mocked(engines.readTune).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await user.click(await button('Save settings'));
    await waitFor(() => expect(engines.readTune).toHaveBeenCalledTimes(2));
    act(() => replace());
    await act(async () => finish({ description: '', defaultLeaseTtlSeconds: 0, maxLeaseTtlSeconds: 0 }));
    expect(screen.queryByText('old-session-secret')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Max lease TTL')).not.toBeInTheDocument();
    expect(engines.tuneEngine).not.toHaveBeenCalled();
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });

  it('does not replace edits on background refresh and reloads only on request', async () => {
    const { client, engines, user, field } = await editSettings();
    vi.mocked(engines.readTune).mockResolvedValue(current);
    await act(async () => { await client.invalidateQueries({ queryKey: engineQueryKeys.tune('aws') }); });
    await user.click(await button('Save settings'));
    await button('Reload settings');
    expect(field).toHaveValue('7h');
    expect(engines.tuneEngine).not.toHaveBeenCalled();
    await user.click(await button('Reload settings'));
    await waitFor(() => expect(screen.getByLabelText('Description')).toHaveValue('new settings'));
  });
});
