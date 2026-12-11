// Campaign hosting (Heph 2026-12-11: "having the worker distribute to the players feels ideal"): the referee's apps
// publish a campaign's files here, and players' apps read them back from this Worker's address, so a referee needs
// no GitHub account or repository. Files live in the Worker's KV store (free plan: 1,000 writes and 100,000 reads a
// day, 1 GB in all), one entry per file: "file:<campaign>/<name>".
//
//   POST /api {action: 'publish', secret, campaign, files: {name: data}}   referee's apps only
//   GET  /c/<campaign>/<name>                                              anyone (players' apps)

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const FILES = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.json$/;
const MAX = 20 * 1024 * 1024; // KV holds up to 25 MiB a value
const key = (campaign, name) => `file:${campaign}/${name}`;

export async function publish(q, env) {
  const campaign = String(q.campaign ?? '');
  if (!NAME.test(campaign) || campaign.includes('..')) return { ok: false, error: 'that campaign id will not work as an address' };
  const files = q.files && typeof q.files === 'object' && !Array.isArray(q.files) ? Object.entries(q.files) : [];
  if (!files.length) return { ok: false, error: 'no files to publish' };
  if (files.length > 20) return { ok: false, error: 'at most 20 files at a time' };
  const out = [];
  for (const [name, data] of files) {
    if (!FILES.test(name)) return { ok: false, error: `"${name}" is not a file name this server keeps` };
    const text = typeof data === 'string' ? data : JSON.stringify(data, null, 1) + '\n';
    if (text.length > MAX) return { ok: false, error: `${name} is larger than 20 MB` };
    out.push([name, text]);
  }
  // snapshot.json first, campaign.json (the pointer players open) last, so a player never finds a pointer to
  // files that are not there yet.
  out.sort((a, b) => (a[0] === 'campaign.json') - (b[0] === 'campaign.json'));
  for (const [name, text] of out) await env.TABLE.put(key(campaign, name), text);
  return { ok: true, files: out.map(([name]) => `/c/${campaign}/${name}`) };
}

export async function serveFile(env, path, cors) {
  const m = /^\/c\/([^/]+)\/([^/]+)$/.exec(path);
  if (!m) return null;
  const campaign = decodeURIComponent(m[1]), name = decodeURIComponent(m[2]);
  if (!NAME.test(campaign) || campaign.includes('..') || !FILES.test(name)) return null;
  const text = await env.TABLE.get(key(campaign, name));
  if (text === null) return null;
  // no-cache: players see a new publish on their next look (KV itself may take up to a minute to spread)
  return new Response(text, { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' } });
}
