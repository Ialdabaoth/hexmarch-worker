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
  const html = PAGE.replace('__BACK__', JSON.stringify(back).replace(/</g, '\\u003c'));
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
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
  li .mark { width: 1.2rem; text-align: center; }
  li.done .mark { color: var(--ok); } li.todo { color: var(--muted); } li.bad .mark { color: var(--bad); }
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
  <li class="todo"><span class="mark">○</span><span title="Coming next: a GitHub App of your own, so Scribe can publish without you pasting a key.">GitHub</span></li>
  <li class="todo"><span class="mark">○</span><span title="Coming after GitHub: paste your Discord bot's token once and this server sets up the rest.">Discord</span></li>
</ol>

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

function claimed(secret) {
  localStorage.setItem(KEY, secret);
  const row = $('row-claim');
  row.className = 'done';
  row.querySelector('.mark').textContent = '✓';
  $('addr').value = location.origin;
  $('secret').value = secret;
  $('keys').hidden = false;
  if (BACK) {
    const a = $('back');
    a.href = BACK + '#table=' + encodeURIComponent(location.origin) + '&secret=' + encodeURIComponent(secret);
    a.hidden = false;
  }
}

async function start() {
  const st = await (await fetch('/api')).json();
  $('version').textContent = 'version ' + st.version;
  const mine = localStorage.getItem(KEY);
  if (!st.claimed) {
    const r = await call({ action: 'claim' });
    if (!r.ok) return say(r.error, 'bad');
    claimed(r.secret);
    return say('This server is yours now. ' + (BACK ? 'Go back to the app to finish.' : 'Copy the address and app secret into your Hexmarch app.'), 'ok');
  }
  if (mine) {
    const r = await call({ action: 'check', secret: mine });
    if (r.ok) {
      claimed(mine);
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
</script>
</body>
</html>
`;
