import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { messages } from '../src/discord.js';
import { allowedReturn } from '../src/page.js';

function kv() {
  const m = new Map();
  return { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k) };
}
const env = (extra = {}) => ({ TABLE: kv(), APPS: 'https://ialdabaoth.github.io/Hexmarch/', ...extra });
const post = (e, body) => worker.fetch(new Request('https://t.example.workers.dev/api', { method: 'POST', body: JSON.stringify(body) }), e).then((r) => r.json());
const get = (e, path) => worker.fetch(new Request('https://t.example.workers.dev' + path), e);

test('status is open and says unclaimed at first', async () => {
  const e = env();
  const s = await (await get(e, '/api')).json();
  assert.equal(s.ok, true);
  assert.equal(s.format, 'hexmarch-table/1');
  assert.equal(s.claimed, false);
});

test('the first claim wins, later claims are refused', async () => {
  const e = env();
  const a = await post(e, { action: 'claim' });
  assert.equal(a.ok, true);
  assert.match(a.secret, /^hxt_[\w-]{43}$/);
  const b = await post(e, { action: 'claim' });
  assert.equal(b.ok, false);
  assert.equal(b.secret, undefined);
  assert.equal((await post(e, { action: 'status' })).claimed, true);
});

test('owner actions need the secret', async () => {
  const e = env();
  const { secret } = await post(e, { action: 'claim' });
  assert.equal((await post(e, { action: 'check' })).auth, false);
  assert.equal((await post(e, { action: 'check', secret: secret + 'x' })).auth, false);
  assert.equal((await post(e, { action: 'check', secret })).ok, true);
  assert.equal((await post(e, { action: 'messages', secret: 'nope', token: 'a.b.c', channels: [] })).error, 'wrong app secret');
});

test('nothing is usable before a claim', async () => {
  const e = env();
  assert.equal((await post(e, { action: 'check', secret: '' })).ok, false);
  assert.equal((await post(e, { action: 'check', secret: 'hxt_guess' })).ok, false);
});

test('rotate replaces the secret', async () => {
  const e = env();
  const { secret } = await post(e, { action: 'claim' });
  const r = await post(e, { action: 'rotate', secret });
  assert.equal(r.ok, true);
  assert.notEqual(r.secret, secret);
  assert.equal((await post(e, { action: 'check', secret })).ok, false);
  assert.equal((await post(e, { action: 'check', secret: r.secret })).ok, true);
});

test('a new RESET value reopens the claim once', async () => {
  const e = env();
  const { secret } = await post(e, { action: 'claim' });
  e.RESET = 'first';
  assert.equal((await post(e, { action: 'status' })).claimed, false);
  const c = await post(e, { action: 'claim' });
  assert.equal(c.ok, true);
  assert.equal((await post(e, { action: 'check', secret })).ok, false);
  // The same RESET value does nothing the second time.
  assert.equal((await post(e, { action: 'status' })).claimed, true);
  assert.equal((await post(e, { action: 'check', secret: c.secret })).ok, true);
});

test('unknown actions and bad bodies are answered, not thrown', async () => {
  const e = env();
  assert.match((await post(e, { action: 'nope' })).error, /unknown action/);
  const r = await worker.fetch(new Request('https://t.example.workers.dev/api', { method: 'POST', body: '{bad' }), e).then((x) => x.json());
  assert.equal(r.ok, false);
  assert.equal((await get(e, '/elsewhere')).status, 404);
});

test('CORS preflight and headers', async () => {
  const e = env();
  const r = await worker.fetch(new Request('https://t.example.workers.dev/api', { method: 'OPTIONS' }), e);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), '*');
});

test('setup page only offers a way back to allowed apps', async () => {
  const e = env();
  assert.equal(allowedReturn(e, 'https://ialdabaoth.github.io/Hexmarch/scribe/'), 'https://ialdabaoth.github.io/Hexmarch/scribe/');
  assert.equal(allowedReturn(e, 'http://localhost:5173/scribe/'), 'http://localhost:5173/scribe/');
  assert.equal(allowedReturn(e, 'https://evil.example/Hexmarch/'), '');
  assert.equal(allowedReturn(e, 'https://ialdabaoth.github.io/HexmarchEvil/'), '');
  assert.equal(allowedReturn(e, 'https://ialdabaoth.github.io.evil.example/Hexmarch/'), '');
  assert.equal(allowedReturn(e, 'javascript:alert(1)'), '');
  const page = await (await get(e, '/?return=' + encodeURIComponent('https://ialdabaoth.github.io/Hexmarch/scribe/'))).text();
  assert.match(page, /const BACK = "https:\/\/ialdabaoth\.github\.io\/Hexmarch\/scribe\/";/);
  const bad = await (await get(e, '/?return=' + encodeURIComponent('https://evil.example/</script>'))).text();
  assert.match(bad, /const BACK = "";/);
  // Opening the page claims nothing by itself: the page's script does, in a real browser.
  assert.equal((await post(e, { action: 'status' })).claimed, false);
});

test('backlog reader pages through Discord after the cursor', async () => {
  const calls = [];
  const page = (from, n) => Array.from({ length: n }, (_, i) => ({ id: String(100000000000000000n + BigInt(from + i)), channel_id: '200000000000000000', content: 'm' + (from + i) }));
  const f = async (url) => {
    calls.push(url);
    const after = new URL(url).searchParams.get('after');
    const start = Number(BigInt(after) - 100000000000000000n) + 1;
    return new Response(JSON.stringify(page(start, start < 150 ? 100 : 7).reverse()), { status: 200 });
  };
  const r = await messages({ token: 'a.b.c', channels: [{ id: '200000000000000000', after: '100000000000000000' }] }, env(), f);
  assert.equal(r.ok, true);
  assert.equal(r.posts.length, 207);
  assert.equal(calls.length, 3);
});

test('backlog reader explains Discord refusals', async () => {
  const f = async () => new Response(JSON.stringify({ code: 50001, message: 'Missing Access' }), { status: 403 });
  await assert.rejects(messages({ token: 'a.b.c', channels: [{ id: '200000000000000000' }] }, env(), f), /Missing Access/);
  await assert.rejects(messages({ token: 'nope', channels: [] }, env()), /no bot token/);
});
