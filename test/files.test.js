import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

function kv() {
  const m = new Map();
  return { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k) };
}
const env = () => ({ TABLE: kv(), APPS: 'https://ialdabaoth.github.io/Hexmarch/' });
const post = (e, body) => worker.fetch(new Request('https://t.example.workers.dev/api', { method: 'POST', body: JSON.stringify(body) }), e).then((r) => r.json());
const get = (e, path) => worker.fetch(new Request('https://t.example.workers.dev' + path), e);

test('the referee publishes, anyone reads', async () => {
  const e = env();
  const { secret } = await post(e, { action: 'claim' });
  assert.equal((await post(e, { action: 'publish', campaign: 'kells', files: { 'campaign.json': { a: 1 } } })).auth, false);
  const r = await post(e, { action: 'publish', secret, campaign: 'kells', files: { 'campaign.json': { a: 1 }, 'snapshot.json': { revision: 2 } } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.files, ['/c/kells/snapshot.json', '/c/kells/campaign.json']);
  const res = await get(e, '/c/kells/snapshot.json');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
  assert.deepEqual(await res.json(), { revision: 2 });
  assert.equal((await get(e, '/c/kells/other.json')).status, 404);
  assert.equal((await get(e, '/c/nope/campaign.json')).status, 404);
});

test('odd names are refused', async () => {
  const e = env();
  const { secret } = await post(e, { action: 'claim' });
  assert.equal((await post(e, { action: 'publish', secret, campaign: '../x', files: { 'campaign.json': 1 } })).ok, false);
  assert.equal((await post(e, { action: 'publish', secret, campaign: 'k', files: { '../a.json': 1 } })).ok, false);
  assert.equal((await post(e, { action: 'publish', secret, campaign: 'k', files: { 'a.txt': 1 } })).ok, false);
  assert.equal((await post(e, { action: 'publish', secret, campaign: 'k', files: {} })).ok, false);
});
