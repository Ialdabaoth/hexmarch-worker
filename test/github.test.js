import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import worker from '../src/index.js';
import { appJwt, githubCreated, githubStart, githubToken, pkcs8 } from '../src/github.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PKCS1 = privateKey.export({ type: 'pkcs1', format: 'pem' });

function kv() {
  const m = new Map();
  return { m, get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k) };
}

test("GitHub's PKCS#1 key is rewrapped so browser crypto signs a JWT GitHub can check", async () => {
  assert.match(PKCS1, /BEGIN RSA PRIVATE KEY/);
  const jwt = await appJwt({ client_id: 'Iv23abc', pem: PKCS1 }, 1_800_000_000);
  const [h, b, s] = jwt.split('.');
  const body = JSON.parse(Buffer.from(b, 'base64url'));
  assert.deepEqual(body, { iat: 1_800_000_000 - 60, exp: 1_800_000_000 + 540, iss: 'Iv23abc' });
  const v = createVerify('RSA-SHA256');
  v.update(h + '.' + b);
  assert.ok(v.verify(publicKey, Buffer.from(s, 'base64url')));
  // A PKCS#8 key passes through untouched.
  const p8 = privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.equal(Buffer.from(pkcs8(p8)).length, Buffer.from(p8.replace(/-----[^-]+-----|\s/g, ''), 'base64').length);
});

test('the manifest asks for file contents only, and returns to this server', async () => {
  const env = { TABLE: kv() };
  const r = await githubStart(env, 'https://hexmarch-table.me.workers.dev');
  assert.equal(r.action, 'https://github.com/settings/apps/new?state=' + r.state);
  assert.deepEqual(r.manifest.default_permissions, { contents: 'write', metadata: 'read' });
  assert.equal(r.manifest.redirect_url, 'https://hexmarch-table.me.workers.dev/github/created');
  assert.equal(r.manifest.public, false);
  assert.ok(r.manifest.name.length <= 34);
  assert.equal(await env.TABLE.get('github-state:' + r.state), '1');
});

test('the return from GitHub needs the one-use state, then keeps the app and goes on to pick repos', async () => {
  const env = { TABLE: kv() };
  const { state } = await githubStart(env, 'https://t.workers.dev');
  const bad = await githubCreated(env, new URL('https://t.workers.dev/github/created?code=abcd&state=forged'));
  assert.match(bad.headers.get('Location'), /#github-error=/);
  const calls = [];
  const f = async (url, init) => {
    calls.push([url, init.method]);
    return new Response(JSON.stringify({ id: 7, client_id: 'Iv23x', slug: 'hexmarch-table-abc', owner: { login: 'ref' }, html_url: 'https://github.com/apps/hexmarch-table-abc', pem: PKCS1 }), { status: 201 });
  };
  const ok = await githubCreated(env, new URL('https://t.workers.dev/github/created?code=abcd&state=' + state), f);
  assert.equal(ok.headers.get('Location'), 'https://github.com/apps/hexmarch-table-abc/installations/new');
  assert.deepEqual(calls, [['https://api.github.com/app-manifests/abcd/conversions', 'POST']]);
  assert.equal(JSON.parse(await env.TABLE.get('github')).slug, 'hexmarch-table-abc');
  // The state works once.
  const again = await githubCreated(env, new URL('https://t.workers.dev/github/created?code=abcd&state=' + state), f);
  assert.match(again.headers.get('Location'), /#github-error=/);
});

test("Scribe's publish key is for one repo and contents only", async () => {
  const env = { TABLE: kv() };
  await env.TABLE.put('github', JSON.stringify({ id: 7, client_id: 'Iv23x', slug: 's', pem: PKCS1, installation: 99 }));
  let asked;
  const f = async (url, init = {}) => {
    assert.match(init.headers.Authorization, /^Bearer ey/);
    if (url.endsWith('/repos/ref/kells-1422/installation')) return new Response(JSON.stringify({ id: 99 }), { status: 200 });
    if (url.endsWith('/repos/ref/other/installation')) return new Response('{}', { status: 404 });
    if (url.endsWith('/app/installations/99/access_tokens')) {
      asked = JSON.parse(init.body);
      return new Response(JSON.stringify({ token: 'ghs_x', expires_at: '2026-12-09T04:00:00Z' }), { status: 201 });
    }
    throw new Error('unexpected ' + url);
  };
  const r = await githubToken({ repo: 'ref/kells-1422' }, env, f);
  assert.deepEqual(r, { ok: true, token: 'ghs_x', expires_at: '2026-12-09T04:00:00Z', repo: 'ref/kells-1422' });
  assert.deepEqual(asked, { repositories: ['kells-1422'], permissions: { contents: 'write' } });
  const no = await githubToken({ repo: 'ref/other' }, env, f);
  assert.equal(no.ok, false);
  assert.equal(no.install_url, 'https://github.com/apps/s/installations/new');
  await assert.rejects(githubToken({ repo: '../etc' }, env, f), /which repo/);
});

test('GitHub actions need the app secret', async () => {
  const env = { TABLE: kv() };
  const post = (b) => worker.fetch(new Request('https://t.workers.dev/api', { method: 'POST', body: JSON.stringify(b) }), env).then((r) => r.json());
  const { secret } = await post({ action: 'claim' });
  assert.equal((await post({ action: 'github-token', repo: 'a/b' })).auth, false);
  assert.equal((await post({ action: 'github-start' })).auth, false);
  const s = await post({ action: 'github-start', secret });
  assert.equal(s.ok, true);
  assert.equal(s.manifest.setup_url, 'https://t.workers.dev/github/installed');
  assert.deepEqual((await post({ action: 'check', secret })).github, { ready: false });
});
