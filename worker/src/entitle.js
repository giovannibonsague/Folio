/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Copies a paid plan's storage allowance into the Firebase database, where the
// security rules enforce it. Needs a service account secret; without one it does nothing.
const b64 = data => btoa(typeof data === 'string' ? data : String.fromCharCode(...new Uint8Array(data)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Limits are in stored characters: files are kept as base64, 4 characters per 3 bytes.
export const STORAGE_CHARS = { pro: 1431655768, ultra: 7158278828 };

async function accessToken(account, fetcher) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64(JSON.stringify({
    iss: account.client_email, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 600,
    scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',
  }))}`;
  const der = Uint8Array.from(atob(account.private_key.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body));
  const res = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${body}.${b64(signature)}` }).toString(),
  });
  if (!res.ok) throw new Error('Service account sign-in failed: ' + res.status);
  return (await res.json()).access_token;
}

export async function syncEntitlement(env, userId, tier, fetcher) {
  if (!env.FIREBASE_SERVICE_ACCOUNT || !env.FIREBASE_DB_URL) return false;
  const row = await env.DB.prepare('SELECT synced_tier FROM billing WHERE user_id = ?').bind(userId).first();
  if ((row?.synced_tier || 'free') === tier) return true;
  const token = await accessToken(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT), fetcher);
  const url = `${env.FIREBASE_DB_URL}/entitlements/${encodeURIComponent(userId)}.json`;
  const limit = STORAGE_CHARS[tier];
  const res = await fetcher(url, {
    method: limit ? 'PUT' : 'DELETE', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(limit ? { body: JSON.stringify({ limit, tier }) } : {}),
  });
  if (!res.ok) throw new Error('Could not store the plan allowance: ' + res.status);
  await env.DB.prepare('INSERT INTO billing (user_id, synced_tier) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET synced_tier = excluded.synced_tier')
    .bind(userId, tier).run();
  return true;
}
