// Cloudflare's builds run this as the deploy command (package.json "deploy"; the Deploy to Cloudflare page fills it
// in). It deploys with Wrangler, then makes sure the workers.dev address is switched on through Cloudflare's API
// (Heph 2026-12-11: the dashboard showed workers.dev "Disabled" with no Visit button after the first deploy), and
// prints the server's address where the build log ends.
import { spawn } from 'node:child_process';

// The shared Hexmarch server is this same repository deployed under the name hexmarch-shared: Cloudflare's builds
// say which Worker they deploy (WRANGLER_CI_OVERRIDE_NAME), so that one gets the shared config by itself.
const args = process.argv.slice(2);
if (process.env.WRANGLER_CI_OVERRIDE_NAME === 'hexmarch-shared' && !args.includes('-c')) args.push('-c', 'wrangler.shared.jsonc');
const out = [];
const code = await new Promise((done) => {
  const p = spawn('npx', ['wrangler', 'deploy', ...args], { stdio: ['inherit', 'pipe', 'inherit'] });
  p.stdout.on('data', (b) => (process.stdout.write(b), out.push(String(b))));
  p.on('close', done);
});
if (code !== 0) process.exit(code ?? 1);

const url = /https:\/\/([a-z0-9-]+)\.([a-z0-9-]+)\.workers\.dev/i.exec(out.join(''));
const token = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (url && token && account) {
  try {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${url[1]}/subdomain`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, previews_enabled: false })
    });
    const j = await r.json().catch(() => ({}));
    console.log(j.success ? 'workers.dev address switched on.' : `Could not switch workers.dev on through the API (${r.status}); it may already be on.`);
  } catch (e) {
    console.log(`Could not reach Cloudflare's API: ${e.message}`);
  }
}
console.log('\n================================================================');
console.log(url ? `Your Hexmarch table server: ${url[0]}\nOpen it from the device you play on: the first visit claims it.` : 'Deployed. Open your Worker\'s workers.dev address to claim it.');
console.log('================================================================\n');
