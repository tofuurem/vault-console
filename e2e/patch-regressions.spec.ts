import { test, expect, type Page } from '@playwright/test';

const token = process.env.E2E_VAULT_TOKEN ?? '';
if (
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.PLAYWRIGHT_BASE_URL ?? '') ||
  !token.startsWith('vault-console-e2e-')
) {
  test.skip(true, 'Requires the disposable Compose harness.');
}
const headers = { 'X-Vault-Token': token };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function post(page: Page, path: string, data: object) {
  const response = await page.request.post('/v1/' + path, { headers, data });
  expect(response.status()).toBeGreaterThanOrEqual(200);
  expect(response.status()).toBeLessThan(300);
}
const get = (page: Page, path: string) => page.request.get('/v1/' + path, { headers });
async function edit(page: Page, name: string, data: object) {
  await post(page, 'qa-console/data/' + name, { data });
  await page.goto('/explorer/qa-console?secret=' + name);
  await button(page, 'Edit secret').click();
  return page.getByRole('dialog', { name: 'qa-console/' + name });
}

test.describe('Authenticated console', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByText('Vault is ready')).toBeVisible();
    await page.getByRole('tab', { name: 'Token' }).click();
    await page.getByLabel('Vault token').fill(token);
    await button(page, 'Sign in').click();
    await expect(page).toHaveURL(/\/home$/);
  });

  test('Reopen the same secret from its row and from the collapsed inspector', async ({ page }) => {
    await page.goto('/explorer/applications/platform/');
    const row = button(page, 'Inspect secret platform/api');
    const close = button(page, 'Close inspector');
    const reopen = button(page, 'Open inspector');
    for (const width of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 700 });
      await row.click();
      await expect(close).toBeVisible();
      if (width < 768) {
        const inspector = page.getByRole('dialog', { name: 'applications/platform/api' });
        await expect(inspector.locator(':focus')).toHaveCount(1);
        await page.keyboard.press('Shift+Tab');
        await expect(inspector.locator(':focus')).toHaveCount(1);
      }
      await button(page, 'Edit secret').click();
      await button(page, 'Close secret workspace').click();
      await close.click();
      await expect(reopen).toBeInViewport({ ratio: 1 });
      const historySize = await page.evaluate(() => window.history.length);
      await row.press('Enter');
      await expect(close).toBeVisible();
      expect(await page.evaluate(() => window.history.length)).toBe(historySize);
      await close.click();
      await reopen.click();
      await expect(button(page, 'Edit secret')).toBeVisible();
      await close.click();
    }
  });

  test('Inspector fits a resized workspace and keeps the last tab reachable', async ({ page }) => {
    await page.goto('/explorer/applications?secret=shared');
    await button(page, 'Dock inspector at right').click();
    const separator = page.getByRole('separator', { name: 'Resize right inspector' });
    await separator.focus();
    for (let i = 0; i < 16; i++) await page.keyboard.press('ArrowLeft');
    await page.setViewportSize({ width: 768, height: 720 });
    await expect(page.getByRole('separator', { name: 'Resize bottom inspector' })).toBeVisible();
    const row = button(page, 'Inspect secret shared');
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 1440, height: 800 });
    await expect(separator).toBeVisible();
    await page.setViewportSize({ width: 320, height: 600 });
    const tabs = page.getByRole('dialog').getByRole('tablist');
    await expect(tabs).toHaveCSS('overflow-x', 'auto');
    const access = tabs.getByRole('tab', { name: 'Access' });
    await access.click();
    await expect(access).toHaveAttribute('aria-selected', 'true');
  });

  test('Policy read errors on a phone keep a way back to the list', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.route('**/v1/sys/policies/acl/default', (route) => route.fulfill({
      status: 403,
      json: { errors: ['permission denied'] },
    }));
    await page.goto('/access-control/policies');
    const policy = page.getByRole('button', { name: /^default\s/ });
    await policy.click();
    await expect(page.getByText(/This policy could not be loaded/)).toBeVisible();
    await expect(page.getByText(/Use the raw HCL view/)).toHaveCount(0);
    await button(page, 'All policies').click();
    await expect(policy).toBeInViewport();
  });

  test('01 Mount replacement invalidates previously read data', async ({ page }) => {
    const path = 'sys/mounts/review-replace';
    const put = async (n: number) => {
      await post(page, path, { type: 'kv', description: 'Mount ' + n, options: { version: '2' } });
      await post(page, 'review-replace/data/check', { data: { ['SOURCE_' + n]: 'sample' } });
    };
    await put(1);
    await page.goto('/explorer/review-replace?secret=check');
    await expect(page.getByText('SOURCE_1')).toBeVisible();
    expect((await page.request.delete('/v1/' + path, { headers })).ok()).toBe(true);
    await put(2);
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Search commands' }).fill('Refresh KV mounts');
    await page.getByRole('option', { name: /Refresh KV mounts/ }).click();
    await expect(page.getByRole('heading', { name: 'Mount 2' })).toBeVisible();
    await expect(page.getByText('SOURCE_1')).toBeHidden();
  });

  test('02 A reviewed create must not silently move to a different folder', async ({ page }) => {
    await page.goto('/explorer/applications');
    await button(page, 'Open folder platform/').click();
    await expect(button(page, 'Inspect secret platform/api')).toBeVisible();
    await button(page, 'Create secret').click();
    await page.getByLabel('Secret name', { exact: true }).fill('target');
    await page.getByLabel('Secret key', { exact: true }).first().fill('ONE');
    await page.getByLabel('Value for ONE', { exact: true }).fill('example');
    await button(page, 'Review & create').click();
    await expect(page.getByText('applications/platform/target', { exact: true })).toBeVisible();
    await page.goBack();
    await button(page, 'Keep editing').click();
    await expect(page.getByText('applications/platform/target', { exact: true })).toBeVisible();
    await expect(page.getByText('applications/target', { exact: true })).toBeHidden();
  });

  test('03 A replacement AppRole must survive a stale confirmation', async ({ page }) => {
    await post(page, 'sys/auth/review-apps', { type: 'approle' });
    const path = 'auth/review-apps/role/qa';
    await post(page, path, { token_ttl: 300 });
    await page.goto('/access-control/service-accounts?mount=review-apps&role=qa');
    await button(page, 'Get Role ID').click();
    await expect(page.getByLabel('Role ID', { exact: true })).toBeVisible();
    await button(page, 'Delete service account').click();
    await page.getByLabel('Type qa to confirm').fill('qa');
    expect((await page.request.delete('/v1/' + path, { headers })).ok()).toBe(true);
    await post(page, path, { token_ttl: 300 });
    await button(page, 'Delete AppRole').click();
    await expect(page.getByRole('alert').or(button(page, 'Create service account')).first()).toBeVisible();
    expect((await get(page, path)).status()).toBe(200);
  });

  test('04 Stale Role ID blocks issuance after a replacement', async ({ page }) => {
    await post(page, 'sys/auth/review-issue', { type: 'approle' });
    const path = 'auth/review-issue/role/qa';
    await post(page, path, { token_ttl: 300 });
    await page.goto('/access-control/service-accounts?mount=review-issue&role=qa');
    await button(page, 'Get Role ID').click();
    await expect(page.getByLabel('Role ID', { exact: true })).toBeVisible();
    expect((await page.request.delete('/v1/' + path, { headers })).ok()).toBe(true);
    await post(page, path, { token_ttl: 300 });
    await page.getByLabel('Recipient label').fill('runner');
    await button(page, 'Issue wrapped Secret ID').click();
    await expect(page.getByRole('alert')).toContainText('Vault changed');
    await expect(page.getByLabel('Role ID', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Wrapping token', { exact: true })).toHaveCount(0);
  });

  test('05 Offline delete must not run when another screen reconnects', async ({ page, context }) => {
    await post(page, 'sys/mounts/review-ssh', { type: 'ssh' });
    const path = 'review-ssh/roles/demo';
    await post(page, path, { key_type: 'otp', default_user: 'qa', cidr_list: '127.0.0.1/32' });
    await page.goto('/engines/' + path);
    await button(page, 'Delete role').click();
    await context.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.getByRole('dialog').getByRole('button', { name: 'Delete role' }).click();
    await button(page, 'Signing CA').click();
    await expect(page).toHaveURL(/\/review-ssh\/ca$/);
    const late = page
      .waitForRequest((r) => r.method() === 'DELETE' && r.url().endsWith(path), { timeout: 1800 })
      .catch(() => null);
    await context.setOffline(false);
    expect(Boolean(await late)).toBe(false);
    expect((await get(page, path)).status()).toBe(200);
  });

  test('06 A future deletion time must leave the current version readable', async ({ page }) => {
    await post(page, 'qa-console/metadata/qa-scheduled', { delete_version_after: '1h' });
    await post(page, 'qa-console/data/qa-scheduled', { data: { EXAMPLE: 'sample' } });
    expect((await get(page, 'qa-console/data/qa-scheduled')).ok()).toBe(true);
    await page.goto('/explorer/qa-console?secret=qa-scheduled');
    await expect(page.getByText('EXAMPLE', { exact: true })).toBeVisible();
  });

  test('07 Multiline field content survives a round trip', async ({ page, browserName }) => {
    const dialog = await edit(page, 'qa-lines', { LINES: 'single' });
    const value = 'first\nsecond\nthird';
    const field = dialog.getByLabel('Value for LINES', { exact: true });
    if (browserName === 'webkit') {
      // WebKit normalizes insertText on password controls before beforeinput.
      // Exercise the clipboard event instead of simulating a single-line fill.
      await field.evaluate((input: HTMLInputElement, text: string) => {
        input.select();
        const clipboard = new DataTransfer();
        clipboard.setData('text/plain', text);
        const event = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'clipboardData', { value: clipboard });
        input.dispatchEvent(event);
      }, value);
    } else {
      await field.fill(value);
    }
    await expect(field).toHaveValue('••••••••');
    await dialog.getByRole('button', { name: 'Show value for LINES' }).click();
    await expect(field).toHaveValue(value);
    await field.fill('single');
    await field.fill(value);
    await dialog.getByRole('button', { name: 'Save version 2' }).click();
    await expect(dialog).toBeHidden();
    expect((await (await get(page, 'qa-console/data/qa-lines')).json()).data.data.LINES).toBe(value);
  });

  test('08 Existing key names are not trimmed when editing a different field', async ({ page }) => {
    const dialog = await edit(page, 'qa-fields', { ' KEEP ': 'sample', OTHER: 'old' });
    await dialog.getByLabel('Value for OTHER', { exact: true }).fill('new');
    await dialog.getByRole('button', { name: 'Save version 2' }).click();
    await expect(dialog).toBeHidden();
    expect(Object.keys((await (await get(page, 'qa-console/data/qa-fields')).json()).data.data)).toContain(
      ' KEEP ',
    );
  });

  test('09 Creating a secret preserves entered fields when opening JSON', async ({ page }) => {
    await page.goto('/explorer/qa-console');
    await button(page, 'Create secret').click();
    await page.getByLabel('Secret key', { exact: true }).first().fill('ONE');
    await page.getByLabel('Value for ONE', { exact: true }).fill('example');
    await button(page, 'Raw JSON').click();
    const editor = page.getByLabel('Secret JSON editor');
    await expect(editor).toBeVisible();
    await expect
      .poll(() => editor.evaluate((e) => (e instanceof HTMLTextAreaElement ? e.value : e.textContent)))
      .toContain('ONE');
  });

  test('10 Raw JSON refuses unsafe numbers and duplicate properties', async ({ page }) => {
    const dialog = await edit(page, 'qa-invalid-json', { child: { mode: 'original' } });
    for (const [input, warning] of [
      ['{"id":9007199254740993}', 'number cannot be saved safely'],
      ['{"count":1e400}', 'number cannot be saved safely'],
      ['{"child":{"mode":"first","mode":"second"}}', 'Duplicate property name'],
    ]) {
      await dialog.getByLabel('Secret JSON editor').fill(input);
      await dialog.getByRole('button', { name: 'Save version 2' }).click();
      await expect(dialog.getByRole('alert')).toContainText(warning);
    }
    const response = await get(page, 'qa-console/metadata/qa-invalid-json');
    expect((await response.json()).data.current_version).toBe(1);
  });

  test('11 Undo targets the deleted version when a writer advances latest after DELETE', async ({ page }) => {
    const path = 'qa-console/data/qa-undo';
    await post(page, path, { data: { STATE: 'first' } });
    await page.goto('/explorer/qa-console?secret=qa-undo');
    await page.getByRole('tab', { name: /^Versions/ }).click();
    await button(page, 'Version actions for version 1').click();
    await page.getByRole('menuitem', { name: 'Delete current version 1' }).click();
    await page.route('**/v1/' + path, async (route) => {
      if (route.request().method() !== 'DELETE') return route.continue();
      const response = await route.fetch();
      await post(page, path, { data: { STATE: 'second' }, options: { cas: 1 } });
      await route.fulfill({ response });
    });
    await button(page, 'Delete current version').click();
    await expect(page.getByText('Version 1 of qa-console/qa-undo was soft-deleted.')).toBeVisible();
    await button(page, 'Undo').click();
    await expect(page.getByText('Restored version 1 of qa-console/qa-undo.')).toBeVisible();
    const history = (await (await get(page, 'qa-console/metadata/qa-undo')).json()).data;
    expect(history.current_version).toBe(2);
    expect(history.versions['1'].deletion_time).toBe('');
    expect(history.versions['2'].deletion_time).toBe('');
  });

  test('12 Back and section changes respect KV and AppRole drafts', async ({ page }) => {
    await page.goto('/explorer/applications');
    await button(page, 'Open folder platform/').click();
    await button(page, 'Inspect secret platform/api').click();
    await button(page, 'Edit secret').click();
    const field = page.getByLabel('Value for URL', { exact: true });
    await field.fill('draft');
    await page.goBack();
    await button(page, 'Keep editing').click();
    await expect(field).toHaveValue('draft');
    await page.goBack();
    await button(page, 'Discard changes').click();
    await expect(field).toBeHidden();

    await post(page, 'sys/auth/qa-draft', { type: 'approle' });
    await page.goto('/access-control/service-accounts?mount=qa-draft');
    await button(page, 'Create service account').click();
    await page.getByLabel('Role name', { exact: true }).fill('qa-draft-role');
    await button(page, 'Review').click();
    await expect(button(page, 'Apply')).toBeVisible();
    await button(page, 'Groups').click();
    await button(page, 'Keep editing').click();
    await button(page, 'Back').click();
    await expect(page.getByLabel('Role name', { exact: true })).toHaveValue('qa-draft-role');
    await button(page, 'Groups').click();
    await button(page, 'Discard changes').click();
    await expect(page).toHaveURL(/access-control\/groups/);
  });

  test('13 Directory and inspector reflect local saves and manual refresh', async ({ page }) => {
    await post(page, 'qa-console/data/qa-row-version', { data: { KEY: 'first' } });
    await page.goto('/explorer/qa-console');
    const row = page.getByRole('row').filter({ has: button(page, 'Inspect secret qa-row-version') });
    await row.scrollIntoViewIfNeeded();
    await expect(row.getByText('1', { exact: true })).toBeVisible();
    await button(page, 'Inspect secret qa-row-version').click();
    await button(page, 'Edit secret').click();
    const dialog = page.getByRole('dialog', { name: 'qa-console/qa-row-version' });
    await dialog.getByLabel('Value for KEY', { exact: true }).fill('second');
    await dialog.getByRole('button', { name: 'Save version 2' }).click();
    await expect(dialog).toBeHidden();
    await expect(row.getByText('2', { exact: true })).toBeVisible();
    await post(page, 'qa-console/data/qa-row-version', { data: { THIRD: 'third' } });
    await button(page, 'Refresh directory').click();
    await expect(row.getByText('3', { exact: true })).toBeVisible();
    await expect(page.getByText('THIRD', { exact: true })).toBeVisible();
  });

  test('14 Metadata sort finds the highest version below the viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 660 });
    for (let index = 0; index < 42; index++) {
      await post(page, 'qa-console/data/qa-sort/key-' + String(index).padStart(2, '0'), {
        data: { KEY: 'old' },
      });
    }
    await post(page, 'qa-console/data/qa-sort/key-41', { data: { KEY: 'new' } });
    await page.goto('/explorer/qa-console/qa-sort/');
    const first = page.locator('tbody tr').first();
    await expect(first).toContainText('key-00');
    await button(page, 'Version').click();
    await expect(first).toContainText('key-41');
    await expect(page.getByText(/Loading metadata for sorting/)).toBeHidden();
    await button(page, 'Updated').click();
    await expect(first).toContainText('key-41');
  });

  for (const [id, section, name] of [
    ['15a', 'groups', 'Create group'],
    ['15b', 'roles', 'Create role'],
  ]) {
    test(id + ' ' + name + ' fits a phone viewport', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/access-control/' + section);
      const refresh = button(page, 'Refresh ' + section);
      await expect(refresh).toBeInViewport({ ratio: 1 });
      await refresh.click();
      await expect(button(page, name)).toBeInViewport({ ratio: 1 });
      await button(page, name).click();
      await expect(page).not.toHaveURL(new RegExp('/access-control/' + section + '$'));
    });
  }

  test('16 Long paths leave the editor reachable on short viewports', async ({ page }) => {
    const dialog = await edit(page, 'team-' + 'qa-'.repeat(28) + 'check', { KEY: 'value' });
    const input = dialog.getByLabel('Value for KEY', { exact: true });
    await input.fill('updated');
    for (const [width, height, zoom] of [
      [390, 330, 100],
      [320, 180, 100],
      [640, 360, 200],
    ]) {
      await page.setViewportSize({ width, height });
      await page.addStyleTag({ content: 'html { font-size: ' + zoom + '% !important }' });
      expect(await input.evaluate((e) => e.closest('section')!.parentElement!.clientHeight)).toBeGreaterThan(
        0,
      );
      for (const field of [input, button(page, 'Save version 2'), button(page, 'Cancel edit')]) {
        await field.focus();
        await expect(field).toBeInViewport();
      }
    }
  });
});

for (const path of ['/login', '/unwrap', '/unseal']) {
  test('17 ' + path + ' keeps both ends of the card reachable', async ({ page }) => {
    await page.goto(path);
    const main = page.locator('main#main-content');
    const heading = main.getByRole('heading').first();
    await expect(heading).toBeVisible();
    for (const [width, height, zoom] of [
      [844, 390, 100],
      [640, 360, 200],
    ]) {
      await page.setViewportSize({ width, height });
      await page.addStyleTag({ content: 'html { font-size: ' + zoom + '% !important }' });
      await main.evaluate((el) => {
        el.scrollTop = 0;
      });
      expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(0);
      const last = main.locator('button:visible, a:visible').last();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
    }
  });
}
