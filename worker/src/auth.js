/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Verifies Firebase ID tokens without any SDK.
import { ApiError } from './util.js';

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let cache = { keys: [], expires: 0 };

const fromB64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const jsonPart = s => JSON.parse(new TextDecoder().decode(fromB64(s)));

async function getKeys(fetcher, force) {
  if (!force && Date.now() < cache.expires) return cache.keys;
  const res = await fetcher(JWKS_URL);
  if (!res.ok) throw new ApiError(503, 'auth_unavailable', 'Sign-in could not be checked. Try again shortly.');
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') || '')?.[1] || 3600);
  cache = { keys: (await res.json()).keys, expires: Date.now() + maxAge * 1000 };
  return cache.keys;
}
export function resetKeyCache() { cache = { keys: [], expires: 0 }; }

export async function verifyUser(request, env, fetcher = fetch) {
  const fail = () => new ApiError(401, 'unauthorized', 'Please sign in again.');
  const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') || '')?.[1];
  if (!token) throw fail();
  let header, claims, signature, signed;
  try {
    const [h, p, s] = token.split('.');
    header = jsonPart(h); claims = jsonPart(p); signature = fromB64(s);
    signed = new TextEncoder().encode(`${h}.${p}`);
  } catch { throw fail(); }
  if (header.alg !== 'RS256') throw fail();
  let jwk = (await getKeys(fetcher)).find(k => k.kid === header.kid);
  if (!jwk) jwk = (await getKeys(fetcher, true)).find(k => k.kid === header.kid);
  if (!jwk) throw fail();
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signed))) throw fail();
  const now = Math.floor(Date.now() / 1000), project = env.FIREBASE_PROJECT_ID;
  if (claims.aud !== project || claims.iss !== `https://securetoken.google.com/${project}` ||
      !(claims.exp > now) || !(claims.iat <= now + 60) || typeof claims.sub !== 'string' || !claims.sub) throw fail();
  return claims.sub;
}
