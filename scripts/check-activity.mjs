import assert from 'node:assert/strict';

const { ORIGIN, VAULT_TOKEN, DAILY_TOKEN, READ_TOKEN, ACTIVITY_TOKEN } = process.env;
assert.match(ORIGIN, /^http:\/\/127\.0\.0\.1:\d+$/);

async function verify(token, path, expected) {
  const response = await fetch(ORIGIN + '/audit-api/v1/' + path, {
    headers: token ? { 'X-Vault-Token': token } : {},
    redirect: 'error',
  });
  assert.equal(response.status, expected, path);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  const text = await response.text();
  for (const marker of ['only-synthetic-content', VAULT_TOKEN, DAILY_TOKEN, READ_TOKEN, ACTIVITY_TOKEN]) {
    assert.ok(marker && !text.includes(marker), 'Activity exposed sensitive content');
  }
  if (expected === 200) {
    const data = JSON.parse(text);
    if (path === 'status') assert.ok(data.available);
    else assert.ok(data.events.some(event => event.path.includes('qa-test')));
  }
  console.log('Activity', path, response.status, 'no-store');
}

async function verifyPolicy(token, writable) {
  const paths = ['data/team/qa-test', 'metadata/team/qa-test', 'destroy/team/qa-test', 'config', 'data/other/qa-test']
    .map(path => 'applications/' + path);
  const response = await fetch(ORIGIN + '/v1/sys/capabilities-self', {
    method: 'POST',
    headers: { 'X-Vault-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths }),
    redirect: 'error',
  });
  assert.equal(response.status, 200);
  const capabilities = await response.json();
  assert.deepEqual(capabilities[paths[0]].sort(), writable ? ['create', 'delete', 'read', 'update'] : ['read']);
  assert.deepEqual(capabilities[paths[1]].sort(), ['list', 'read']);
  for (const path of paths.slice(2)) assert.deepEqual(capabilities[path], ['deny']);
}

if (process.argv[2] === 'verify-kv') {
  const response = await fetch(ORIGIN + '/v1/applications/data/team/qa-test', {
    headers: { 'X-Vault-Token': READ_TOKEN },
    redirect: 'error',
  });
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.metadata.version, 1);
  assert.ok(data.data.marker === 'only-synthetic-content', 'unexpected KV data');
  console.log('KV v2 fixture still readable at version 1');
} else if (process.argv[2] === 'revoked') {
  await verify(ACTIVITY_TOKEN, 'events', 403);
  await verify(ACTIVITY_TOKEN, 'status', 403);
} else {
  await verifyPolicy(DAILY_TOKEN, true);
  await verifyPolicy(READ_TOKEN, false);
  for (const path of ['status', 'events']) {
    await verify(null, path, 401);
    await verify(DAILY_TOKEN, path, 403);
    await verify(ACTIVITY_TOKEN, path, 200);
  }
}
