import { expect, test } from '@playwright/test';

const vaultToken = process.env.E2E_VAULT_TOKEN;
const limitedVaultToken = process.env.E2E_LIMITED_VAULT_TOKEN;
const partialListVaultToken = process.env.E2E_PARTIAL_LIST_VAULT_TOKEN;
const restrictedAccessToken = process.env.E2E_RESTRICTED_ACCESS_TOKEN;
const revocableVaultToken = process.env.E2E_REVOCABLE_VAULT_TOKEN;
const restoredRevocableVaultToken = process.env.E2E_RESTORED_REVOCABLE_VAULT_TOKEN;
const writeOnlyVaultToken = process.env.E2E_WRITE_ONLY_VAULT_TOKEN;
const selfServiceVaultToken = process.env.E2E_SELF_SERVICE_VAULT_TOKEN;

test.skip(!vaultToken, 'E2E_VAULT_TOKEN is supplied by the disposable real-Vault harness.');

async function login(page: import('@playwright/test').Page, token = vaultToken, explorerPath = '/explorer') {
  await page.goto('/login');
  await expect(page.getByLabel('Vault server')).toHaveCount(0);
  await expect(page.getByText('Vault is ready')).toBeVisible();
  await page.getByRole('tab', { name: 'Token' }).click();
  await page.getByLabel('Vault token').fill(token!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  // Sign-in lands on Overview, or on the page a previous session was redirected from.
  await expect(page).not.toHaveURL(/\/login$/);
  await page.goto(explorerPath);
  await expect(page.getByRole('heading', { name: 'Application secrets' })).toBeVisible();
}

async function loginAndRevokeToken(page: import('@playwright/test').Page, token: string) {
  // Use a one-key folder and wait for its lazy metadata read. Otherwise a
  // background 403 can end the session before the explicit refresh or reload.
  await Promise.all([
    page.waitForResponse((response) => (
      response.url().endsWith('/v1/sys/capabilities-self')
      && response.request().postDataJSON()?.paths?.includes('applications/config')
    )),
    login(page, token, '/explorer/applications/platform/'),
  ]);
  await expect(page.locator('tr[data-row-path="platform/api"] time')).toBeVisible();
  const response = await page.request.post('/v1/auth/token/revoke', {
    headers: { 'X-Vault-Token': vaultToken! },
    data: { token },
  });
  expect(response.ok()).toBe(true);
}

test('migrates persistent settings out of the native Vault token namespace', async ({ page }) => {
  await page.goto('/login');
  await page.evaluate(() => {
    localStorage.setItem('vault-console:theme', 'dark');
    localStorage.setItem(
      'vault-console:inspector-layout:v1',
      JSON.stringify({ placement: 'right', bottomRatio: 0.5, rightWidth: 440 }),
    );
    localStorage.setItem(
      'vault-native-token-record',
      JSON.stringify({ token: 'native-placeholder', policies: ['default'] }),
    );
  });

  await page.reload();

  await expect(page.getByRole('heading', { name: 'Vault Console' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const storage = await page.evaluate(() => ({
    legacyKeys: Object.keys(localStorage).filter((key) => key.startsWith('vault-console')),
    theme: localStorage.getItem('vc-console:theme'),
    inspector: localStorage.getItem('vc-console:inspector-layout:v1'),
    native: localStorage.getItem('vault-native-token-record'),
  }));
  expect(storage.legacyKeys).toEqual([]);
  expect(storage.theme).toBe('dark');
  expect(storage.inspector).toContain('"placement":"right"');
  expect(JSON.parse(storage.native ?? '{}')).toMatchObject({ token: 'native-placeholder' });
});

test('rejects invalid tokens and expires active or restored revoked sessions', async ({ page }) => {
  test.skip(
    !revocableVaultToken || !restoredRevocableVaultToken,
    'Revocable tokens are supplied by the disposable real-Vault harness.',
  );

  await page.goto('/login');
  await page.getByRole('tab', { name: 'Token' }).click();
  await page.getByLabel('Vault token').fill('invalid-e2e-vault-token');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('alert')).toContainText(
    'Your Vault session has expired. Sign in again.',
  );
  await expect(page.getByRole('heading', { name: 'Application secrets' })).toHaveCount(0);

  await loginAndRevokeToken(page, revocableVaultToken!);
  await page.getByRole('button', { name: 'Refresh directory' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('alert')).toContainText(
    'Your Vault session expired. Sign in again.',
  );

  await loginAndRevokeToken(page, restoredRevocableVaultToken!);
  await page.reload();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('alert')).toContainText(
    'Your Vault session expired. Sign in again.',
  );
  expect(await page.evaluate(() => sessionStorage.getItem('vc-console.session.v1'))).toBeNull();
});

test('restores the authenticated route after a full page reload', async ({ page }) => {
  await login(page);

  await page.getByRole('button', { name: 'Open folder platform/' }).click();
  await expect(page).toHaveURL(/\/explorer\/applications\/platform\/$/);
  await expect(page.getByRole('button', { name: 'Inspect secret platform/api' })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/explorer\/applications$/);
  await expect(page.getByRole('button', { name: 'Open folder platform/' })).toBeVisible();

  await page.goForward();
  await expect(page).toHaveURL(/\/explorer\/applications\/platform\/$/);
  await expect(page.getByRole('button', { name: 'Inspect secret platform/api' })).toBeVisible();

  await page.reload();

  await expect(page).toHaveURL(/\/explorer\/applications\/platform\/$/);
  await expect(page.getByRole('heading', { name: 'Application secrets' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Inspect secret platform/api' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Vault Console' })).toHaveCount(0);
});

test('persists dark appearance and finds a nested logical path across the mount', async ({ page }) => {
  await login(page);

  await page.getByRole('button', { name: /^Session menu/ }).click();
  await page.getByRole('radio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.getByRole('radio', { name: 'Entire mount' }).click();
  await page.getByRole('searchbox', { name: 'Search secret paths' }).fill('api');
  await expect(page.getByRole('button', {
    name: 'Open secret platform/api',
  })).toBeVisible();
  await page.getByRole('button', { name: 'Open secret platform/api' }).click();
  await expect(page).toHaveURL(/secret=platform%2Fapi/);
  await expect(page.getByText('URL', { exact: true })).toBeVisible();
});

test('uses favorites and recent paths from navigation and the command palette', async ({ page }) => {
  await login(page);

  await page.getByRole('button', { name: 'Pin secret shared' }).click();
  await expect(page.getByRole('button', {
    name: 'Open favorites path applications/shared',
  })).toBeVisible();

  await page.getByRole('button', { name: 'Inspect secret nested' }).click();
  await expect(page.getByText('service', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close inspector' }).click();
  await expect(page.getByRole('button', {
    name: 'Open recent path applications/nested',
  })).toBeVisible();

  await page.getByRole('button', { name: 'Open folder platform/' }).click();
  await page.keyboard.press('Control+K');
  await page.getByRole('combobox', { name: 'Search commands' }).fill('applications/shared');
  const favorite = page.getByRole('option', { name: /applications\/shared/ });
  await expect(favorite).toContainText('Favorite secret');
  await favorite.click();
  await expect(page).toHaveURL(/\/explorer\/applications\?secret=shared$/);
  await expect(page.getByText('API_KEY', { exact: true })).toBeVisible();
});

test('keeps recursive search useful when one listed prefix is forbidden', async ({ page }) => {
  test.skip(
    !partialListVaultToken,
    'E2E_PARTIAL_LIST_VAULT_TOKEN is supplied by the disposable real-Vault harness.',
  );
  await login(page, partialListVaultToken);

  await expect(page.getByRole('button', { name: 'Open folder private/' })).toBeVisible();
  await page.getByRole('radio', { name: 'Entire mount' }).click();
  await page.getByRole('searchbox', { name: 'Search secret paths' }).fill('api');

  await expect(page.getByRole('button', {
    name: 'Open secret platform/api',
  })).toBeVisible();
  await expect(page.getByText(/Partial coverage · .* · 1 inaccessible/)).toBeVisible();
});

test('collapses and expands a deeply linked logical path without losing the route', async ({ page }) => {
  await login(page);
  await page.goto('/explorer/applications/deep/one/two/three/four/five/');

  await expect(page).toHaveURL(/\/explorer\/applications\/deep\/one\/two\/three\/four\/five\/$/);
  await expect(page.getByRole('button', { name: 'Inspect secret deep/one/two/three/four/five/secret' }))
    .toBeVisible();
  const breadcrumbs = page.getByRole('navigation', { name: 'Secret path' });
  const expand = breadcrumbs.getByRole('button', { name: 'Show 3 hidden path segments' });
  await expect(expand).toBeVisible();
  await expect(breadcrumbs.getByRole('button', { name: 'one/', exact: true })).toHaveCount(0);
  await expand.click();
  await expect(breadcrumbs.getByRole('button', { name: 'one/', exact: true })).toBeVisible();
  await breadcrumbs.getByRole('button', { name: 'Collapse middle path segments' }).click();
  await expect(breadcrumbs.getByRole('button', { name: 'one/', exact: true })).toHaveCount(0);
});

test('signs in with userpass without persisting the password and signs out cleanly', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('tab', {
    name: 'Username & password',
  })).toHaveAttribute('aria-selected', 'true');
  const username = page.getByLabel('Username', { exact: true });
  const password = page.getByLabel('Password', { exact: true });
  await expect(username).toHaveAttribute('name', 'username');
  await expect(username).toHaveAttribute('autocomplete', 'username');
  await expect(username).toHaveAttribute('required', '');
  await expect(password).toHaveAttribute('name', 'password');
  await expect(password).toHaveAttribute('autocomplete', 'current-password');
  await expect(password).toHaveAttribute('required', '');

  await username.evaluate((input) => {
    input.setAttribute('data-e2e-native-node', 'stable');
  });
  await page.getByRole('tab', { name: 'Token' }).click();
  await expect(page.getByLabel('Vault token')).toBeVisible();
  await page.getByRole('tab', { name: 'Username & password' }).click();
  await expect(username).toHaveAttribute('data-e2e-native-node', 'stable');

  await username.fill('e2e-login');
  await password.fill('e2e-password');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  const storedSession = await page.evaluate(() => sessionStorage.getItem('vc-console.session.v1'));
  expect(storedSession).toContain('"authMethod":"userpass"');
  expect(storedSession).not.toContain('e2e-password');

  await page.getByRole('button', { name: /^Session menu/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test('copies, renews, and revokes the current token without density controls', async ({ page }) => {
  test.skip(
    !selfServiceVaultToken,
    'E2E_SELF_SERVICE_VAULT_TOKEN is supplied by the disposable real-Vault harness.',
  );
  await login(page, selfServiceVaultToken);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(page.url()).origin,
  });

  await page.getByRole('button', { name: /^Session menu/ }).click();
  await expect(page.getByText('Table density')).toHaveCount(0);
  await expect(page.getByText('Compact', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Comfortable', { exact: true })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(selfServiceVaultToken!);

  await page.getByRole('button', { name: 'Copy token' }).click();
  await expect(page.getByRole('button', { name: 'Token copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(selfServiceVaultToken);
  await expect(page.locator('body')).not.toContainText(selfServiceVaultToken!);

  await page.getByRole('button', { name: 'Renew token' }).click();
  await expect(page.getByText("Session renewed with Vault's returned TTL.")).toBeVisible();
  await page.getByRole('button', { name: 'Revoke token…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Revoke current token' });
  await expect(dialog).toContainText('This changes state in Vault');
  await dialog.getByRole('button', { name: 'Revoke token' }).click();

  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('alert')).toContainText(
    'Token revoked. Sign in with another Vault token or userpass account.',
  );
  const lookup = await page.request.post('/v1/auth/token/lookup', {
    headers: { 'X-Vault-Token': vaultToken! },
    data: { token: selfServiceVaultToken },
  });
  expect(lookup.ok()).toBe(false);
});

test('reads secret data when metadata history is denied', async ({ page }) => {
  test.skip(!limitedVaultToken, 'E2E_LIMITED_VAULT_TOKEN is supplied by the disposable real-Vault harness.');
  await login(page, limitedVaultToken);

  await page.getByText('shared', { exact: true }).first().click();
  await expect(page.getByText('API_KEY')).toBeVisible();
  await expect(page.getByText('Secret data is not allowed')).toHaveCount(0);

  await page.getByRole('tab', { name: 'Versions' }).click();
  await expect(page.getByText('Version history is not allowed')).toBeVisible();

  const metadata = await page.request.get('/v1/applications/metadata/shared', {
    headers: { 'X-Vault-Token': limitedVaultToken! },
  });
  expect(metadata.status()).toBe(403);
});

test('opens an exact path and replaces a write-only secret with an explicit strategy', async ({ page }) => {
  test.skip(
    !writeOnlyVaultToken,
    'E2E_WRITE_ONLY_VAULT_TOKEN is supplied by the disposable real-Vault harness.',
  );
  await login(page, writeOnlyVaultToken);

  await expect(page.getByText('This folder is outside your Vault policy')).toBeVisible();
  await page.getByLabel('Secret path relative to applications').fill('write-only-existing');
  await page.getByRole('button', { name: 'Open exact path' }).click();
  await expect(page).toHaveURL(/secret=write-only-existing/);
  await expect(page.getByText('Write permission could not be checked in advance')).toBeVisible();
  await page.getByRole('button', { name: 'Try writing a new version…' }).click();

  const drawer = page.getByRole('dialog', { name: 'Write secret without read access' });
  for (const width of [430, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await drawer.evaluate((element) => {
      const row = element.querySelector<HTMLInputElement>('input[aria-label="Secret key"]')?.parentElement;
      return {
        dialog: element.scrollWidth - element.clientWidth,
        row: row ? row.scrollWidth - row.clientWidth : Number.POSITIVE_INFINITY,
        document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    expect(overflow.dialog).toBeLessThanOrEqual(1);
    expect(overflow.row).toBeLessThanOrEqual(1);
    expect(overflow.document).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await drawer.getByLabel('Secret key').first().fill('REPLACEMENT');
  await drawer.getByLabel('Value for REPLACEMENT', { exact: true }).fill('written-without-read');
  await drawer.getByRole('button', { name: 'Review write' }).click();
  await expect(drawer.getByText('Create only · CAS 0')).toBeVisible();
  await drawer.getByRole('button', { name: 'Write complete secret' }).click();
  await expect(drawer.getByRole('alert')).toContainText('The CAS check failed');

  await drawer.getByRole('button', { name: 'Back' }).click();
  await drawer.getByLabel('Write without CAS').check();
  await drawer.getByRole('button', { name: 'Review write' }).click();
  const write = drawer.getByRole('button', { name: 'Write complete secret' });
  await expect(write).toBeDisabled();
  await drawer.getByLabel(/I understand that this can replace/).check();
  await write.click();
  await expect(page.getByText(
    'Wrote applications/write-only-existing as version 2 with no CAS.',
  )).toBeVisible();

  const response = await page.request.get('/v1/applications/data/write-only-existing', {
    headers: { 'X-Vault-Token': vaultToken! },
  });
  expect(response.ok()).toBe(true);
  expect((await response.json()).data.data).toEqual({
    REPLACEMENT: 'written-without-read',
  });
});

test('creates and opens a KV v2 mount through real Vault', async ({ page }) => {
  await login(page);

  await page.getByRole('button', { name: 'Create KV v2 mount' }).click();
  await page.getByLabel('Mount path').fill('e2e-created');
  await page.getByLabel('Description').fill('Created by browser E2E');
  await expect(page.getByText('Permission verified for this path.')).toBeVisible();
  await page.getByRole('button', { name: 'Create mount' }).click();

  await expect(page).toHaveURL(/\/explorer\/e2e-created$/);
  await expect(page.getByRole('heading', { name: 'Created by browser E2E' })).toBeVisible();
  const mounts = await page.request.get('/v1/sys/mounts', {
    headers: { 'X-Vault-Token': vaultToken! },
  });
  expect(mounts.ok()).toBe(true);
  const body = await mounts.json();
  expect(body.data['e2e-created/'].options.version).toBe('2');
});

test('removes an entire nested KV v2 mount and preserves the neighboring store', async ({ page }) => {
  const mount = 'release-check/remove-storage';
  const headers = { 'X-Vault-Token': vaultToken! };
  const create = await page.request.post(`/v1/sys/mounts/${mount}`, {
    headers,
    data: { type: 'kv', options: { version: '2' } },
  });
  expect(create.ok()).toBe(true);
  const aclName = 'test-storage-readers';
  expect((await page.request.post('/v1/sys/policies/acl/' + aclName, {
    headers, data: { policy: 'path "' + mount + '/data/*" { capabilities = ["read"] }' },
  })).ok()).toBe(true);
  for (const value of ['first', 'second']) {
    const write = await page.request.post(`/v1/${mount}/data/example`, { headers, data: { data: { value } } });
    expect(write.ok()).toBe(true);
  }

  await login(page);
  await page.goto(`/explorer/${encodeURIComponent(mount)}`);
  await page.getByRole('button', { name: 'Manage storage', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Manage KV storage' });
  const remove = dialog.getByRole('button', { name: 'Delete entire KV storage' });
  await expect(remove).toBeDisabled();
  await dialog.getByRole('button', { name: 'Check ACL references' }).click();
  await expect(dialog.getByText(aclName, { exact: true })).toBeVisible();
  await dialog.getByLabel(`Type DELETE ${mount}/ to confirm`).fill(`DELETE ${mount}/`);
  await remove.click();
  await expect(page).toHaveURL(/\/home$/);
  const mounts = await page.request.get('/v1/sys/mounts', { headers });
  expect((await mounts.json()).data).not.toHaveProperty(`${mount}/`);
  expect((await page.request.get('/v1/applications/data/shared', { headers })).ok()).toBe(true);
  await page.goto(`/explorer/${encodeURIComponent(mount)}`);
  await expect(page.getByRole('heading', { name: 'KV storage unavailable' })).toBeVisible();
  await page.getByRole('button', { name: 'Create KV v2 mount' }).click();
  await page.getByLabel('Mount path').fill(mount);
  await page.getByRole('button', { name: 'Check ACL references' }).click();
  await expect(page.getByRole('dialog').getByText(aclName, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Create mount' }).click();
  await expect(page.getByRole('button', { name: 'Manage storage', exact: true })).toBeVisible();
  expect((await page.request.get('/v1/' + mount + '/data/example', { headers })).status()).toBe(404);
});

test('creates a service account and revokes one issuance without affecting the other', async ({ page }) => {
  const headers = { 'X-Vault-Token': vaultToken! };
  const mount = 'release-approle';
  const name = 'ci-deploy';
  expect((await page.request.post(`/v1/sys/auth/${mount}`, { headers, data: { type: 'approle' } })).ok()).toBe(true);
  await login(page);
  await page.goto(`/access-control/service-accounts?mount=${mount}`);
  await page.getByRole('button', { name: 'Create service account' }).click();
  await page.getByLabel('Role name', { exact: true }).fill(name);
  await page.getByText('Add direct KV access', { exact: true }).click();
  await page.getByLabel('KV mount', { exact: true }).selectOption('applications');
  await page.getByLabel('Target type', { exact: true }).selectOption('secret');
  await page.getByLabel('Logical path', { exact: true }).fill('shared');
  await page.getByRole('button', { name: 'Add target', exact: true }).click();
  await page.getByLabel('Secret ID uses', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.getByRole('button', { name: 'Get Role ID' }).click();
  const roleId = await page.getByLabel('Role ID', { exact: true }).inputValue();
  const issue = async (recipient: string) => {
    await page.getByLabel('Recipient label').fill(recipient);
    await page.getByRole('button', { name: 'Issue wrapped Secret ID' }).click();
    const wrappingToken = await page.getByLabel('Wrapping token', { exact: true }).inputValue();
    const response = await page.request.post('/v1/sys/wrapping/unwrap', {
      headers: { 'X-Vault-Token': wrappingToken },
    });
    expect(response.ok()).toBe(true);
    await page.getByRole('button', { name: 'Clear wrapping token' }).click();
    return (await response.json()).data;
  };

  const first = await issue('runner-a');
  const second = await issue('runner-b');
  const row = page.getByRole('listitem').filter({ hasText: first.secret_id_accessor });
  await row.getByRole('button', { name: 'Revoke Secret ID', exact: true }).click();
  await row.getByRole('button', { name: 'Confirm revoke Secret ID' }).click();
  await expect(row).toHaveCount(0);

  const authenticate = (secret_id: string) => page.request.post(`/v1/auth/${mount}/login`, {
    data: { role_id: roleId, secret_id },
  });
  expect((await authenticate(first.secret_id)).ok()).toBe(false);
  const successful = await authenticate(second.secret_id);
  expect(successful.ok()).toBe(true);
  const serviceToken = (await successful.json()).auth.client_token;
  expect((await page.request.get('/v1/applications/data/shared', {
    headers: { 'X-Vault-Token': serviceToken },
  })).ok()).toBe(true);
  await page.goto('/explorer/applications?secret=shared');
  await page.getByRole('tab', { name: 'Access', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Service accounts' }).getByText(name, { exact: true })).toBeVisible();
});

test('enables a Transit engine, creates a key, and round-trips a ciphertext', async ({ page }) => {
  await login(page);

  await page.getByRole('button', { name: 'Enable secrets engine' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Enable secrets engine' });
  await dialog.getByRole('radio', { name: /Transit/ }).click();
  await dialog.getByLabel('Mount path').fill('e2e-transit');
  await dialog.getByRole('button', { name: 'Enable Transit' }).click();
  await expect(page).toHaveURL(/\/engines\/e2e-transit$/);

  await page.getByRole('button', { name: 'Create key' }).first().click();
  await page.getByLabel('Key name').fill('orders');
  await page.getByRole('dialog').getByRole('button', { name: 'Create key' }).click();
  await expect(page).toHaveURL(/\/engines\/e2e-transit\/keys\/orders/);

  await page.getByRole('textbox', { name: 'Plaintext' }).fill('order 1042');
  await page.getByRole('button', { name: 'Encrypt', exact: true }).last().click();
  const ciphertext = page.getByRole('region', { name: 'Ciphertext' }).locator('output');
  await expect(ciphertext).toHaveText(/^vault:v1:/);
  expect(page.url()).not.toContain('1042');

  const decrypted = await page.request.post('/v1/e2e-transit/decrypt/orders', {
    headers: { 'X-Vault-Token': vaultToken! },
    data: { ciphertext: (await ciphertext.textContent())?.trim() },
  });
  expect(decrypted.ok()).toBe(true);
  const body = await decrypted.json();
  expect(Buffer.from(body.data.plaintext, 'base64').toString()).toBe('order 1042');
});

test('browses KV v2 and creates an identity-backed user in real Vault', async ({ page }) => {
  await login(page);

  await page.getByText('shared', { exact: true }).first().click();
  await expect(page.getByText('API_KEY')).toBeVisible();
  await page.getByRole('button', { name: 'Access Center' }).click();
  await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
  await page.getByRole('button', { name: /Create user/ }).click();
  await page.getByLabel(/Username/).fill('e2e-user');
  await page.getByLabel(/Display name/).fill('E2E User');
  await page.getByRole('button', { name: /Continue to access/ }).click();
  await page.getByRole('checkbox', { name: /platform-team/i }).click();
  await expect(page.getByTestId('effective-level-applications:')).toContainText('View');
  await page.getByRole('button', { name: /Review & create/ }).click();
  await page.getByRole('button', { name: 'Create user' }).click();

  await expect(page.getByText('User created successfully')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('e2e-user', { exact: true })).toBeVisible();

  const account = await page.request.get('/v1/auth/userpass/users/e2e-user', {
    headers: { 'X-Vault-Token': vaultToken! },
  });
  expect(account.ok()).toBe(true);
});

test('guards unsaved access drafts and keeps Access Center navigation client-side', async ({ page }) => {
  await login(page);
  await page.getByRole('button', { name: 'Access Center' }).click();
  await page.evaluate(() => {
    document.body.dataset.e2eNavigationMarker = 'preserved';
  });
  await page.getByRole('button', { name: 'Roles', exact: true }).click();
  await page.getByRole('button', { name: 'Create role' }).click();
  await page.getByLabel('Role identifier').fill('discarded-browser-draft');

  await page.getByRole('button', { name: 'Groups', exact: true }).click();
  const prompt = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
  await prompt.getByRole('button', { name: 'Keep editing' }).click();
  await expect(page).toHaveURL(/\/access-control\/roles\/new$/);
  await expect(page.getByLabel('Role identifier')).toHaveValue('discarded-browser-draft');

  await page.getByRole('button', { name: 'Groups', exact: true }).click();
  await prompt.getByRole('button', { name: 'Discard changes' }).click();
  await expect(page).toHaveURL(/\/access-control\/groups$/);
  await expect(page.getByRole('heading', { name: 'Internal groups' })).toBeVisible();
  expect(await page.evaluate(() => document.body.dataset.e2eNavigationMarker))
    .toBe('preserved');
});


test('creates a role and group, then updates a managed user through real Vault', async ({ page }) => {
  test.setTimeout(90_000);
  await login(page);
  await page.getByRole('button', { name: 'Access Center' }).click();

  await page.getByRole('button', { name: 'Roles' }).click();
  await page.getByRole('button', { name: 'Create role' }).click();
  await page.getByLabel('Role identifier').fill('browser-lifecycle-reader');
  await page.getByLabel('Description').fill('Browser lifecycle read access');
  await page.getByRole('button', { name: /Continue/ }).click();
  await page.getByLabel('Logical path').fill('browser-lifecycle');
  await page.getByRole('button', { name: 'Add target' }).click();
  await page.getByRole('button', { name: /Continue/ }).click();
  await page.getByRole('button', { name: /Continue/ }).click();
  await page.getByRole('button', { name: 'Create role' }).click();

  await expect(page).toHaveURL(
    /\/access-control\/roles\/vc-role-browser-lifecycle-reader$/,
  );
  await expect(page.getByRole('heading', {
    name: 'Browser Lifecycle Reader',
  })).toBeFocused();
  const roleResponse = await page.request.get(
    '/v1/sys/policies/acl/vc-role-browser-lifecycle-reader',
    { headers: { 'X-Vault-Token': vaultToken! } },
  );
  expect(roleResponse.ok()).toBe(true);
  expect((await roleResponse.json()).data.policy)
    .toContain('"description":"Browser lifecycle read access"');

  await page.getByRole('button', { name: 'Groups' }).click();
  await page.getByRole('button', { name: 'Create group' }).click();
  await page.getByLabel('Group name').fill('Browser lifecycle team');
  await page.getByLabel('Description').fill('Managed through browser lifecycle E2E');
  await page.getByRole('button', { name: /Continue/ }).click();
  await page.getByRole('checkbox', { name: /E2E Lifecycle User/ }).check();
  await page.getByRole('button', { name: /Continue/ }).click();
  await page.getByRole('checkbox', { name: /Browser Lifecycle Reader/ }).check();
  await page.getByRole('button', { name: /Continue/ }).click();
  await page.getByRole('button', { name: 'Create group' }).click();

  await expect(page.getByRole('heading', {
    name: 'Browser lifecycle team',
  })).toBeFocused();
  const groupsResponse = await page.request.get('/v1/identity/group/id?list=true', {
    headers: { 'X-Vault-Token': vaultToken! },
  });
  expect(groupsResponse.ok()).toBe(true);
  const groupIds = (await groupsResponse.json()).data.keys as string[];
  let createdGroupId: string | undefined;
  for (const groupId of groupIds) {
    const response = await page.request.get(`/v1/identity/group/id/${groupId}`, {
      headers: { 'X-Vault-Token': vaultToken! },
    });
    if ((await response.json()).data.name === 'Browser lifecycle team') {
      createdGroupId = groupId;
      break;
    }
  }
  expect(createdGroupId).toBeTruthy();

  await page.getByRole('button', { name: 'Users' }).click();
  await page.getByRole('button', { name: 'Open user e2e-lifecycle' }).click();
  await page.getByRole('button', { name: 'Edit access' }).click();
  const displayName = page.getByLabel('Display name');
  await displayName.fill('E2E Lifecycle Operator');
  await page.getByRole('button', { name: /Continue/ }).click();
  const lifecycleGroup = page.getByRole('checkbox', {
    name: /Browser lifecycle team/,
  });
  await expect(lifecycleGroup).toBeChecked();
  await page.getByRole('button', { name: /Continue/ }).click();
  await page.getByRole('button', { name: /Continue/ }).click();
  await page.getByRole('button', { name: /Apply 1 change/ }).click();

  await expect(page.getByRole('heading', {
    name: 'E2E Lifecycle Operator',
  })).toBeFocused();
  const createdGroupResponse = await page.request.get(
    `/v1/identity/group/id/${createdGroupId}`,
    { headers: { 'X-Vault-Token': vaultToken! } },
  );
  expect(createdGroupResponse.ok()).toBe(true);
  const memberEntityIds = (await createdGroupResponse.json()).data.member_entity_ids as string[];
  expect(memberEntityIds).toHaveLength(1);
  const entityResponse = await page.request.get(
    `/v1/identity/entity/id/${memberEntityIds[0]}`,
    { headers: { 'X-Vault-Token': vaultToken! } },
  );
  expect(entityResponse.ok()).toBe(true);
  const entity = (await entityResponse.json()).data;
  expect(entity.name).toBe('E2E Lifecycle Operator');
  expect(entity.group_ids).toContain(createdGroupId);
});

test('explains effective KV access from real user, group, and policy sources', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);

  await expect(page.getByRole('button', { name: 'Access Center' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Access Center' }).click();
  await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
  await page.getByRole('button', { name: 'Open user e2e-access' }).click();

  await expect(page).toHaveURL(/\/access-control\/users\/e2e-access\?mount=userpass$/);
  await expect(page.getByRole('heading', { name: 'E2E Access Operator' })).toBeFocused();
  await expect(page.getByText('Partial visibility')).toBeVisible();

  const directRow = page.getByRole('button', {
    name: 'Explain access to applications/teams/direct/',
  });
  const groupRow = page.getByRole('button', {
    name: 'Explain access to applications/platform/',
  });
  const ownerRow = page.getByRole('button', {
    name: 'Explain access to applications/lifecycle',
  });
  await expect(directRow).toContainText('Edit');
  await expect(groupRow).toContainText('View');
  await expect(ownerRow).toContainText('Owner');

  await expect(page.getByText(
    'E2e Direct Editor → vc-role-e2e-direct-editor',
  )).toBeVisible();
  await expect(page.getByText(
    'e2e-access-team → E2e Group Readers → vc-role-e2e-group-readers',
  )).toBeVisible();
  await expect(page.getByText('User rule → vc-user-e2e-access')).toBeVisible();
  const externalSource = page.locator('li').filter({ hasText: 'e2e-external-audit' });
  await expect(externalSource).toContainText('External HCL');
  await externalSource.getByText('View raw HCL').click();
  await expect(externalSource).toContainText(
    'This policy is intentionally external to Vault Console',
  );

  await groupRow.click();
  const explanationHeading = page.getByRole('heading', {
    name: 'applications/platform/',
  });
  await expect(explanationHeading).toBeVisible();
  const explanation = explanationHeading.locator('xpath=ancestor::section[1]');
  await expect(explanation.getByLabel(
    'read from e2e-access-team → E2e Group Readers',
  ).first()).toBeVisible();
  const tableBox = await page.getByRole('table', {
    name: 'Effective KV access by logical path',
  }).boundingBox();
  const explanationBox = await explanation.boundingBox();
  expect(tableBox).not.toBeNull();
  expect(explanationBox).not.toBeNull();
  expect(explanationBox!.y).toBeGreaterThanOrEqual(tableBox!.y + tableBox!.height);

  const secretValueReads: string[] = [];
  const captureSecretReads = (request: import('@playwright/test').Request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/v1/applications/data/')) secretValueReads.push(path);
  };
  page.on('request', captureSecretReads);
  await page.getByRole('button', { name: 'All visible paths' }).click();
  await page.getByLabel('Mount to discover').selectOption('applications');
  await page.getByRole('button', { name: 'Discover visible paths' }).click();
  await expect(page.getByText(/Discovery complete · \d+ paths/)).toBeVisible();
  page.off('request', captureSecretReads);
  expect(secretValueReads).toEqual([]);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'E2E Access Operator' })).toBeVisible();
  await page.goto('/access-control/policies');
  await expect(page.getByRole('heading', { name: 'Policy explorer' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Policy explorer' })).toBeVisible();
  await page.getByRole('button', { name: 'Open applications mount' }).click();
  await expect(page.getByRole('heading', { name: 'Application secrets' })).toBeVisible();
});

test('keeps a useful partial access profile for a restricted operator', async ({ page }) => {
  test.skip(
    !restrictedAccessToken,
    'E2E_RESTRICTED_ACCESS_TOKEN is supplied by the disposable real-Vault harness.',
  );
  await login(page, restrictedAccessToken);

  await page.getByRole('button', { name: 'Access Center' }).click();
  await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
  await page.getByRole('button', { name: 'Open user e2e-access' }).click();

  await expect(page.getByRole('heading', { name: 'e2e-access' })).toBeVisible();
  await expect(page.getByText('Limited by policy')).toBeVisible();
  await expect(page.getByText(/current operator token blocks/i)).toBeVisible();
  await expect(page.getByRole('button', {
    name: 'Explain access to applications/teams/direct/',
  })).toContainText('Edit');
  await expect(
    page.locator('li').filter({ hasText: 'vc-role-e2e-direct-editor' }),
  ).toContainText('Resolved');
  await expect(
    page.locator('li').filter({ hasText: 'vc-user-e2e-access' }),
  ).toContainText('Denied');
  await expect(
    page.locator('li').filter({ hasText: 'e2e-external-audit' }),
  ).toContainText('Denied');
  await expect(page.getByText('This access-control resource could not be loaded')).toHaveCount(0);
});

test('reads and edits nested JSON without flattening it', async ({ page }) => {
  await login(page);

  await page.getByText('nested', { exact: true }).first().click();
  await expect(page.getByText('service', { exact: true })).toBeVisible();
  await expect(page.getByText('object', { exact: true })).toBeVisible();
  const inspector = page.getByRole('complementary', { name: 'Secret inspector' });
  await inspector.getByRole('button', { name: 'View secret full screen' }).click();

  const workspace = page.getByRole('dialog', { name: 'applications/nested' });
  await expect(workspace).toBeVisible();
  await expect(workspace.getByText('real-vault-nested-value', { exact: true })).toHaveCount(0);
  await workspace.getByRole('button', {
    name: 'Reveal service/credentials/access',
  }).click();
  await expect(workspace.getByText('real-vault-nested-value', { exact: true })).toBeVisible();
  await expect(workspace.getByRole('button', {
    name: 'Reveal service/ports/[0]',
  })).toHaveAttribute('aria-pressed', 'false');

  await workspace.getByRole('tab', { name: 'JSON' }).click();
  await expect(workspace.getByText(/"access": "••••••••"/)).toBeVisible();
  await workspace.getByRole('button', { name: 'Reveal values' }).click();
  await expect(workspace.getByText(/"access": "real-vault-nested-value"/)).toBeVisible();

  await workspace.getByRole('button', { name: 'Close secret workspace' }).click();
  await expect(workspace).toHaveCount(0);
  await inspector.getByRole('button', { name: 'View secret full screen' }).click();
  await expect(workspace).toBeVisible();
  await expect(workspace.getByText('real-vault-nested-value', { exact: true })).toHaveCount(0);
  await workspace.getByRole('button', { name: 'Edit secret' }).click();

  await workspace.getByLabel('Secret JSON editor').fill('{\n  "service":,\n}');
  await workspace.getByRole('button', { name: 'Save version 2' }).click();
  await expect(workspace.getByRole('alert')).toContainText(/JSON syntax error at line 2, column \d+:/);

  const nextData = {
    service: {
      credentials: { access: 'rotated-real-vault-value' },
      ports: [443, 9443],
      enabled: false,
    },
  };
  await workspace.getByLabel('Secret JSON editor').fill(JSON.stringify(nextData, null, 2));
  await workspace.getByRole('button', { name: 'Save version 2' }).click();
  await expect(workspace).toHaveCount(0);

  const response = await page.request.get('/v1/applications/data/nested', {
    headers: { 'X-Vault-Token': vaultToken! },
  });
  expect(response.ok()).toBe(true);
  const body = await response.json();
  expect(body.data.data).toEqual(nextData);
});

test('round-trips key metadata and KV v2 mount defaults through fresh editors', async ({ page }) => {
  await login(page);

  await page.getByRole('button', { name: 'Inspect secret metadata-roundtrip' }).click();
  const inspector = page.getByRole('complementary', { name: 'Secret inspector' });
  await inspector.getByRole('tab', { name: 'Metadata' }).click();
  await expect(inspector.getByText('Created', { exact: true })).toBeVisible();
  await expect(inspector.getByText('Updated', { exact: true })).toBeVisible();
  await inspector.getByRole('button', { name: 'Edit key metadata' }).click();

  const metadataDrawer = page.getByRole('dialog', { name: 'Edit key metadata' });
  await expect(metadataDrawer.getByText(/Loaded fresh from Vault/)).toBeVisible();
  for (const width of [430, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await metadataDrawer.evaluate((element) => {
      const row = element.querySelector<HTMLElement>('[data-testid="metadata-field-row"]');
      return {
        dialog: element.scrollWidth - element.clientWidth,
        row: row ? row.scrollWidth - row.clientWidth : Number.POSITIVE_INFINITY,
        document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    expect(overflow.dialog).toBeLessThanOrEqual(1);
    expect(overflow.row).toBeLessThanOrEqual(1);
    expect(overflow.document).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await metadataDrawer.getByLabel('Maximum versions').fill('6');
  await metadataDrawer.getByLabel('Delete version after').fill('1h');
  await metadataDrawer.getByLabel('Require check-and-set').check();
  await metadataDrawer.getByLabel('Custom metadata key').fill('owner');
  await metadataDrawer.getByLabel('Custom metadata value for owner').fill('security');

  const concurrentMetadata = await page.request.post(
    '/v1/applications/metadata/metadata-roundtrip',
    {
      headers: { 'X-Vault-Token': vaultToken! },
      data: {
        max_versions: 8,
        cas_required: false,
        delete_version_after: '30m',
        custom_metadata: { owner: 'concurrent-operator' },
      },
    },
  );
  expect(concurrentMetadata.ok()).toBe(true);
  await metadataDrawer.getByRole('button', { name: 'Save key metadata' }).click();
  await expect(metadataDrawer.getByText(
    /Key metadata changed in Vault after this editor was opened/i,
  )).toBeVisible();
  await expect(metadataDrawer.getByLabel('Maximum versions')).toHaveValue('6');
  await metadataDrawer.getByRole('button', { name: 'Load latest metadata' }).click();
  await expect(metadataDrawer.getByLabel('Maximum versions')).toHaveValue('8');
  await expect(metadataDrawer.getByLabel('Custom metadata value for owner'))
    .toHaveValue('concurrent-operator');
  await metadataDrawer.getByLabel('Maximum versions').fill('6');
  await metadataDrawer.getByLabel('Delete version after').fill('1h');
  await metadataDrawer.getByLabel('Require check-and-set').check();
  await metadataDrawer.getByLabel('Custom metadata value for owner').fill('security');
  await metadataDrawer.getByRole('button', { name: 'Save key metadata' }).click();
  await expect(page.getByText(
    'Updated key metadata for applications/metadata-roundtrip.',
  )).toBeVisible();

  const metadata = await page.request.get('/v1/applications/metadata/metadata-roundtrip', {
    headers: { 'X-Vault-Token': vaultToken! },
  });
  expect(metadata.ok()).toBe(true);
  expect((await metadata.json()).data).toMatchObject({
    max_versions: 6,
    cas_required: true,
    delete_version_after: '1h0m0s',
    custom_metadata: { owner: 'security' },
  });

  const baselineResponse = await page.request.get('/v1/applications/config', {
    headers: { 'X-Vault-Token': vaultToken! },
  });
  expect(baselineResponse.ok()).toBe(true);
  const baseline = (await baselineResponse.json()).data;
  try {
    await page.getByRole('button', { name: 'Configure mount' }).click();
    const mountDrawer = page.getByRole('dialog', { name: 'Configure KV v2 mount' });
    await expect(mountDrawer.getByText(/Loaded fresh from Vault/)).toBeVisible();
    await mountDrawer.getByLabel('Default maximum versions').fill('12');
    await mountDrawer.getByLabel('Default delete delay').fill('90m');

    const concurrentConfig = await page.request.post('/v1/applications/config', {
      headers: { 'X-Vault-Token': vaultToken! },
      data: {
        max_versions: 9,
        cas_required: baseline.cas_required,
        delete_version_after: baseline.delete_version_after,
      },
    });
    expect(concurrentConfig.ok()).toBe(true);
    await mountDrawer.getByRole('button', { name: 'Save mount configuration' }).click();
    await expect(mountDrawer.getByText(
      /Mount configuration changed in Vault after this editor was opened/i,
    )).toBeVisible();
    await expect(mountDrawer.getByLabel('Default maximum versions')).toHaveValue('12');
    await mountDrawer.getByRole('button', { name: 'Load latest configuration' }).click();
    await expect(mountDrawer.getByLabel('Default maximum versions')).toHaveValue('9');
    await mountDrawer.getByLabel('Default maximum versions').fill('12');
    await mountDrawer.getByLabel('Default delete delay').fill('90m');
    await mountDrawer.getByRole('button', { name: 'Save mount configuration' }).click();
    await expect(page.getByText(
      'Updated KV v2 mount configuration for applications.',
    )).toBeVisible();

    const config = await page.request.get('/v1/applications/config', {
      headers: { 'X-Vault-Token': vaultToken! },
    });
    expect(config.ok()).toBe(true);
    expect((await config.json()).data).toMatchObject({
      max_versions: 12,
      cas_required: false,
      delete_version_after: '1h30m0s',
    });
  } finally {
    const restore = await page.request.post('/v1/applications/config', {
      headers: { 'X-Vault-Token': vaultToken! },
      data: {
        max_versions: baseline.max_versions,
        cas_required: baseline.cas_required,
        delete_version_after: baseline.delete_version_after,
      },
    });
    expect(restore.ok()).toBe(true);
  }
});

test('compares, deletes, undeletes, and permanently destroys real KV versions', async ({ page }) => {
  await login(page);

  await page.getByRole('button', { name: 'Inspect secret lifecycle' }).click();
  const inspector = page.getByRole('complementary', { name: 'Secret inspector' });
  await inspector.getByRole('tab', { name: 'Versions' }).click();
  await expect(inspector.getByText('v3', { exact: true })).toBeVisible();
  await expect(inspector.getByText('v1', { exact: true })).toBeVisible();

  await inspector.getByRole('button', { name: 'Compare version 3' }).click();
  const comparison = page.getByRole('dialog', { name: 'Compare and restore versions' });
  await expect(comparison).toBeVisible();
  await expect(comparison.getByLabel('Version A')).toHaveValue('2');
  await expect(comparison.getByLabel('Version B')).toHaveValue('3');
  await comparison.getByRole('button', { name: 'Close', exact: true }).click();

  const concurrentWrite = await page.request.post('/v1/applications/data/lifecycle', {
    headers: { 'X-Vault-Token': vaultToken! },
    data: {
      data: { STATE: 'concurrent-fourth' },
      options: { cas: 3 },
    },
  });
  expect(concurrentWrite.ok()).toBe(true);

  await inspector.getByRole('button', { name: 'Version actions for version 3' }).click();
  await inspector.getByRole('menuitem', { name: 'Delete current version 3' }).click();
  const softDelete = page.getByRole('dialog', { name: 'Soft-delete current version' });
  await expect(softDelete.getByLabel('Type applications/lifecycle to confirm')).toHaveCount(0);
  await softDelete.getByRole('button', { name: 'Delete current version' }).click();
  await expect(page.getByText(
    'Version 4 of applications/lifecycle was soft-deleted.',
  )).toBeVisible();
  await expect(inspector.getByText('Deleted', { exact: true })).toBeVisible();

  const metadataAfterDelete = await page.request.get('/v1/applications/metadata/lifecycle', {
    headers: { 'X-Vault-Token': vaultToken! },
  });
  expect(metadataAfterDelete.ok()).toBe(true);
  const metadataAfterDeleteBody = await metadataAfterDelete.json();
  expect(metadataAfterDeleteBody.data.versions['3'].deletion_time).toBe('');
  expect(metadataAfterDeleteBody.data.versions['4'].deletion_time).not.toBe('');

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText(
    'Restored version 4 of applications/lifecycle.',
  )).toBeVisible();
  await expect(inspector.getByText('Current', { exact: true })).toBeVisible();
  await page.getByRole('button', {
    name: 'Dismiss Restored version 4 of applications/lifecycle. notification',
  }).click();

  await inspector.getByRole('button', { name: 'Version actions for version 1' }).click();
  await inspector.getByRole('menuitem', { name: 'Destroy version 1' }).click();
  const destroy = page.getByRole('dialog', { name: 'Permanently destroy version' });
  await destroy.getByLabel('Type applications/lifecycle to confirm').fill('applications/lifecycle');
  await destroy.getByRole('button', { name: 'Destroy version permanently' }).click();
  await expect(page.getByText(
    'Permanently destroyed version 1 of applications/lifecycle.',
  )).toBeVisible();
  await expect(inspector.getByText('Destroyed', { exact: true })).toBeVisible();

  const metadata = await page.request.get('/v1/applications/metadata/lifecycle', {
    headers: { 'X-Vault-Token': vaultToken! },
  });
  expect(metadata.ok()).toBe(true);
  const body = await metadata.json();
  expect(body.data.versions['3'].deletion_time).toBe('');
  expect(body.data.versions['4'].deletion_time).toBe('');
  expect(body.data.versions['1'].destroyed).toBe(true);
});

test('soft-deletes, undoes, and explicitly destroys selected real Vault versions', async ({ page }) => {
  await login(page);

  await page.getByRole('checkbox', { name: 'Select secret bulk-one' }).click();
  await page.getByRole('checkbox', { name: 'Select secret bulk-two' }).click();
  await page.getByRole('button', { name: 'Soft-delete latest' }).click();
  await page.getByRole('button', {
    name: 'Soft-delete 2 current versions',
  }).click();
  await expect(page.getByText('2 current versions were soft-deleted.')).toBeVisible();
  const undeleteResponse = page.waitForResponse((response) => (
    response.url().includes('/v1/applications/undelete/')
    && response.request().method() === 'POST'
  ));
  await page.getByRole('button', { name: 'Undo 2' }).click();
  await expect((await undeleteResponse).ok()).toBe(true);
  await expect.poll(async () => {
    const deletionTimes = await Promise.all(
      ['bulk-one', 'bulk-two'].map(async (path) => {
        const metadata = await page.request.get(`/v1/applications/metadata/${path}`, {
          headers: { 'X-Vault-Token': vaultToken! },
        });
        return (await metadata.json()).data.versions['2'].deletion_time;
      }),
    );
    return deletionTimes;
  }).toEqual(['', '']);
  await expect(page.getByText(
    'Restored 2 soft-deleted current versions.',
  )).toBeVisible();

  await page.getByRole('checkbox', { name: 'Select secret bulk-one' }).click();
  await page.getByRole('checkbox', { name: 'Select secret bulk-two' }).click();
  await page.getByRole('button', { name: 'Destroy versions…' }).click();
  const destroy = page.getByRole('dialog', {
    name: 'Permanently destroy versions',
  });
  await destroy.getByRole('checkbox', {
    name: 'Destroy bulk-one version 1',
  }).click();
  await destroy.getByRole('checkbox', {
    name: 'Destroy bulk-two version 1',
  }).click();
  await destroy.getByLabel('Type applications to confirm').fill('applications');
  await destroy.getByRole('button', {
    name: 'Destroy 2 versions permanently',
  }).click();
  await expect(page.getByText(
    'Permanently destroyed 2 versions across 2 secrets.',
  )).toBeVisible();
  await expect(page.getByRole('button', { name: /^Undo/ })).toHaveCount(0);

  for (const path of ['bulk-one', 'bulk-two']) {
    const metadata = await page.request.get(`/v1/applications/metadata/${path}`, {
      headers: { 'X-Vault-Token': vaultToken! },
    });
    expect(metadata.ok()).toBe(true);
    const body = await metadata.json();
    expect(body.data.versions['1'].destroyed).toBe(true);
    expect(body.data.versions['2'].deletion_time).toBe('');
  }
});

test('permanently deletes one key and a confirmed selection from real Vault', async ({ page }) => {
  await login(page);

  await page.getByRole('button', {
    name: 'Delete key permanently permanent-single',
  }).click();
  const single = page.getByRole('dialog', { name: 'Delete key permanently' });
  await single.getByLabel('Type applications/permanent-single to confirm')
    .fill('applications/permanent-single');
  await single.getByRole('button', { name: 'Delete key permanently' }).click();
  await expect(page.getByText(
    'Permanently deleted applications/permanent-single.',
  )).toBeVisible();
  const deletedSingle = await page.request.get('/v1/applications/metadata/permanent-single', {
    headers: { 'X-Vault-Token': vaultToken! },
  });
  expect(deletedSingle.status()).toBe(404);

  await page.getByRole('checkbox', { name: 'Select secret permanent-bulk-one' }).click();
  await page.getByRole('checkbox', { name: 'Select secret permanent-bulk-two' }).click();
  await page.getByRole('button', { name: 'Delete keys permanently…' }).click();
  const bulk = page.getByRole('dialog', { name: 'Delete selected keys permanently' });
  await bulk.getByLabel('Type DELETE 2 KEYS to confirm').fill('DELETE 2 KEYS');
  await bulk.getByRole('button', { name: 'Delete 2 keys permanently' }).click();
  await expect(page.getByText('Permanently deleted 2 keys.')).toBeVisible();

  for (const path of ['permanent-bulk-one', 'permanent-bulk-two']) {
    const deleted = await page.request.get(`/v1/applications/metadata/${path}`, {
      headers: { 'X-Vault-Token': vaultToken! },
    });
    expect(deleted.status()).toBe(404);
  }
});

test('keeps navigation and the secret inspector usable across the responsive matrix', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 600, height: 800 });
  await login(page);

  await expect(page.getByRole('complementary', { name: 'Vault navigation' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open navigation' }).click();
  const mobileNavigation = page.getByRole('dialog', { name: 'Vault navigation' });
  await expect(mobileNavigation).toBeVisible();
  await expect(mobileNavigation.getByText('applications/')).toBeVisible();
  await mobileNavigation.getByRole('button', { name: 'Close drawer' }).click();
  await page.getByText('nested', { exact: true }).first().click();
  const inspector = page.getByRole('dialog', { name: 'applications/nested' });
  await expect(inspector).toBeVisible();
  await expect(inspector.getByText('service', { exact: true })).toBeVisible();
  await inspector.getByRole('tab', { name: 'Versions' }).click();
  await expect(inspector.getByText('v1', { exact: true })).toBeVisible();
  await inspector.getByRole('tab', { name: 'Metadata' }).click();
  await expect(inspector.getByText('Logical path')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await inspector.getByRole('button', { name: 'Close inspector' }).click();
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('dialog', { name: 'Vault navigation' })
    .getByRole('button', { name: 'Access Center' }).click();
  await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 900 });
  const createUser = page.getByRole('button', { name: 'Create user' });
  await expect(createUser).toBeVisible();
  const createUserBounds = await createUser.boundingBox();
  expect(createUserBounds).not.toBeNull();
  expect(createUserBounds!.x + createUserBounds!.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.getByLabel('Search users').fill('e2e');
  await page.getByRole('button', { name: 'Open user e2e-access' }).click();
  await expect(page.getByRole('heading', { name: 'E2E Access Operator' })).toBeVisible();
  await page.getByRole('button', {
    name: 'Explain access to applications/platform/',
  }).click();
  await expect(page.getByRole('heading', {
    name: 'applications/platform/',
  })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'Back to users' }).click();
  await expect(page.getByLabel('Search users')).toHaveValue('e2e');
  await expect(page.getByRole('button', { name: 'Open user e2e-access' })).toBeFocused();
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('dialog', { name: 'Vault navigation' })
    .getByRole('button', { name: 'Open applications mount' }).click();
  await expect(page.getByRole('heading', { name: 'Application secrets' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  await page.setViewportSize({ width: 1024, height: 900 });
  await page.getByRole('button', { name: 'Inspect secret nested' }).click();
  const dockedInspector = page.getByRole('complementary', { name: 'Secret inspector' });
  await dockedInspector.getByRole('button', { name: 'Dock inspector at right' }).click();
  await expect(page.getByRole('separator', { name: 'Resize right inspector' })).toBeVisible();
  await dockedInspector.getByRole('button', { name: 'Open inspector full screen' }).click();
  const fullScreenInspector = page.getByRole('dialog', { name: 'applications/nested' });
  await expect(fullScreenInspector).toBeVisible();
  await fullScreenInspector.getByRole('button', { name: 'Exit inspector full screen' }).click();
  await expect(page.getByRole('separator', { name: 'Resize right inspector' })).toBeVisible();
  await dockedInspector.getByRole('button', { name: 'Dock inspector at bottom' }).click();
  await expect(page.getByRole('separator', { name: 'Resize bottom inspector' })).toBeVisible();
  await dockedInspector.getByRole('button', { name: 'Close inspector' }).click();

  for (const [index, width] of [320, 360, 393, 430, 768, 1024, 1280, 1440].entries()) {
    const secretName = index % 2 === 0 ? 'shared' : 'nested';
    const visibleKey = secretName === 'shared' ? 'API_KEY' : 'service';
    await page.setViewportSize({ width, height: 900 });
    await page.getByRole('button', { name: `Inspect secret ${secretName}` }).click();

    const responsiveInspector = width < 768
      ? page.getByRole('dialog', { name: `applications/${secretName}` })
      : page.getByRole('complementary', { name: 'Secret inspector' });
    await expect(responsiveInspector).toBeVisible();
    await expect(responsiveInspector.getByText(visibleKey, { exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    ).toBe(true);

    await responsiveInspector.getByRole('button', { name: 'Close inspector' }).click();
  }
});

test('refuses to delete a KV storage replaced while confirmation was open', async ({ page }) => {
  const headers = { 'X-Vault-Token': vaultToken! };
  const path = '/v1/sys/mounts/team/replace';
  const enable = async () => {
    expect((await page.request.post(path, { headers, data: { type: 'kv', options: { version: '2' } } })).ok()).toBe(true);
  };
  await enable();
  await login(page);
  await page.goto('/home');
  await page.getByRole('region', { name: 'KV mounts' }).getByRole('button', { name: 'Manage storage team/replace' }).click();
  const dialog = page.getByRole('dialog', { name: 'Manage KV storage' });
  await dialog.getByLabel('Type DELETE team/replace/ to confirm').fill('DELETE team/replace/');
  expect((await page.request.delete(path, { headers })).ok()).toBe(true);
  await enable();
  const deletes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'DELETE') deletes.push(request.url());
  });
  await dialog.getByRole('button', { name: 'Delete entire KV storage' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Vault changed');
  expect(deletes).toEqual([]);
  await expect(dialog.getByRole('button', { name: 'Delete entire KV storage' })).toBeDisabled();
  expect((await page.request.get(path, { headers })).ok()).toBe(true);
});

test('keeps service account review, deletion and recreation scoped to current settings', async ({ page }) => {
  const headers = { 'X-Vault-Token': vaultToken! };
  const mount = 'team/automation';
  const name = 'build-job';
  const path = '/v1/auth/' + mount + '/role/' + name;
  expect((await page.request.post('/v1/sys/auth/' + mount, { headers, data: { type: 'approle' } })).ok()).toBe(true);
  const writeRole = async (ttl: number) => {
    expect((await page.request.post(path, { headers, data: { secret_id_ttl: ttl } })).ok()).toBe(true);
  };
  await writeRole(90);
  await login(page);
  await page.setViewportSize({ width: 320, height: 690 });
  const url = '/access-control/service-accounts?mount=' + mount + '&role=' + name;
  await page.goto(url);
  const ttl = page.getByLabel('Secret ID lifetime (seconds)', { exact: true });
  await expect(ttl).toHaveValue('90');
  const checkWidth = async () => {
    expect(await page.getByRole('main').evaluate((main) => main.scrollWidth - main.clientWidth)).toBeLessThanOrEqual(1);
  };
  await checkWidth();
  await page.getByRole('button', { name: 'Edit service account' }).click();
  await page.getByText('Add direct KV access', { exact: true }).click();
  await checkWidth();
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await writeRole(120);
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Vault changed');
  await page.reload();
  await expect(ttl).toHaveValue('120');
  const remove = async () => {
    await page.getByRole('button', { name: 'Delete service account' }).click();
    await page.getByLabel('Type build-job to confirm').fill(name);
    await page.getByRole('button', { name: 'Delete AppRole' }).click();
  };
  await writeRole(150);
  await remove();
  await expect(page.getByRole('alert')).toContainText('Vault changed');
  await page.reload();
  await expect(ttl).toHaveValue('150');
  await remove();
  await page.getByRole('button', { name: 'Create service account' }).click();
  await page.getByLabel('Role name', { exact: true }).fill(name);
  await ttl.fill('30');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByLabel('Recipient label')).toBeVisible();
  await expect(ttl).toHaveValue('30');
  await page.goto('/access-control/service-accounts?mount=userpass&role=' + name);
  await expect(page.getByText(/Choose an enabled AppRole mount/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Issue wrapped Secret ID' })).toHaveCount(0);
});

test('issues a wrapped Secret ID with delegated rights without reading role settings or listing IDs', async ({ page }) => {
  const headers = { 'X-Vault-Token': vaultToken! };
  const mount = 'ops/delegated';
  const name = 'deployment';
  const role = 'auth/' + mount + '/role/' + name;
  const setup = async (path: string, data: object) => {
    const response = await page.request.post('/v1/' + path, { headers, data });
    expect(response.ok()).toBe(true);
    return response;
  };
  await setup('sys/auth/' + mount, { type: 'approle' });
  await setup(role, { secret_id_ttl: 3600 });
  await setup('sys/policies/acl/issue-only', {
    policy: 'path "' + role + '/secret-id" { capabilities = ["update"] }',
  });
  const token = (await (await setup('auth/token/create', { policies: ['issue-only'], ttl: '5m' })).json()).auth.client_token;
  await page.goto('/login');
  await page.getByRole('tab', { name: 'Token' }).click();
  await page.getByLabel('Vault token').fill(token);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'Service accounts' }).click();
  await page.getByLabel('Open by role name').fill(name);
  await page.getByRole('button', { name: 'Open role' }).click();
  await page.getByLabel('Recipient label').fill('runner-1');
  await expect(page.getByRole('button', { name: /Get Role ID|Edit service account|Delete service account/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Issue wrapped Secret ID' }).click();
  await expect(page.getByLabel('Wrapping token', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('Your token cannot list issued Secret IDs.')).toBeVisible();
});
