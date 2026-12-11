// The setup page the referee sees at the Worker's own address. On the first visit it claims the Worker for this
// browser; after that it shows the Worker's address and app secret, with a way back to the app that sent them here.

// An app may ask to get the secret back (?return=<its address>) only if it lives under APPS, or on this computer.
export function allowedReturn(env, value) {
  if (!value) return '';
  let u;
  try {
    u = new URL(value);
  } catch {
    return '';
  }
  if (u.hash) return '';
  const apps = typeof env.APPS === 'string' && env.APPS ? env.APPS : 'https://ialdabaoth.github.io/Hexmarch/';
  const local = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  return u.href.startsWith(apps) || local ? u.href : '';
}

export function setupPage(env, url) {
  const back = allowedReturn(env, url.searchParams.get('return'));
  const apps = typeof env.APPS === 'string' && env.APPS ? env.APPS : 'https://ialdabaoth.github.io/Hexmarch/';
  // Hexmarch itself (the apps' front page) holds the table server (Heph 2026-12-11: "Hexmarch is your table").
  const scribe = new URL('./', apps.endsWith('/') ? apps : apps + '/').href;
  const html = PAGE.replace('__BACK__', JSON.stringify(back).replace(/</g, '\\u003c')).replace('__SCRIBE__', JSON.stringify(scribe).replace(/</g, '\\u003c'));
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action https://github.com; frame-ancestors 'none'"
    }
  });
}

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>⬢ Hexmarch table server</title>
<style>
  :root { color-scheme: light dark; --ok: #2e7d32; --warn: #b26a00; --bad: #c62828; --muted: #777; }
  body { font: 16px/1.45 system-ui, sans-serif; max-width: 40rem; margin: 2rem auto; padding: 0 1rem; }
  h1 { font-size: 1.4rem; margin-bottom: .2rem; }
  .sub { color: var(--muted); margin-top: 0; }
  ol { list-style: none; padding: 0; }
  li { display: flex; gap: .6rem; align-items: baseline; padding: .55rem 0; border-bottom: 1px solid #8884; }
  ol.steps { list-style: decimal; padding-left: 1.4rem; } ol.steps li { display: list-item; border: 0; padding: .3rem 0; }
  #dc-name { color: var(--muted); }
  li button, li a.button { margin-left: auto; font-size: .9rem; padding: .2rem .6rem; }
  li .mark { width: 1.2rem; text-align: center; }
  li.done .mark { color: var(--ok); } li.todo { color: var(--muted); } li button, li a.button { color: CanvasText; } li.bad .mark { color: var(--bad); }
  #status { padding: .6rem .8rem; border-radius: 6px; background: #8882; margin: 1rem 0; }
  #status.bad { background: #c6282822; } #status.ok { background: #2e7d3222; }
  .row { display: flex; gap: .4rem; margin: .4rem 0; }
  .row input { flex: 1; font: 14px ui-monospace, monospace; padding: .35rem; }
  button, a.button { font: inherit; padding: .4rem .8rem; border-radius: 6px; border: 1px solid #8888; background: #8881; color: inherit; cursor: pointer; text-decoration: none; }
  a.button.primary { background: #3558c7; color: #fff; border-color: #3558c7; }
  [hidden] { display: none !important; }
  footer { margin-top: 2rem; color: var(--muted); font-size: .85rem; }
</style>
</head>
<body>
<h1>⬢ Hexmarch table server</h1>
<p class="sub" title="This Worker runs under your own Cloudflare account. It does for your Hexmarch apps what a web page can't do by itself, such as reading your Discord channel's backlog. Nobody else runs it or can see it.">Your own server for your Hexmarch table.</p>

<div id="status" role="status">Checking…</div>

<ol>
  <li id="row-claim" class="todo"><span class="mark">○</span><span title="The first browser to open this page gets the app secret. Your Hexmarch apps send it with every request, so nobody else can use this server.">Claimed by this browser</span></li>
  <li id="row-github" class="todo"><span class="mark">○</span><span title="A GitHub App of your own, so Scribe publishes your campaign without you pasting a key. Its key stays on this server; Scribe gets keys that die within the hour and can only change files in the repos you pick.">GitHub</span>
    <button id="gh-create" hidden title="Opens GitHub with the app already filled in. Press Create GitHub App there, then pick your campaign repo.">Create my GitHub App</button>
    <a id="gh-install" class="button" hidden target="_self" title="Pick which repos your GitHub App may write to: your campaign repo, at least">Pick repos</a>
    <a id="gh-app" hidden title="Your GitHub App's own page on GitHub"></a></li>
  <li id="row-discord" class="todo"><span class="mark">○</span><span title="Your own Discord bot, so your apps can read your campaign channel and make its webhooks. Discord has no link that makes a bot for you, so this is the one step by hand; this server does the rest.">Discord</span>
    <span id="dc-name"></span>
    <button id="dc-again" hidden title="Paste a bot token again, for a new bot or after Reset Token. Setting up again also repeats the application settings and says hello in the bot's servers.">New token</button>
    <a id="dc-invite" class="button" hidden target="_blank" rel="noopener" title="Discord's own page: pick your server and press Authorize. The link already asks for what the bot needs: see channels, read their history, post, and make webhooks. You need Manage Server there.">Add to your server</a></li>
</ol>
<section id="dc-setup" hidden>
  <ol class="steps">
    <li>Open the <a href="https://discord.com/developers/applications" target="_blank" rel="noopener">Discord Developer Portal</a> and press <b title="Top right. Name it after your table, for example Kells Table; your players see this name.">New Application</b>. Name it, tick the box, press Create.</li>
    <li>In the menu on the left pick <b>Bot</b>, press <b title="Discord may ask for your password or a two-factor code. It shows the token only once; if you lose it, reset it again.">Reset Token</b>, then <b>Copy</b>.</li>
    <li>Paste it here. This server keeps it; it never goes back to your devices.
      <div class="row"><input id="dc-token" type="password" placeholder="the bot's token" autocomplete="off" aria-label="Bot token"><button id="dc-save" title="This server checks the token with Discord, then sets your application up: description, picture, the Message Content switch and its interactions address.">Set up</button></div></li>
  </ol>
</section>

<section id="keys" hidden>
  <label title="Your apps call this address. Scribe fills it in for you when you go back to it.">Server address</label>
  <div class="row"><input id="addr" readonly><button data-copy="addr" title="Copy the server address">Copy</button></div>
  <label title="The app secret your Hexmarch apps send with every request. Keep it to yourself: anyone holding it can use this server as you.">App secret</label>
  <div class="row"><input id="secret" type="password" readonly><button id="show" title="Show or hide the app secret">Show</button><button data-copy="secret" title="Copy the app secret">Copy</button></div>
  <div class="row">
    <a id="back" class="button primary" hidden title="Go back to the app that sent you here, carrying the server address and app secret">Back to the app</a>
    <button id="rotate" title="Make a new app secret. The old one stops working at once, so every app of yours needs the new one. Use it if you think someone else has the secret.">New secret</button>
  </div>
</section>

<footer>hexmarch-table/1 · <span id="version"></span> · CC BY 4.0, E9 / Materia Mundi by Heph (Bakagaijin Productions)</footer>

<script>
const BACK = __BACK__;
const SCRIBE = __SCRIBE__;
const KEY = 'hexmarch-table-secret';
const $ = (id) => document.getElementById(id);

function say(text, kind) {
  const s = $('status');
  s.textContent = text;
  s.className = kind || '';
}

async function call(body) {
  const res = await fetch('/api', { method: 'POST', body: JSON.stringify(body) });
  return res.json();
}

function github(gh) {
  if (!gh) return;
  const row = $('row-github');
  $('gh-create').hidden = !!gh.slug;
  $('gh-install').hidden = !gh.slug;
  if (gh.install_url) $('gh-install').href = gh.install_url;
  if (gh.slug) {
    const a = $('gh-app');
    a.href = gh.html_url || 'https://github.com/apps/' + gh.slug;
    a.textContent = gh.slug;
    a.hidden = false;
  }
  row.className = gh.ready ? 'done' : 'todo';
  row.querySelector('.mark').textContent = gh.ready ? '✓' : '○';
}

function discord(dc) {
  if (!dc) return;
  const row = $('row-discord');
  $('dc-setup').hidden = !!dc.app_id;
  $('dc-again').hidden = !dc.app_id;
  $('dc-name').textContent = dc.name ? dc.name + (dc.guilds && dc.guilds.length ? ' · in ' + dc.guilds.map((g) => g.name).join(', ') : '') : '';
  const inv = $('dc-invite');
  inv.hidden = !dc.invite;
  if (dc.invite) inv.href = dc.invite;
  if (dc.ready) inv.textContent = 'Add to another server';
  row.className = dc.ready ? 'done' : dc.error ? 'bad' : 'todo';
  row.querySelector('.mark').textContent = dc.ready ? '✓' : dc.error ? '✗' : '○';
  if (dc.error) $('dc-setup').hidden = false;
}

async function setUpDiscord() {
  const token = $('dc-token').value.trim();
  if (!token) return say('Paste the bot token first.', 'bad');
  say('Setting up your Discord application…');
  const r = await call({ action: 'discord-setup', secret: localStorage.getItem(KEY), token });
  if (!r.ok) return say('Discord: ' + r.error, 'bad');
  $('dc-token').value = '';
  discord({ app_id: r.app_id, name: r.name, invite: r.invite });
  const hi = r.greeted && r.greeted.length ? 'It said hello in ' + r.greeted.join(', ') + '. ' : '';
  say((r.warnings.length ? r.warnings.join(' ') + ' ' : 'Your bot ' + r.name + ' is set up. ') + hi + 'Press Add to your server, pick your server and Authorize: the bot says hello there when it arrives. Then come back to this page.', r.warnings.length ? '' : 'ok');
}

// GitHub wants the app's manifest as a form post, so the page builds one and sends it.
async function createGithubApp() {
  const r = await call({ action: 'github-start', secret: localStorage.getItem(KEY) });
  if (!r.ok) return say(r.error, 'bad');
  const form = document.createElement('form');
  form.method = 'post';
  form.action = r.action;
  const input = document.createElement('input');
  input.type = 'hidden';
  input.name = 'manifest';
  input.value = JSON.stringify(r.manifest);
  form.appendChild(input);
  document.body.appendChild(form);
  form.submit();
}

function claimed(secret) {
  localStorage.setItem(KEY, secret);
  const row = $('row-claim');
  row.className = 'done';
  row.querySelector('.mark').textContent = '✓';
  $('addr').value = location.origin;
  $('secret').value = secret;
  $('keys').hidden = false;
  // Back to the app that sent the referee here, or (opened from Cloudflare's Visit button) on to Hexmarch.
  const a = $('back');
  a.href = (BACK || SCRIBE) + '#table=' + encodeURIComponent(location.origin) + '&secret=' + encodeURIComponent(secret);
  a.textContent = BACK ? 'Back to the app' : 'Open Hexmarch';
  a.hidden = false;
}

async function start() {
  const hash = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);
  const st = await (await fetch('/api')).json();
  $('version').textContent = 'version ' + st.version;
  const mine = localStorage.getItem(KEY);
  if (!st.claimed) {
    const r = await call({ action: 'claim' });
    if (!r.ok) return say(r.error, 'bad');
    claimed(r.secret);
    github({ ready: false });
    discord({ ready: false });
    // Straight on to the app (Heph 2026-12-11: as close to one button as Cloudflare allows): the referee only
    // has to arrive here; the address and secret travel in the link's # part, which never reaches a server.
    say('This server is yours now. Taking you to ' + (BACK ? 'the app' : 'Hexmarch') + '…', 'ok');
    setTimeout(() => location.assign($('back').href), 1500);
    return;
  }
  if (mine) {
    const r = await call({ action: 'check', secret: mine });
    if (r.ok) {
      claimed(mine);
      github(r.github);
      discord(r.discord);
      if (hash.get('github-error')) return say('GitHub: ' + hash.get('github-error'), 'bad');
      if (hash.get('github') === 'ready') return say('Your GitHub App is ready. Scribe can now publish to the repos you picked.', 'ok');
      return say('This server is yours, and this browser holds its app secret.', 'ok');
    }
  }
  const row = $('row-claim');
  row.className = 'bad';
  row.querySelector('.mark').textContent = '✗';
  say('This server was already claimed by another browser. If that was you, use the secret you saved there. Otherwise: Cloudflare dashboard › this Worker › Settings › Variables and Secrets › add a variable RESET with any new value › Deploy, then open this page again.', 'bad');
}

document.addEventListener('click', async (e) => {
  const copy = e.target.dataset && e.target.dataset.copy;
  if (copy) {
    await navigator.clipboard.writeText($(copy).value);
    say('Copied.', 'ok');
  }
  if (e.target.id === 'dc-again') {
    $('dc-setup').hidden = false;
    return $('dc-token').focus();
  }
  if (e.target.id === 'dc-save') return setUpDiscord().catch((err) => say(err.message, 'bad'));
  if (e.target.id === 'gh-create') return createGithubApp().catch((err) => say(err.message, 'bad'));
  if (e.target.id === 'show') {
    const s = $('secret');
    s.type = s.type === 'password' ? 'text' : 'password';
    e.target.textContent = s.type === 'password' ? 'Show' : 'Hide';
  }
  if (e.target.id === 'rotate') {
    if (!e.target.dataset.armed) {
      e.target.dataset.armed = '1';
      e.target.textContent = 'Tap again to make a new secret';
      return;
    }
    const r = await call({ action: 'rotate', secret: localStorage.getItem(KEY) });
    delete e.target.dataset.armed;
    e.target.textContent = 'New secret';
    if (!r.ok) return say(r.error, 'bad');
    claimed(r.secret);
    say('New app secret made. The old one no longer works: give this one to your apps.', 'ok');
  }
});

start().catch((err) => say('Could not reach this server: ' + err.message, 'bad'));

// Back from Discord's or GitHub's page: look again.
addEventListener('focus', async () => {
  const mine = localStorage.getItem(KEY);
  if (!mine || $('keys').hidden) return;
  const r = await call({ action: 'check', secret: mine }).catch(() => null);
  if (r && r.ok) {
    github(r.github);
    discord(r.discord);
  }
});
</script>
</body>
</html>
`;
