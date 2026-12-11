// The Discord adapter.
//
// Setup (turnkey, Heph 2026-12-09): the referee makes a Discord application by hand (Discord has no link that makes
// one) and pastes its bot token into the setup page once. The Worker keeps the token and does the rest through
// Discord's API: description, picture, the message-content switch, the interactions address (this Worker's
// /discord, which answers Discord's signed check), and an invite link that already asks for the right permissions.
// Then it can list the channels the bot sees and make a webhook in the one the referee picks.
//
// The backlog reader (moved in from Hexmarch #121): the Companion hears the campaign channel live only while it is
// open, and Discord refuses a web page's requests for older messages (no CORS), so the Companion asks this Worker
// for whatever was posted while it was closed. It uses the kept token, or one sent with the request.
import { ICON } from './icon.js';

const API = 'https://discord.com/api/v10';
const KEY = 'discord';
// Application flags the API lets an app change on itself: the "limited" intents for bots in under 100 servers.
const PRESENCE_LIMITED = 1 << 13;
const MEMBERS_LIMITED = 1 << 15;
const MESSAGE_CONTENT_LIMITED = 1 << 19;
// View Channels, Send Messages, Read Message History, Manage Webhooks (so the Worker can make campaign webhooks).
export const PERMISSIONS = String(1024 + 2048 + 65536 + 536870912);
const ID = /^\d{15,21}$/;
const AGENT = 'DiscordBot (https://ialdabaoth.github.io/Hexmarch/, 1)';

export function inviteLink(appId) {
  return 'https://discord.com/oauth2/authorize?client_id=' + appId + '&scope=bot+applications.commands&permissions=' + PERMISSIONS;
}

async function stored(env) {
  const raw = await env.TABLE.get(KEY);
  return raw ? JSON.parse(raw) : null;
}

async function call(token, method, path, body, f) {
  const headers = { Authorization: 'Bot ' + token, 'User-Agent': AGENT };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await f(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, json, text };
}

// {token} from the setup page: keep it, and set the application up. What Discord refuses is reported as a warning,
// not a failure, so the referee can still invite the bot.
export async function discordSetup(q, env, origin, f = fetch) {
  const token = typeof q.token === 'string' ? q.token.trim() : '';
  if (token.split('.').length !== 3) return { ok: false, error: "that doesn't look like a bot token: in the Developer Portal, Bot › Reset Token, then Copy" };
  const me = await call(token, 'GET', '/applications/@me', null, f);
  if (me.status === 401) return { ok: false, error: 'Discord refused that token. Reset it again on the Bot page and paste the new one' };
  if (me.status !== 200) return { ok: false, error: 'Discord said ' + me.status + ': ' + said(me.text) };
  const app = me.json;
  // Kept first: Discord checks the interactions address while the PATCH below runs, and /discord needs the key.
  await env.TABLE.put(KEY, JSON.stringify({ token, app_id: app.id, verify_key: app.verify_key, name: app.name }));
  const warnings = [];
  const patch = {
    description: 'Your Hexmarch table: posts and reads your campaign channel for your Hexmarch apps. Runs from your own table server.',
    interactions_endpoint_url: origin + '/discord',
    flags: (app.flags & (PRESENCE_LIMITED | MEMBERS_LIMITED | MESSAGE_CONTENT_LIMITED)) | MESSAGE_CONTENT_LIMITED
  };
  if (!app.icon) patch.icon = ICON;
  const p = await call(token, 'PATCH', '/applications/@me', patch, f);
  if (p.status !== 200) warnings.push('Discord would not update the application (' + p.status + '): ' + said(p.text) + '. Turn on Message Content Intent on the Bot page by hand.');
  // Discord tells /discord/events when someone adds the bot to a server, so it can say hello there. Its own call, so
  // a refusal here doesn't undo the settings above.
  const ev = await call(token, 'PATCH', '/applications/@me', { event_webhooks_url: origin + '/discord/events', event_webhooks_status: 2, event_webhooks_types: ['APPLICATION_AUTHORIZED'] }, f);
  if (ev.status !== 200) warnings.push("Discord would not send this server its 'added to a server' events (" + ev.status + '), so the bot will only say hello in servers it is already in.');
  const bot = await call(token, 'GET', '/users/@me', null, f);
  if (bot.status === 200 && !bot.json.avatar) {
    const a = await call(token, 'PATCH', '/users/@me', { avatar: ICON }, f);
    if (a.status !== 200) warnings.push("Discord would not set the bot's picture (" + a.status + '); it can wait.');
  }
  // Already in servers (a bot made earlier): say hello there now, so the referee sees both ends working.
  const g = await call(token, 'GET', '/users/@me/guilds', null, f);
  const greeted = [];
  if (g.status === 200) for (const guild of g.json.slice(0, 5)) if (await hello(token, guild.id, null, f)) greeted.push(guild.name);
  return { ok: true, name: app.name, app_id: app.id, invite: inviteLink(app.id), warnings, greeted };
}

// The bot's first words in a server: in its system channel (where Discord announces new members), or else the first
// text channel that lets it post. True if it posted.
export const HELLO = '⬢ Hexmarch is connected. This bot now works for your Hexmarch table: your apps can read this server\'s channels and make webhooks in them.';
export async function hello(token, guildId, systemChannel, f = fetch) {
  if (!ID.test(guildId || '')) return false;
  const tried = [];
  if (ID.test(systemChannel || '')) tried.push(systemChannel);
  else {
    const c = await call(token, 'GET', '/guilds/' + guildId + '/channels', null, f);
    if (c.status === 200) {
      const g = await call(token, 'GET', '/guilds/' + guildId, null, f);
      if (g.status === 200 && ID.test(g.json.system_channel_id || '')) tried.push(g.json.system_channel_id);
      for (const ch of c.json.filter((x) => x.type === 0).sort((a, b) => a.position - b.position)) if (!tried.includes(ch.id)) tried.push(ch.id);
    }
  }
  for (const id of tried.slice(0, 5)) {
    const r = await call(token, 'POST', '/channels/' + id + '/messages', { content: HELLO, allowed_mentions: { parse: [] } }, f);
    if (r.status === 200) return true;
  }
  return false;
}

// Discord's webhook events (/discord/events), signed like interactions. Answered at once with 204; the hello is
// posted after, through waitUntil.
export async function events(request, env, ctx, f = fetch) {
  const d = await stored(env);
  const sig = request.headers.get('X-Signature-Ed25519') || '';
  const ts = request.headers.get('X-Signature-Timestamp') || '';
  const body = await request.text();
  if (!d || !d.verify_key || !(await signed(d.verify_key, sig, ts, body))) return new Response('bad signature', { status: 401 });
  const e = JSON.parse(body);
  const ev = e.event || {};
  if (e.type === 1 && ev.type === 'APPLICATION_AUTHORIZED' && ev.data && ev.data.guild) {
    const job = hello(d.token, ev.data.guild.id, ev.data.guild.system_channel_id, f);
    if (ctx && ctx.waitUntil) ctx.waitUntil(job);
    else await job;
  }
  return new Response(null, { status: 204 });
}

// For the setup page and the apps: is a bot set up, and which servers is it in?
export async function discordStatus(env, f = fetch) {
  const d = await stored(env);
  if (!d) return { ready: false };
  const g = await call(d.token, 'GET', '/users/@me/guilds', null, f);
  if (g.status === 401) return { ready: false, name: d.name, error: 'Discord refused the kept token: paste a new one' };
  const guilds = g.status === 200 ? g.json.map((x) => ({ id: x.id, name: x.name })) : [];
  return { ready: guilds.length > 0, name: d.name, app_id: d.app_id, invite: inviteLink(d.app_id), guilds };
}

export async function discordForget(env) {
  await env.TABLE.delete(KEY);
  return { ok: true };
}

// The text channels the bot can see, server by server, for a channel picker.
export async function discordChannels(q, env, f = fetch) {
  const d = await stored(env);
  if (!d) throw new Error('no Discord bot on this table server yet: open its setup page');
  const g = await call(d.token, 'GET', '/users/@me/guilds', null, f);
  if (g.status !== 200) throw new Error('Discord said ' + g.status + ' listing servers');
  const channels = [];
  for (const guild of g.json) {
    const c = await call(d.token, 'GET', '/guilds/' + guild.id + '/channels', null, f);
    if (c.status !== 200) continue;
    for (const ch of c.json) if (ch.type === 0 || ch.type === 5) channels.push({ guild: guild.id, guild_name: guild.name, id: ch.id, name: ch.name, position: ch.position });
  }
  channels.sort((a, b) => (a.guild_name === b.guild_name ? a.position - b.position : a.guild_name < b.guild_name ? -1 : 1));
  return { ok: true, channels: channels.map(({ position, ...c }) => c) };
}

// {channel, name?}: a webhook in that channel, for the campaign or a party to post to.
export async function discordWebhook(q, env, f = fetch) {
  const d = await stored(env);
  if (!d) throw new Error('no Discord bot on this table server yet: open its setup page');
  if (!ID.test(q.channel || '')) throw new Error('which channel?');
  const name = typeof q.name === 'string' && q.name.trim() ? q.name.trim().slice(0, 80) : 'Hexmarch';
  const r = await call(d.token, 'POST', '/channels/' + q.channel + '/webhooks', { name }, f);
  if (r.status === 403) throw new Error(refused(r.text, q.channel).replace('View Channel and Read Message History', 'Manage Webhooks') + '. Invite the bot again with the setup page\'s link, which asks for Manage Webhooks');
  if (r.status !== 200) throw new Error('Discord said ' + r.status + ' making a webhook: ' + said(r.text));
  return { ok: true, url: r.json.url || 'https://discord.com/api/webhooks/' + r.json.id + '/' + r.json.token };
}

// Discord's calls to /discord (slash commands and buttons, later). Every one is signed with the application's key;
// unsigned or wrongly signed calls get 401, which is also what Discord's own check expects to see.
export async function interactions(request, env) {
  const d = await stored(env);
  const sig = request.headers.get('X-Signature-Ed25519') || '';
  const ts = request.headers.get('X-Signature-Timestamp') || '';
  const body = await request.text();
  if (!d || !d.verify_key || !(await signed(d.verify_key, sig, ts, body))) return new Response('bad signature', { status: 401 });
  const i = JSON.parse(body);
  const reply = (o) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
  if (i.type === 1) return reply({ type: 1 });
  return reply({ type: 4, data: { content: "Hexmarch doesn't answer commands yet.", flags: 64 } });
}

export async function signed(publicKey, sig, ts, body) {
  if (!/^[0-9a-f]{64}$/i.test(publicKey) || !/^[0-9a-f]{128}$/i.test(sig) || !ts) return false;
  try {
    const key = await crypto.subtle.importKey('raw', hex(publicKey), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, hex(sig), new TextEncoder().encode(ts + body));
  } catch {
    return false;
  }
}

function hex(s) {
  return Uint8Array.from(s.match(/../g), (b) => parseInt(b, 16));
}

// {token?, channels: [{id, after?}]} -> {ok, posts: [{id, channel_id, content, attachments}]}
// With "after", every message since that one (up to 1000 a channel); without it, the latest 100.
export async function messages(q, env, f = fetch) {
  if (typeof q.token !== 'string' || !q.token) q = { ...q, token: ((await stored(env)) || {}).token };
  if (typeof q.token !== 'string' || q.token.split('.').length !== 3) throw new Error('no bot token');
  const posts = [];
  for (const c of Array.isArray(q.channels) ? q.channels : []) {
    if (!c || !ID.test(c.id)) continue;
    let after = ID.test(c.after || '') ? c.after : '';
    for (let page = 0; page < 10; page++) {
      const url = API + '/channels/' + c.id + '/messages?limit=100' + (after ? '&after=' + after : '');
      const res = await f(url, { headers: { Authorization: 'Bot ' + q.token, 'User-Agent': AGENT } });
      const body = await res.text();
      if (res.status === 401) throw new Error('Discord refused the bot token');
      if (res.status === 403) throw new Error(refused(body, c.id));
      if (res.status !== 200) throw new Error('Discord said ' + res.status + ' for channel ' + c.id + ': ' + said(body));
      const list = JSON.parse(body);
      for (const m of list) {
        posts.push({
          id: m.id,
          channel_id: m.channel_id,
          content: m.content || '',
          attachments: (m.attachments || []).map((a) => ({ url: a.url, filename: a.filename, content_type: a.content_type }))
        });
        if (!after || newer(m.id, after)) after = m.id;
      }
      if (list.length < 100 || !c.after) break;
    }
  }
  return { ok: true, posts };
}

// A 403 is Discord's own refusal (JSON with a code: 50001 Missing Access, 50013 Missing Permissions) or a block in
// front of Discord (an HTML page). Say which.
function refused(body, id) {
  try {
    const j = JSON.parse(body);
    if (j.code === 50001) return "the bot can't see channel " + id + ' (Discord 50001 Missing Access: is the bot in that server, with View Channel?)';
    if (j.code === 50013) return 'the bot lacks a permission in channel ' + id + ' (Discord 50013: View Channel and Read Message History)';
    return 'Discord refused channel ' + id + ': ' + (j.message || body.slice(0, 200)) + (j.code ? ' (code ' + j.code + ')' : '');
  } catch {
    return 'something in front of Discord blocked the request (403, not from Discord itself): ' + said(body);
  }
}

function said(body) {
  return body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

// Discord ids grow with time; compared as text so they never lose digits.
export function newer(a, b) {
  return a.length !== b.length ? a.length > b.length : a > b;
}
