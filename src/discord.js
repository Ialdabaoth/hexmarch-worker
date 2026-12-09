// The Discord adapter. Today: the backlog reader (moved in from Hexmarch #121). The Companion hears the campaign
// channel live only while it is open, and Discord refuses a web page's requests for older messages (no CORS), so
// the Companion asks this Worker for whatever was posted while it was closed.
//
// The bot token still comes with each request and is used for that one read, never stored. (A later step keeps the
// token here instead, so it leaves the referee's devices.)
const API = 'https://discord.com/api/v10';
const ID = /^\d{15,21}$/;
const AGENT = 'DiscordBot (https://ialdabaoth.github.io/Hexmarch/, 1)';

// {token, channels: [{id, after?}]} -> {ok, posts: [{id, channel_id, content, attachments}]}
// With "after", every message since that one (up to 1000 a channel); without it, the latest 100.
export async function messages(q, f = fetch) {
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
