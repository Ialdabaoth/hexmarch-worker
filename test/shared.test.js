import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

function kv() {
  const m = new Map();
  return { m, get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k) };
}
const env = () => ({ SHARED: 'true', TABLE: kv(), APPS: 'https://ialdabaoth.github.io/Hexmarch/', DISCORD_TOKEN: 'MTA.bot.token', DISCORD_APP_ID: '111111111111111111', DISCORD_CLIENT_SECRET: 'cs' });
const BASE = 'https://hexmarch-shared.example.workers.dev';
const post = (e, body) => worker.fetch(new Request(BASE + '/api', { method: 'POST', body: JSON.stringify(body) }), e).then((r) => r.json());
const get = (e, path) => worker.fetch(new Request(BASE + path), e);

// Discord's API as these tests see it.
function discord(routes) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const key = (init.method || 'GET') + ' ' + String(url).replace('https://discord.com/api/v10', '');
    calls.push({ key, body: init.body });
    const r = routes[key];
    if (!r) return new Response('{"message":"Unknown"}', { status: 404 });
    const [status, body] = typeof r === 'function' ? r(init) : r;
    return new Response(JSON.stringify(body), { status });
  };
  return { calls, done: () => (globalThis.fetch = real) };
}

test('tables are made with one call and keep to themselves', async () => {
  const e = env();
  const a = await post(e, { action: 'table-create' });
  const b = await post(e, { action: 'table-create' });
  assert.equal(a.ok, true);
  assert.match(a.table, /^[a-z0-9]{12}$/);
  assert.notEqual(a.table, b.table);
  assert.equal((await post(e, { action: 'publish', table: a.table, secret: b.secret, campaign: 'k', files: { 'campaign.json': 1 } })).auth, false);
  const p = await post(e, { action: 'publish', table: a.table, secret: a.secret, campaign: 'kells', files: { 'campaign.json': { a: 1 }, 'snapshot.json': { r: 1 } } });
  assert.deepEqual(p.files, [`/t/${a.table}/c/kells/snapshot.json`, `/t/${a.table}/c/kells/campaign.json`]);
  assert.deepEqual(await (await get(e, `/t/${a.table}/c/kells/campaign.json`)).json(), { a: 1 });
  assert.equal((await get(e, `/t/${b.table}/c/kells/campaign.json`)).status, 404);
  const r = await post(e, { action: 'rotate', table: a.table, secret: a.secret });
  assert.equal((await post(e, { action: 'check', table: a.table, secret: a.secret })).auth, false);
  assert.equal((await post(e, { action: 'check', table: a.table, secret: r.secret })).ok, true);
});

test('adding the bot binds the server Discord confirms, and only that server', async () => {
  const e = env();
  const t = await post(e, { action: 'table-create' });
  const inv = await post(e, { action: 'discord-invite', table: t.table, secret: t.secret });
  const u = new URL(inv.url);
  assert.equal(u.searchParams.get('redirect_uri'), BASE + '/discord/added');
  assert.equal(u.searchParams.get('response_type'), 'code');
  const state = u.searchParams.get('state');
  const d = discord({
    'POST /oauth2/token': [200, { guild: { id: '222222222222222222', name: 'Kells', system_channel_id: '333333333333333333' } }],
    'POST /channels/333333333333333333/messages': [200, {}],
    'GET /channels/444444444444444444': [200, { guild_id: '222222222222222222' }],
    'GET /channels/555555555555555555': [200, { guild_id: '999999999999999999' }],
    'POST /channels/444444444444444444/webhooks': [200, { url: 'https://discord.com/api/webhooks/1/x' }]
  });
  try {
    // forged guild_id in the address: the confirmed one wins
    const res = await get(e, `/discord/added?code=c&guild_id=999999999999999999&state=${state}`);
    assert.equal(res.status, 302);
    assert.match(res.headers.get('Location'), /#table-discord=added%3AKells$/);
    assert.equal((await get(e, `/discord/added?code=c&state=${state}`)).headers.get('Location').includes('error'), true, 'a state works once');
    assert.equal((await post(e, { action: 'discord-webhook', table: t.table, secret: t.secret, channel: '444444444444444444' })).url, 'https://discord.com/api/webhooks/1/x');
    assert.equal((await post(e, { action: 'discord-webhook', table: t.table, secret: t.secret, channel: '555555555555555555' })).ok, false);
  } finally {
    d.done();
  }
});
