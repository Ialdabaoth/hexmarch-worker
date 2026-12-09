import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import worker from '../src/index.js';
import { PERMISSIONS, discordSetup, discordWebhook, interactions, messages } from '../src/discord.js';

function kv() {
  const m = new Map();
  return { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => void m.set(k, v), delete: async (k) => void m.delete(k) };
}
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const VERIFY = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
const TOKEN = 'MTA.bot.token';

// A stand-in for Discord's API, answering by method and path.
function discord(routes) {
  const calls = [];
  const f = async (url, init = {}) => {
    const path = url.replace('https://discord.com/api/v10', '');
    calls.push({ method: init.method || 'GET', path, body: init.body ? JSON.parse(init.body) : undefined, auth: init.headers.Authorization });
    const r = routes[(init.method || 'GET') + ' ' + path];
    if (!r) return new Response('{"message":"Unknown"}', { status: 404 });
    const [status, body] = typeof r === 'function' ? r(init) : r;
    return new Response(JSON.stringify(body), { status });
  };
  return { f, calls };
}

test('setup keeps the token, then sets the application up with the message-content switch and the interactions address', async () => {
  const env = { TABLE: kv() };
  let keptDuringPatch;
  const { f, calls } = discord({
    'GET /applications/@me': [200, { id: '111111111111111111', name: 'Kells Table', verify_key: VERIFY, flags: 1 << 23, icon: null }],
    'PATCH /applications/@me': () => [200, {}],
    'GET /users/@me': [200, { id: '111111111111111111', avatar: 'abc' }]
  });
  const g = async (url, init) => {
    if ((init.method || 'GET') === 'PATCH') keptDuringPatch = await env.TABLE.get('discord');
    return f(url, init);
  };
  const r = await discordSetup({ token: ' ' + TOKEN + ' ' }, env, 'https://t.workers.dev', g);
  assert.equal(r.ok, true);
  assert.deepEqual(r.warnings, []);
  assert.equal(r.invite, 'https://discord.com/oauth2/authorize?client_id=111111111111111111&scope=bot+applications.commands&permissions=' + PERMISSIONS);
  assert.ok(keptDuringPatch, 'the key is kept before Discord checks the interactions address');
  const patch = calls.find((c) => c.method === 'PATCH').body;
  assert.equal(patch.interactions_endpoint_url, 'https://t.workers.dev/discord');
  assert.equal(patch.flags, 1 << 19); // only limited flags, message content on; others untouched
  assert.match(patch.icon, /^data:image\/png;base64,/);
  assert.ok(calls.every((c) => c.auth === 'Bot ' + TOKEN));
  // Avatar already set: left alone.
  assert.equal(calls.filter((c) => c.path === '/users/@me' && c.method === 'PATCH').length, 0);
});

test('setup reports a refused token and keeps nothing', async () => {
  const env = { TABLE: kv() };
  const { f } = discord({ 'GET /applications/@me': [401, { message: '401: Unauthorized' }] });
  const r = await discordSetup({ token: TOKEN }, env, 'https://t.workers.dev', f);
  assert.equal(r.ok, false);
  assert.match(r.error, /refused/);
  assert.equal(await env.TABLE.get('discord'), null);
  assert.equal((await discordSetup({ token: 'nope' }, env, 'x', f)).ok, false);
});

test("a refused PATCH is a warning, so the referee can still invite the bot", async () => {
  const env = { TABLE: kv() };
  const { f } = discord({
    'GET /applications/@me': [200, { id: '111111111111111111', name: 'T', verify_key: VERIFY, flags: 0, icon: 'x' }],
    'PATCH /applications/@me': [400, { message: 'interactions_endpoint_url: could not be verified' }],
    'GET /users/@me': [200, { avatar: null }],
    'PATCH /users/@me': [200, {}]
  });
  const r = await discordSetup({ token: TOKEN }, env, 'https://t.workers.dev', f);
  assert.equal(r.ok, true);
  assert.equal(r.warnings.length, 2); // the settings, and the events address
  assert.match(r.warnings[0], /Message Content Intent/);
});

async function signedRequest(body, key = privateKey) {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = sign(null, Buffer.from(ts + body), key).toString('hex');
  return new Request('https://t.workers.dev/discord', { method: 'POST', body, headers: { 'X-Signature-Ed25519': sig, 'X-Signature-Timestamp': ts } });
}

test("answers Discord's signed PING, refuses unsigned or wrongly signed calls", async () => {
  const env = { TABLE: kv() };
  await env.TABLE.put('discord', JSON.stringify({ token: TOKEN, app_id: '1', verify_key: VERIFY }));
  const ok = await worker.fetch(await signedRequest('{"type":1}'), env);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { type: 1 });
  const other = generateKeyPairSync('ed25519').privateKey;
  assert.equal((await interactions(await signedRequest('{"type":1}', other), env)).status, 401);
  assert.equal((await interactions(new Request('https://t.workers.dev/discord', { method: 'POST', body: '{"type":1}' }), env)).status, 401);
  const cmd = await interactions(await signedRequest('{"type":2}'), env);
  assert.equal((await cmd.json()).data.flags, 64);
});

test('the backlog reader uses the kept token when none is sent', async () => {
  const env = { TABLE: kv() };
  await env.TABLE.put('discord', JSON.stringify({ token: TOKEN, app_id: '1', verify_key: VERIFY }));
  const { f, calls } = discord({ 'GET /channels/200000000000000000/messages?limit=100': [200, [{ id: '300000000000000000', channel_id: '200000000000000000', content: 'hi' }]] });
  const r = await messages({ channels: [{ id: '200000000000000000' }] }, env, f);
  assert.equal(r.posts.length, 1);
  assert.equal(calls[0].auth, 'Bot ' + TOKEN);
});

test('makes a webhook in the picked channel, and says when Manage Webhooks is missing', async () => {
  const env = { TABLE: kv() };
  await env.TABLE.put('discord', JSON.stringify({ token: TOKEN, app_id: '1', verify_key: VERIFY }));
  const { f, calls } = discord({ 'POST /channels/200000000000000000/webhooks': [200, { id: '9', token: 'tk', url: 'https://discord.com/api/webhooks/9/tk' }] });
  const r = await discordWebhook({ channel: '200000000000000000', name: 'Kells: party 1' }, env, f);
  assert.equal(r.url, 'https://discord.com/api/webhooks/9/tk');
  assert.deepEqual(calls[0].body, { name: 'Kells: party 1' });
  const { f: no } = discord({ 'POST /channels/200000000000000000/webhooks': [403, { code: 50013, message: 'Missing Permissions' }] });
  await assert.rejects(discordWebhook({ channel: '200000000000000000' }, env, no), /Manage Webhooks/);
});

test("setup says hello in servers the bot is already in, and asks Discord for 'added to a server' events", async () => {
  const env = { TABLE: kv() };
  const { f, calls } = discord({
    'GET /applications/@me': [200, { id: '111111111111111111', name: 'T', verify_key: VERIFY, flags: 0, icon: 'x' }],
    'PATCH /applications/@me': [200, {}],
    'GET /users/@me': [200, { avatar: 'a' }],
    'GET /users/@me/guilds': [200, [{ id: '400000000000000000', name: 'New RPG Playtest' }]],
    'GET /guilds/400000000000000000/channels': [200, [{ id: '500000000000000002', type: 0, position: 2 }, { id: '500000000000000001', type: 0, position: 1 }, { id: '500000000000000009', type: 2, position: 0 }]],
    'GET /guilds/400000000000000000': [200, { system_channel_id: null }],
    'POST /channels/500000000000000001/messages': [403, { code: 50013 }],
    'POST /channels/500000000000000002/messages': [200, { id: '1' }]
  });
  const r = await discordSetup({ token: TOKEN }, env, 'https://t.workers.dev', f);
  assert.deepEqual(r.greeted, ['New RPG Playtest']);
  const evPatch = calls.filter((c) => c.method === 'PATCH')[1].body;
  assert.deepEqual(evPatch, { event_webhooks_url: 'https://t.workers.dev/discord/events', event_webhooks_status: 2, event_webhooks_types: ['APPLICATION_AUTHORIZED'] });
  const posts = calls.filter((c) => c.method === 'POST').map((c) => c.path);
  assert.deepEqual(posts, ['/channels/500000000000000001/messages', '/channels/500000000000000002/messages']);
});

test('the bot says hello when Discord reports it was added to a server', async () => {
  const env = { TABLE: kv() };
  await env.TABLE.put('discord', JSON.stringify({ token: TOKEN, app_id: '1', verify_key: VERIFY }));
  const ping = await worker.fetch(new Request((await signedRequest('{"version":1,"type":0}')).url + '/events', { method: 'POST', body: '{"version":1,"type":0}', headers: (await signedRequest('{"version":1,"type":0}')).headers }), env, {});
  assert.equal(ping.status, 204);
  const { f, calls } = discord({ 'POST /channels/600000000000000000/messages': [200, { id: '1' }] });
  const body = JSON.stringify({ version: 1, type: 1, event: { type: 'APPLICATION_AUTHORIZED', data: { integration_type: 0, guild: { id: '400000000000000000', system_channel_id: '600000000000000000' } } } });
  const { events } = await import('../src/discord.js');
  const req = await signedRequest(body);
  const r = await events(new Request('https://t.workers.dev/discord/events', { method: 'POST', body, headers: req.headers }), env, null, f);
  assert.equal(r.status, 204);
  assert.equal(calls[0].path, '/channels/600000000000000000/messages');
  assert.match(calls[0].body.content, /Hexmarch is connected/);
  const bad = await events(new Request('https://t.workers.dev/discord/events', { method: 'POST', body }), env, null, f);
  assert.equal(bad.status, 401);
});
