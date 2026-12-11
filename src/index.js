// Hexmarch table server (hexmarch-table/1), a Cloudflare Worker the referee runs under their own free account.
// CC BY 4.0, E9 / Materia Mundi by Heph (Bakagaijin Productions).
//
// It is the referee's hub: the Hexmarch apps ask it for what a web page can't do by itself. Each service is an
// adapter (Discord today; GitHub, stream overlays and Twitch later), and every call from the referee's apps carries
// the app secret this Worker handed out when it was claimed.
//
// Routes:
//   GET  /      the setup page (claims the Worker on the first visit)
//   GET  /api   status, for anyone: {ok, format, version, claimed}
//   GET  /c/<campaign>/<file>   a published campaign's files, for players' apps (files.js)
//   GET  /github/created, /github/installed   where GitHub sends the referee back while making their GitHub App
//   POST /discord   Discord's signed calls (its check of the interactions address; commands and buttons later)
//   POST /discord/events   Discord's signed webhook events: the bot added to a server says hello there
//   POST /api   the apps' calls: {action, secret, ...} as plain text, so browsers send it without a CORS preflight.
//               Open: status, claim. With the secret: check, rotate, messages (the Discord backlog),
//               publish (a campaign's files, kept here for players), github-start, github-token (Scribe's 1-hour publish key), github-repos,
//               discord-setup, discord-forget, discord-channels, discord-webhook.
import { claim, checkReset, isClaimed, rotate, verify } from './claim.js';
import { discordChannels, discordForget, discordSetup, discordStatus, discordWebhook, events, interactions, messages } from './discord.js';
import { publish, serveFile } from './files.js';
import { githubCreated, githubInstalled, githubRepos, githubStart, githubStatus, githubToken } from './github.js';
import { setupPage } from './page.js';
import { sharedFetch } from './shared.js';
import { FORMAT, VERSION } from './version.js';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };

// Actions anyone may call, and actions that need the app secret.
const OPEN = { status, claim: (q, env, req) => claim(env, req) };
const OWNER = {
  check: async (q, env) => ({ ok: true, github: await githubStatus(env), discord: await discordStatus(env) }),
  rotate: (q, env) => rotate(env),
  messages: (q, env) => messages(q, env),
  publish: (q, env) => publish(q, env),
  'discord-setup': (q, env, req) => discordSetup(q, env, new URL(req.url).origin),
  'discord-forget': (q, env) => discordForget(env),
  'discord-channels': (q, env) => discordChannels(q, env),
  'discord-webhook': (q, env) => discordWebhook(q, env),
  'github-start': (q, env, req) => githubStart(env, new URL(req.url).origin),
  'github-token': (q, env) => githubToken(q, env),
  'github-repos': (q, env) => githubRepos(q, env)
};

export default {
  async fetch(request, env, ctx) {
    // The shared Hexmarch server (many tables in one Worker) has its own routes: shared.js.
    // Also by its address, so a build that deployed it with the ordinary config still runs it shared.
    if (env.SHARED === 'true' || new URL(request.url).hostname.startsWith('hexmarch-shared.')) return sharedFetch(request, env, ctx);
    const url = new URL(request.url);
    try {
      await checkReset(env);
      if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
      if (request.method === 'GET') {
        if (url.pathname === '/') return setupPage(env, url);
        if (url.pathname === '/github/created') return githubCreated(env, url);
        if (url.pathname === '/github/installed') return githubInstalled(env, url);
        if (url.pathname.startsWith('/c/')) return (await serveFile(env, url.pathname, CORS)) ?? json({ ok: false, error: 'not found' }, 404);
      }
      if (url.pathname === '/discord' && request.method === 'POST') return interactions(request, env);
      if (url.pathname === '/discord/events' && request.method === 'POST') return events(request, env, ctx);
      if (url.pathname === '/api') {
        if (request.method === 'GET') return json(await status({}, env));
        if (request.method === 'POST') return json(await api(request, env));
      }
      return json({ ok: false, error: 'not found' }, 404);
    } catch (err) {
      return json({ ok: false, error: String((err && err.message) || err) });
    }
  }
};

async function api(request, env) {
  let q;
  try {
    q = JSON.parse((await request.text()) || '{}');
  } catch {
    return { ok: false, error: 'the request was not JSON' };
  }
  if (!q || typeof q !== 'object') return { ok: false, error: 'the request was not JSON' };
  if (OPEN[q.action]) return OPEN[q.action](q, env, request);
  if (!OWNER[q.action]) return { ok: false, error: 'unknown action "' + q.action + '"' };
  if (!(await verify(env, q.secret))) return { ok: false, error: 'wrong app secret', auth: false };
  return OWNER[q.action](q, env, request);
}

async function status(q, env) {
  return { ok: true, format: FORMAT, version: VERSION, claimed: await isClaimed(env) };
}

function json(o, code = 200) {
  return new Response(JSON.stringify(o), { status: code, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
