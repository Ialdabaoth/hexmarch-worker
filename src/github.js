// The GitHub adapter (Heph 2026-12-09, option A): the referee's own GitHub App, made in one click through GitHub's
// manifest flow, lives here. Its long-lived private key never leaves this Worker; Scribe asks for a publish key
// that GitHub itself expires within the hour, scoped to the one campaign repo and to file contents only.
//
//   1. Setup page: "Create my GitHub App" posts a prefilled manifest to GitHub (github-start makes it).
//   2. GitHub sends the referee back to /github/created?code=&state=; the Worker trades the code for the app's
//      id and key, keeps them, and sends the referee on to pick which repos the app may write to.
//   3. GitHub sends them back to /github/installed; the setup page shows GitHub done.
//   4. Scribe: github-token {repo} -> {token, expires_at}. github-repos lists the repos the app may write to.
const API = 'https://api.github.com';
const KEY = 'github';
const STATE = 'github-state:';
const HEADERS = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'hexmarch-table' };
const REPO = /^[A-Za-z0-9-]+\/(?!\.\.?$)[\w.-]+$/;

// What the setup page shows: nothing yet, an app without repos, or an app with repos.
export async function githubStatus(env) {
  const app = await stored(env);
  if (!app) return { ready: false };
  return { ready: !!app.installation, slug: app.slug, owner: app.owner, html_url: app.html_url, install_url: installUrl(app) };
}

// The manifest the setup page posts to GitHub, and the one-use state that brings the referee back.
export async function githubStart(env, origin) {
  const state = random(16);
  await env.TABLE.put(STATE + state, '1', { expirationTtl: 3600 });
  const manifest = {
    name: 'Hexmarch table ' + random(3),
    url: origin + '/',
    description: "Publishes your Hexmarch campaign from Scribe. Runs from your own table server (" + origin + '); it can only change files in the repos you pick.',
    redirect_url: origin + '/github/created',
    setup_url: origin + '/github/installed',
    setup_on_update: true,
    public: false,
    hook_attributes: { url: origin + '/github/hook', active: false },
    default_permissions: { contents: 'write', metadata: 'read' },
    default_events: []
  };
  return { ok: true, state, manifest, action: 'https://github.com/settings/apps/new?state=' + state };
}

// GitHub's redirect after "Create GitHub App". The state proves the referee's own setup page started it.
export async function githubCreated(env, url, f = fetch) {
  const code = url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || '';
  if (!/^[\w-]{4,}$/.test(state) || !(await env.TABLE.get(STATE + state))) return back(url, 'github-error', 'that GitHub link was not started from this server, or is over an hour old: start again');
  await env.TABLE.delete(STATE + state);
  if (!/^[\w-]{4,}$/.test(code)) return back(url, 'github-error', 'GitHub sent no code');
  const res = await f(API + '/app-manifests/' + code + '/conversions', { method: 'POST', headers: HEADERS });
  if (res.status !== 201) return back(url, 'github-error', 'GitHub refused to finish making the app (' + res.status + '): start again');
  const app = await res.json();
  await env.TABLE.put(KEY, JSON.stringify({ id: app.id, client_id: app.client_id, slug: app.slug, owner: app.owner && app.owner.login, html_url: app.html_url, pem: app.pem }));
  return Response.redirect(installUrl(app), 303);
}

// GitHub's redirect after the referee picks repos for the app.
export async function githubInstalled(env, url, f = fetch) {
  const app = await stored(env);
  if (!app) return back(url, 'github-error', 'no GitHub App on this server yet');
  // Ask GitHub rather than trust the link: the installation must belong to this app.
  const id = await installationId(app, f);
  if (!id) return back(url, 'github-error', "the app isn't installed on any repo yet");
  await env.TABLE.put(KEY, JSON.stringify({ ...app, installation: id }));
  return back(url, 'github', 'ready');
}

// Scribe's 1-hour publish key: file contents of one repo, nothing else.
export async function githubToken(q, env, f = fetch) {
  if (typeof q.repo !== 'string' || !REPO.test(q.repo)) throw new Error('which repo? ("owner/name")');
  const app = await stored(env);
  if (!app) throw new Error('no GitHub App on this table server yet: open its setup page');
  const jwt = await appJwt(app);
  const res = await f(API + '/repos/' + q.repo + '/installation', { headers: { ...HEADERS, Authorization: 'Bearer ' + jwt } });
  if (res.status === 404) return { ok: false, error: 'your GitHub App may not write to ' + q.repo + ' yet: tick it on the app page', install_url: installUrl(app) };
  if (res.status !== 200) throw new Error('GitHub said ' + res.status + ' looking for ' + q.repo);
  const inst = await res.json();
  const name = q.repo.split('/')[1];
  const t = await f(API + '/app/installations/' + inst.id + '/access_tokens', {
    method: 'POST',
    headers: { ...HEADERS, Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
    body: JSON.stringify({ repositories: [name], permissions: { contents: 'write' } })
  });
  if (t.status !== 201) throw new Error('GitHub refused a publish key (' + t.status + ')');
  const tok = await t.json();
  return { ok: true, token: tok.token, expires_at: tok.expires_at, repo: q.repo };
}

// The repos the referee ticked for the app, for Scribe's picker.
export async function githubRepos(q, env, f = fetch) {
  const app = await stored(env);
  if (!app) throw new Error('no GitHub App on this table server yet: open its setup page');
  const jwt = await appJwt(app);
  const id = await installationId(app, f, jwt);
  if (!id) return { ok: true, repos: [], install_url: installUrl(app) };
  const t = await f(API + '/app/installations/' + id + '/access_tokens', {
    method: 'POST',
    headers: { ...HEADERS, Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
    body: JSON.stringify({ permissions: { metadata: 'read' } })
  });
  if (t.status !== 201) throw new Error('GitHub refused a key to list repos (' + t.status + ')');
  const { token } = await t.json();
  const r = await f(API + '/installation/repositories?per_page=100', { headers: { ...HEADERS, Authorization: 'token ' + token } });
  if (r.status !== 200) throw new Error('GitHub said ' + r.status + ' listing repos');
  const list = (await r.json()).repositories || [];
  return { ok: true, repos: list.map((x) => ({ full_name: x.full_name, private: x.private, pages: !!x.has_pages })), install_url: installUrl(app) };
}

async function installationId(app, f, jwt) {
  const res = await f(API + '/app/installations', { headers: { ...HEADERS, Authorization: 'Bearer ' + (jwt || (await appJwt(app))) } });
  if (res.status !== 200) return 0;
  const list = await res.json();
  return (list[0] && list[0].id) || 0;
}

async function stored(env) {
  const raw = await env.TABLE.get(KEY);
  return raw ? JSON.parse(raw) : null;
}

function installUrl(app) {
  return 'https://github.com/apps/' + app.slug + '/installations/new';
}

function back(url, key, value) {
  return Response.redirect(url.origin + '/#' + key + '=' + encodeURIComponent(value), 303);
}

function random(bytes) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// The app's own short key (a JWT, 10 minutes at most), signed with its private key, to ask GitHub for the rest.
export async function appJwt(app, now = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(app.client_id || app.id) }));
  const key = await crypto.subtle.importKey('pkcs8', pkcs8(app.pem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(header + '.' + body));
  return header + '.' + body + '.' + b64url(new Uint8Array(sig));
}

function b64url(v) {
  const s = typeof v === 'string' ? btoa(unescape(encodeURIComponent(v))) : btoa(String.fromCharCode(...v));
  return s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// GitHub hands out the key as PKCS#1 ("BEGIN RSA PRIVATE KEY"); browser crypto only reads PKCS#8, which is the same
// key wrapped in a small header saying "this is RSA".
export function pkcs8(pem) {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  if (/BEGIN PRIVATE KEY/.test(pem)) return der.buffer;
  const rsaAlgorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const inner = [0x02, 0x01, 0x00, ...rsaAlgorithm, 0x04, ...len(der.length), ...der];
  return new Uint8Array([0x30, ...len(inner.length), ...inner]).buffer;
}

function len(n) {
  if (n < 0x80) return [n];
  const out = [];
  for (; n > 0; n >>= 8) out.unshift(n & 0xff);
  return [0x80 | out.length, ...out];
}
