// The shared Hexmarch table server (Heph 2026-12-11: "a shared hexmarch server feels like the correct option for now,
// if a sad one"): one Worker, run by Hexmarch, holding many referees' tables, so a referee starts with one button in
// Hexmarch and no Cloudflare, GitHub or Discord developer account. A referee who wants their own server still deploys
// this template on their own account (single-table mode, index.js).
//
// Turned on by the variable SHARED = "true" (wrangler.shared.jsonc). Its Discord bot is one application Hexmarch
// owns: DISCORD_TOKEN and DISCORD_CLIENT_SECRET are Worker secrets, DISCORD_PUBLIC_KEY a variable.
//
// Every table has its own secret, and sees only its own files and the Discord servers it added the bot to:
//   POST /api {action: 'table-create'}                       open: a new table and its secret
//   POST /api {action, table, secret, ...}                   check, rotate, publish, discord-invite,
//                                                            discord-channels, discord-webhook, messages
//   GET  /t/<table>/c/<campaign>/<file>                      a published campaign's files, for players
//   GET  /discord/added?code&guild_id&state                  Discord sends the referee back here after adding the bot
//   POST /discord                                            Discord's signed calls (its check of the address)
import { hello, messages, signed, PERMISSIONS } from './discord.js';
import { publish as publishFiles, serveFile } from './files.js';
import { FORMAT, VERSION } from './version.js';

const API = 'https://discord.com/api/v10';
const AGENT = 'DiscordBot (https://ialdabaoth.github.io/Hexmarch/, 1)';
const TABLE = /^[a-z0-9]{12}$/;
const ID = /^\d{15,21}$/;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };

// The Hexmarch Discord application (public values; wrangler.shared.jsonc sets them too).
const HEXMARCH_APP = { DISCORD_APP_ID: '1570405093826756648', DISCORD_PUBLIC_KEY: '5c64f014ff150acb45d67d59386bab3788366c753019f4d4e75ea67724062587' };

export async function sharedFetch(request, given, ctx) {
  const env = { ...given, DISCORD_APP_ID: given.DISCORD_APP_ID || HEXMARCH_APP.DISCORD_APP_ID, DISCORD_PUBLIC_KEY: given.DISCORD_PUBLIC_KEY || HEXMARCH_APP.DISCORD_PUBLIC_KEY };
  const url = new URL(request.url);
  try {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (request.method === 'GET') {
      if (url.pathname === '/') return page(env);
      if (url.pathname === '/api') return json({ ok: true, format: FORMAT, version: VERSION, shared: true });
      if (url.pathname === '/discord/added') return added(env, url, ctx);
      const m = /^\/t\/([a-z0-9]{12})(\/c\/.*)$/.exec(url.pathname);
      if (m) return (await serveFile(scoped(env, m[1]), m[2], CORS)) ?? json({ ok: false, error: 'not found' }, 404);
    }
    if (url.pathname === '/discord' && request.method === 'POST') return interactions(request, env);
    if (url.pathname === '/api' && request.method === 'POST') return json(await api(request, env, url.origin));
    return json({ ok: false, error: 'not found' }, 404);
  } catch (err) {
    return json({ ok: false, error: String((err && err.message) || err) });
  }
}

// A table's own corner of the store: every key it reads or writes starts with "t:<table>:".
function scoped(env, table) {
  const p = 't:' + table + ':';
  return { ...env, TABLE: { get: (k) => env.TABLE.get(p + k), put: (k, v, o) => env.TABLE.put(p + k, v, o), delete: (k) => env.TABLE.delete(p + k) } };
}

async function api(request, env, origin) {
  let q;
  try {
    q = JSON.parse((await request.text()) || '{}');
  } catch {
    return { ok: false, error: 'the request was not JSON' };
  }
  if (!q || typeof q !== 'object') return { ok: false, error: 'the request was not JSON' };
  if (q.action === 'status') return { ok: true, format: FORMAT, version: VERSION, shared: true };
  if (q.action === 'table-create') return create(request, env);
  const OWNER = { check, rotate, publish, 'discord-invite': invite, 'discord-channels': channels, 'discord-webhook': webhook, messages: backlog };
  if (!OWNER[q.action]) return { ok: false, error: 'unknown action "' + q.action + '"' };
  if (!TABLE.test(q.table || '') || !(await verify(env, q.table, q.secret))) return { ok: false, error: 'wrong table or app secret', auth: false };
  return OWNER[q.action](q, env, origin);
}

async function create(request, env) {
  // A brake on anyone making tables in bulk (Cloudflare's rate-limit binding, when the deployment has one).
  if (env.CREATE_LIMIT) {
    const { success } = await env.CREATE_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'anyone' });
    if (!success) return { ok: false, error: 'too many new tables from here just now: try again in a minute' };
  }
  const table = randomId();
  const secret = randomSecret();
  await env.TABLE.put('t:' + table, JSON.stringify({ hash: await hexDigest(secret), at: new Date().toISOString(), guilds: [] }));
  return { ok: true, table, secret };
}

async function record(env, table) {
  const raw = await env.TABLE.get('t:' + table);
  return raw ? JSON.parse(raw) : null;
}

async function verify(env, table, secret) {
  if (typeof secret !== 'string' || !secret) return false;
  const r = await record(env, table);
  if (!r) return false;
  const [a, b] = [await hexDigest(secret), r.hash];
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length && i < b.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function check(q, env) {
  const r = await record(env, q.table);
  const guilds = [];
  for (const id of r.guilds) {
    const g = await call(env, 'GET', '/guilds/' + id);
    if (g.status === 200) guilds.push({ id, name: g.json.name });
  }
  return { ok: true, shared: true, github: { ready: false }, discord: { ready: guilds.length > 0, name: 'Hexmarch', guilds } };
}

async function rotate(q, env) {
  const r = await record(env, q.table);
  const secret = randomSecret();
  await env.TABLE.put('t:' + q.table, JSON.stringify({ ...r, hash: await hexDigest(secret) }));
  return { ok: true, secret };
}

function publish(q, env) {
  return publishFiles(q, scoped(env, q.table)).then((r) => (r.ok ? { ...r, files: r.files.map((p) => '/t/' + q.table + p) } : r));
}

// Discord's own "add to server" page, which comes back to /discord/added with proof of which server it was added to.
async function invite(q, env, origin) {
  if (!env.DISCORD_APP_ID) return { ok: false, error: "this shared server's Discord bot isn't set up yet" };
  const nonce = randomId();
  await env.TABLE.put('s:' + nonce, JSON.stringify({ table: q.table, back: typeof q.back === 'string' ? q.back : '' }), { expirationTtl: 3600 });
  const p = new URLSearchParams({ client_id: env.DISCORD_APP_ID, scope: 'bot applications.commands', permissions: PERMISSIONS, response_type: 'code', redirect_uri: origin + '/discord/added', state: nonce });
  return { ok: true, url: 'https://discord.com/oauth2/authorize?' + p };
}

async function added(env, url, ctx) {
  const apps = typeof env.APPS === 'string' && env.APPS ? env.APPS : 'https://ialdabaoth.github.io/Hexmarch/';
  const nonce = url.searchParams.get('state') || '';
  const raw = /^[a-z0-9]{12}$/.test(nonce) ? await env.TABLE.get('s:' + nonce) : null;
  const go = (back, what) => Response.redirect((back && back.startsWith(apps) ? back : apps) + '#table-discord=' + encodeURIComponent(what), 302);
  if (!raw) return go('', 'error:that Discord link was not started from Hexmarch, or is over an hour old: try again');
  await env.TABLE.delete('s:' + nonce);
  const { table, back } = JSON.parse(raw);
  if (url.searchParams.get('error')) return go(back, 'error:Discord said ' + url.searchParams.get('error'));
  // The code proves which server the referee really added the bot to; guild_id in the address alone could be forged.
  const res = await fetch(API + '/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': AGENT },
    body: new URLSearchParams({ client_id: env.DISCORD_APP_ID, client_secret: env.DISCORD_CLIENT_SECRET || '', grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri: url.origin + '/discord/added' })
  });
  const tok = await res.json().catch(() => ({}));
  const guild = tok.guild;
  if (!res.ok || !guild || !ID.test(guild.id)) return go(back, 'error:Discord did not confirm the server (' + res.status + ')');
  const r = await record(env, table);
  if (!r) return go(back, 'error:that table is gone');
  if (!r.guilds.includes(guild.id)) await env.TABLE.put('t:' + table, JSON.stringify({ ...r, guilds: [...r.guilds, guild.id] }));
  const job = hello(env.DISCORD_TOKEN, guild.id, guild.system_channel_id);
  if (ctx && ctx.waitUntil) ctx.waitUntil(job);
  return go(back, 'added:' + guild.name);
}

async function channels(q, env) {
  const r = await record(env, q.table);
  const out = [];
  for (const id of r.guilds) {
    const g = await call(env, 'GET', '/guilds/' + id);
    const c = await call(env, 'GET', '/guilds/' + id + '/channels');
    if (g.status !== 200 || c.status !== 200) continue;
    for (const ch of c.json.filter((x) => x.type === 0 || x.type === 5).sort((a, b) => a.position - b.position)) out.push({ guild: id, guild_name: g.json.name, id: ch.id, name: ch.name });
  }
  return { ok: true, channels: out };
}

// A channel this table may use: one in a server its referee added the bot to.
async function mine(env, table, channel) {
  if (!ID.test(channel || '')) return false;
  const r = await record(env, table);
  const c = await call(env, 'GET', '/channels/' + channel);
  return c.status === 200 && r.guilds.includes(c.json.guild_id);
}

async function webhook(q, env) {
  if (!(await mine(env, q.table, q.channel))) return { ok: false, error: "that channel isn't in a server you added Hexmarch to" };
  const name = typeof q.name === 'string' && q.name.trim() ? q.name.trim().slice(0, 80) : 'Hexmarch';
  const r = await call(env, 'POST', '/channels/' + q.channel + '/webhooks', { name });
  if (r.status !== 200) return { ok: false, error: 'Discord said ' + r.status + ' making a webhook' };
  return { ok: true, url: r.json.url || API.replace('/api/v10', '/api') + '/webhooks/' + r.json.id + '/' + r.json.token };
}

async function backlog(q, env) {
  const list = [];
  for (const c of Array.isArray(q.channels) ? q.channels.slice(0, 10) : []) if (c && (await mine(env, q.table, c.id))) list.push(c);
  return messages({ channels: list, token: env.DISCORD_TOKEN }, env);
}

async function interactions(request, env) {
  const sig = request.headers.get('X-Signature-Ed25519') || '';
  const ts = request.headers.get('X-Signature-Timestamp') || '';
  const body = await request.text();
  if (!(await signed(env.DISCORD_PUBLIC_KEY || '', sig, ts, body))) return new Response('bad signature', { status: 401 });
  const i = JSON.parse(body);
  const reply = (o) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
  if (i.type === 1) return reply({ type: 1 });
  return reply({ type: 4, data: { content: "Hexmarch doesn't answer commands yet.", flags: 64 } });
}

async function call(env, method, path, body) {
  const headers = { Authorization: 'Bot ' + env.DISCORD_TOKEN, 'User-Agent': AGENT };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let j = null;
  try {
    j = await res.json();
  } catch {
    // not JSON
  }
  return { status: res.status, json: j };
}

function page(env) {
  const apps = typeof env.APPS === 'string' && env.APPS ? env.APPS : 'https://ialdabaoth.github.io/Hexmarch/';
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>⬢ Hexmarch tables</title><style>body{font:16px/1.45 system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem}</style></head><body><h1>⬢ Hexmarch tables</h1><p>This server keeps Hexmarch tables: campaigns for players to read, and the Hexmarch bot in Discord. Start your table from <a href="${apps.replace(/"/g, '')}">Hexmarch</a>.</p><p>Version ${VERSION}.</p></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY' } });
}

function json(o, code = 200) {
  return new Response(JSON.stringify(o), { status: code, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

function randomId() {
  const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => a[b % 36]).join('');
}

function randomSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return 'hxt_' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hexDigest(s) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}


