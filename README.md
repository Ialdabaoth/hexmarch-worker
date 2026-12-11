# ⬢ Hexmarch table server

Your own small server for your [Hexmarch](https://ialdabaoth.github.io/Hexmarch/) table, running as a Cloudflare Worker under **your own free Cloudflare account**. It does for your Hexmarch apps what a web page can't do by itself. Nobody else runs it, and nobody else can use it.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Ialdabaoth/hexmarch-worker)

## Setting it up

1. Press **Deploy to Cloudflare** above (Hexmarch's front page links here too). Sign in to Cloudflare or make a free account. The first time, it says **Connect a Git account to continue**: press **Connect**, pick **GitHub**, and install Cloudflare's app on your GitHub account (Install & Authorize), so Cloudflare can copy this template into a new repository of yours. Back on the deploy page, keep the suggested name and press **Deploy**. Cloudflare makes the repository, creates the storage the server needs, and runs it.
2. Open your Worker's address (`https://hexmarch-table.<you>.workers.dev`). **The first browser to open it claims it**: it gets the app secret, and every later claim is refused. Open it straight away, from the device you use Hexmarch on.
3. Press **Open Hexmarch** (or **Back to the app**, if an app sent you): it hands the address and app secret to your Hexmarch apps on this device. Nothing to copy.

### If something goes wrong

- **Deploying again says the KV namespace "already exists":** deleting a Worker leaves its storage behind. For a fresh server, delete the old one under **Storage & Databases › Workers KV** first (it holds the old secret and keys); picking it instead keeps the old server's claim.
- **The address says "There is nothing here yet" or doesn't open:** Cloudflare may have left its workers.dev address switched off. In the Cloudflare dashboard open **Workers & Pages**, pick this Worker, then **Settings › Domains & Routes**, and press **Enable** beside **workers.dev**.
- **Someone else might have the secret:** press **New secret** on the setup page. The old one stops working at once.
- **The page says "already claimed" and it wasn't you, or you lost the secret:** in the Cloudflare dashboard, open this Worker › Settings › Variables and Secrets, add a variable `RESET` with any new value, and Deploy. Open the setup page again to claim it. Use a different value for each later reset.

## What it does today

| Service | What | Since |
| --- | --- | --- |
| Discord | **Paste your bot's token once** on the setup page (Discord has no link that makes a bot, so making the application and pressing Reset Token is the one step by hand). The server keeps the token and sets the application up: description, picture, the Message Content switch, and its interactions address. It then gives you an **Add to your server** link that already asks for the right permissions (see channels, read history, post, manage webhooks), lists the channels the bot sees, and makes webhooks for your campaign and parties. The bot says hello when it arrives in a server (Discord tells the server through its webhook events), and in the servers it is already in when you set it up, so you can see both ends working. It also reads the campaign channel's backlog, so the Companion catches up on what was posted while it was closed. | 0.1.0 |
| Hosting | **Your campaign's files live here.** Hexmarch publishes `campaign.json` and `snapshot.json` to this server, and players' apps read them from `https://<your worker>/c/<campaign>/campaign.json`. No GitHub account or repository needed. | 0.2.0 |
| GitHub (optional) | For a campaign kept in a GitHub repository instead, as shared or multi-referee tables may want: **Create my GitHub App** on the setup page makes a GitHub App of your own in one click (GitHub's form comes prefilled; press Create, then pick your campaign repo). Its key stays on this server. Hexmarch asks for a publish key when it publishes: GitHub expires it within the hour, and it can only change files in that one repo. | 0.1.0 |

Coming, in order: slash commands and roll buttons; a stream overlay page; Twitch.

## For the apps: `hexmarch-table/1`

`GET /api` answers anyone with `{ok, format, version, claimed}`. Everything else is a `POST /api` with a plain-text JSON body (so browsers send it without a CORS preflight):

| Action | Needs `secret` | Body | Answer |
| --- | --- | --- | --- |
| `status` | no | | `{ok, format, version, claimed}` |
| `claim` | no | | `{ok, secret}` the first time, then `{ok: false}` |
| `check` | yes | | `{ok: true}`, or `{ok: false, auth: false}` for a wrong secret |
| `rotate` | yes | | `{ok, secret}`: the new secret |
| `messages` | yes | `{token?, channels: [{id, after?}]}` (the kept bot token when none is sent) | `{ok, posts: [{id, channel_id, content, attachments}]}`, oldest first per channel |
| `github-start` | yes | | `{ok, action, manifest}`: post `manifest` as a form field to `action` (the setup page does this) |
| `github-token` | yes | `{repo: "owner/name"}` | `{ok, token, expires_at, repo}`; or `{ok: false, install_url}` if the app may not write there yet |
| `github-repos` | yes | | `{ok, repos: [{full_name, private, pages}], install_url}` |

| `discord-setup` | yes | `{token}` | `{ok, name, app_id, invite, warnings}` |
| `discord-forget` | yes | | `{ok}`: the kept bot token is deleted |
| `discord-channels` | yes | | `{ok, channels: [{guild, guild_name, id, name}]}` |
| `discord-webhook` | yes | `{channel, name?}` | `{ok, url}`: a new webhook in that channel |

`check` also answers `github: {ready, slug, html_url, install_url}` and `discord: {ready, name, app_id, invite, guilds}`. `POST /discord` is the application's interactions address: it answers Discord's signed check and refuses anything unsigned. `POST /discord/events` takes Discord's signed webhook events (`APPLICATION_AUTHORIZED`: the bot posts its hello). GitHub sends the referee back to `/github/created` and `/github/installed` while the app is made.

An app may send the referee to `/?return=<its address>`; if the address is under `APPS` (in `wrangler.jsonc`) or on `localhost`, the setup page offers **Back to the app**, which opens `<address>#table=<server address>&secret=<app secret>`.

## Developing

```sh
npm install
npm test          # node's own test runner, no Cloudflare account needed
npx wrangler dev  # the Worker and its setup page on http://localhost:8787
```

## Licence

The bot's picture is the Hexmarch Launcher icon (`icons/png/launcher-512.png` in Ialdabaoth/Hexmarch), CC BY 4.0.

CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Credit: "E9 / Materia Mundi by Heph (Bakagaijin Productions), CC BY 4.0".
