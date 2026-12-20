import { test, expect, type Page } from '@playwright/test';

const token = process.env.E2E_VAULT_TOKEN ?? '';
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.PLAYWRIGHT_BASE_URL ?? '')
  || !token.startsWith('vault-console-e2e-')) {
  test.skip(true, 'Requires the disposable Compose harness.');
}
const headers = { 'X-Vault-Token': token };
const button = (page: Page, name: string) => page.getByRole('button', {name, exact:true});
async function post(page: Page, path: string, data: object) {
  const response = await page.request.post('/v1/'+path, {headers, data});
  expect(response.status()).toBeGreaterThanOrEqual(200);
  expect(response.status()).toBeLessThan(300);
}
export const get = (page: Page, path: string) => page.request.get('/v1/'+path, {headers});
export async function edit(page: Page, name: string, data: object) {
  await post(page,'applications/data/'+name,{data});
  await page.goto('/explorer/applications?secret='+name);
  await button(page,'Edit secret').click();
  return page.getByRole('dialog',{name:'applications/'+name});
}

test.beforeEach(async ({page})=>{
  await page.goto('/login');
  await expect(page.getByText('Vault is ready')).toBeVisible();
  await page.getByRole('tab',{name:'Token'}).click();
  await page.getByLabel('Vault token').fill(token);
  await button(page,'Sign in').click();
  await expect(page).toHaveURL(/\/home$/);
});

test('01 Mount replacement invalidates previously read data',async({page})=>{
  const path='sys/mounts/review-replace';
  const put=async(n:number)=>{
    await post(page,path,{type:'kv',description:'Mount '+n,options:{version:'2'}});
    await post(page,'review-replace/data/check',{data:{['SOURCE_'+n]:'sample'}});
  };
  await put(1);
  await page.goto('/explorer/review-replace?secret=check');
  await expect(page.getByText('SOURCE_1')).toBeVisible();
  expect((await page.request.delete('/v1/'+path,{headers})).ok()).toBe(true);
  await put(2);
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox',{name:'Search commands'}).fill('Refresh KV mounts');
  await page.getByRole('option',{name:/Refresh KV mounts/}).click();
  await expect(page.getByRole('heading',{name:'Mount 2'})).toBeVisible();
  await expect(page.getByText('SOURCE_1')).toBeHidden();
});

test('02 A reviewed create must not silently move to a different folder',async({page})=>{
  await page.goto('/explorer/applications');
  await button(page,'Open folder platform/').click();
  await expect(button(page,'Inspect secret platform/api')).toBeVisible();
  await button(page,'Create secret').click();
  await page.getByLabel('Secret name',{exact:true}).fill('target');
  await page.getByLabel('Secret key',{exact:true}).first().fill('ONE');
  await page.getByLabel('Value for ONE',{exact:true}).fill('example');
  await button(page,'Review & create').click();
  await expect(page.getByText('applications/platform/target',{exact:true})).toBeVisible();
  await page.goBack();
  await expect(page.getByText('applications/target',{exact:true})).toBeHidden();
});

test('03 A replacement AppRole must survive a stale confirmation',async({page})=>{
  await post(page,'sys/auth/review-apps',{type:'approle'});
  const path='auth/review-apps/role/qa';
  await post(page,path,{token_ttl:300});
  await page.goto('/access-control/service-accounts?mount=review-apps&role=qa');
  await button(page,'Get Role ID').click();
  await expect(page.getByLabel('Role ID',{exact:true})).toBeVisible();
  await button(page,'Delete service account').click();
  await page.getByLabel('Type qa to confirm').fill('qa');
  expect((await page.request.delete('/v1/'+path,{headers})).ok()).toBe(true);
  await post(page,path,{token_ttl:300});
  await button(page,'Delete AppRole').click();
  await expect(page.getByRole('alert').or(button(page,'Create service account')).first()).toBeVisible();
  expect((await get(page,path)).status()).toBe(200);
});

test('04 Stale Role ID blocks issuance after a replacement', async ({page}) => {
  await post(page, 'sys/auth/review-issue', {type:'approle'});
  const path = 'auth/review-issue/role/qa';
  await post(page, path, {token_ttl:300});
  await page.goto('/access-control/service-accounts?mount=review-issue&role=qa');
  await button(page,'Get Role ID').click();
  await expect(page.getByLabel('Role ID',{exact:true})).toBeVisible();
  expect((await page.request.delete('/v1/'+path,{headers})).ok()).toBe(true);
  await post(page,path,{token_ttl:300});
  await page.getByLabel('Recipient label').fill('runner');
  await button(page,'Issue wrapped Secret ID').click();
  await expect(page.getByRole('alert')).toContainText('Vault changed');
  await expect(page.getByLabel('Role ID',{exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Wrapping token',{exact:true})).toHaveCount(0);
});

test('05 Offline delete must not run when another screen reconnects',async({page,context})=>{
  await post(page,'sys/mounts/review-ssh',{type:'ssh'});
  const path='review-ssh/roles/demo';
  await post(page,path,{key_type:'otp',default_user:'qa',cidr_list:'127.0.0.1/32'});
  await page.goto('/engines/'+path);
  await button(page,'Delete role').click();
  await context.setOffline(true);
  await page.waitForFunction(()=>!navigator.onLine);
  await page.getByRole('dialog').getByRole('button',{name:'Delete role'}).click();
  await button(page,'Signing CA').click();
  await expect(page).toHaveURL(/\/review-ssh\/ca$/);
  const late = page.waitForRequest(r=>r.method()==='DELETE'&&r.url().endsWith(path),{timeout:1800}).catch(()=>null);
  await context.setOffline(false);
  expect(Boolean(await late)).toBe(false);
  expect((await get(page,path)).status()).toBe(200);
});

test('06 A future deletion time must leave the current version readable',async({page})=>{
  await post(page,'applications/metadata/qa-scheduled',{delete_version_after:'1h'});
  await post(page,'applications/data/qa-scheduled',{data:{EXAMPLE:'sample'}});
  expect((await get(page,'applications/data/qa-scheduled')).ok()).toBe(true);
  await page.goto('/explorer/applications?secret=qa-scheduled');
  await expect(page.getByText('EXAMPLE',{exact:true})).toBeVisible();
});
