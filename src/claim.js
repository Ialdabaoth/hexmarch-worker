// Claiming the Worker. A freshly deployed Worker is on the public internet, so the first browser to open its setup
// page gets a random app secret and every later claim is refused. The referee's apps send that secret with each
// call. Ways out if something goes wrong:
//   - "New secret" on the setup page (or the apps' rotate call): the old secret stops working at once.
//   - Lost the secret, or someone else claimed it: in the Cloudflare dashboard, open this Worker > Settings >
//     Variables and Secrets, add a variable RESET with any new value, and Deploy. The Worker can then be claimed
//     again. Use a different value each time you need another reset.
const SECRET = 'secret';
const RESET = 'reset';

export async function isClaimed(env) {
  return !!(await env.TABLE.get(SECRET));
}

// A RESET value the Worker hasn't seen yet opens it for a new claim.
export async function checkReset(env) {
  const want = typeof env.RESET === 'string' ? env.RESET.trim() : '';
  if (!want) return;
  if ((await env.TABLE.get(RESET)) === want) return;
  await env.TABLE.delete(SECRET);
  await env.TABLE.put(RESET, want);
}

export async function claim(env) {
  if (await isClaimed(env)) {
    return { ok: false, error: 'this table server is already claimed. If it is yours and you lost the secret, set a RESET variable in the Cloudflare dashboard (see the setup page)', claimed: true };
  }
  const secret = randomSecret();
  await env.TABLE.put(SECRET, secret);
  return { ok: true, secret };
}

export async function rotate(env) {
  const secret = randomSecret();
  await env.TABLE.put(SECRET, secret);
  return { ok: true, secret };
}

export async function verify(env, given) {
  if (typeof given !== 'string' || !given) return false;
  const stored = await env.TABLE.get(SECRET);
  if (!stored) return false;
  // Compare digests so the time taken says nothing about the secret.
  const [a, b] = await Promise.all([digest(given), digest(stored)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function randomSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return 'hxt_' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function digest(s) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}
