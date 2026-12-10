import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handle } from '../src/index.js';
import { resetKeyCache } from '../src/auth.js';

// Minimal stand-in for Cloudflare D1, backed by real SQLite.
export function makeD1() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const prepare = q => {
    let args = [];
    const s = {
      bind: (...a) => { args = a; return s; },
      first: async () => sql.prepare(q).get(...args) ?? null,
      all: async () => ({ results: sql.prepare(q).all(...args) }),
      run: async () => ({ meta: { changes: Number(sql.prepare(q).run(...args).changes) } }),
    };
    return s;
  };
  return { prepare, batch: async list => Promise.all(list.map(s => s.run())), sql };
}

// Minimal stand-in for an R2 bucket.
export function makeR2() {
  const map = new Map();
  return {
    map,
    put: async (k, v) => { map.set(k, new Uint8Array(await new Response(v).arrayBuffer())); },
    get: async (k, o) => { const v = map.get(k); if (!v) return null; const r = o?.range; return { body: r ? v.slice(r.offset, r.offset + r.length) : v }; },
    delete: async k => { for (const x of [].concat(k)) map.delete(x); },
    list: async ({ prefix }) => ({ objects: [...map.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })), truncated: false }),
  };
}
const b64 = v => Buffer.from(v).toString('base64url');
export async function setup(overrides = {}) {
  resetKeyCache();
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
  const env = { DB: makeD1(), FIREBASE_PROJECT_ID: 'proj', ALLOWED_ORIGINS: 'https://site.test', OPENAI_API_KEY: 'test', FILES: makeR2(), MODEL: 'm', ...overrides };
  const model = { calls: [], reply: null };
  const fetcher = async (url, init) => {
    if (String(url).includes('securetoken')) return Response.json({ keys: [jwk] });
    const body = JSON.parse(init.body); model.calls.push(body);
    if (model.reply === 'fail') return new Response('no', { status: 500 });
    const name = body.response_format?.json_schema.name;
    const wantN = /Write (\d+) flashcards/.exec(body.messages[0].content)?.[1];
    const content = (model.unique && name === 'flashcards' ? JSON.stringify({ cards: Array.from({ length: +wantN }, () => ({ front: 'U' + (model.n = (model.n || 0) + 1), back: 'A' })) }) : null) ?? model.reply ?? (name === 'flashcards' ? JSON.stringify({ cards: [1, 2, 3].map(i => ({ front: 'Q' + i, back: 'A' + i })) })
      : name === 'quiz' ? JSON.stringify({ questions: [0, 1, 2, 3, 0].map((c, i) => ({ question: 'Q' + i, options: ['a', 'b', 'c', 'd'], correctIndex: c, explanation: 'e' })) })
      : body.messages[1].content.includes('Question:') ? 'It is so [Page 2] [Page 99].' : '## TL;DR\nOne. Two.\n## Key concepts\n- **Thing**\n## Definitions and formulas\n- E = mc^2');
    return Response.json({ choices: [{ message: { content } }] });
  };
  async function token(sub, claims = {}) {
    const now = Math.floor(Date.now() / 1000);
    const data = b64(JSON.stringify({ alg: 'RS256', kid: 'k1' })) + '.' + b64(JSON.stringify({ sub, aud: 'proj', iss: 'https://securetoken.google.com/proj', iat: now - 5, exp: now + 3600, ...claims }));
    return data + '.' + b64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(data))));
  }
  async function call(path, { user = 'alice', method, body, auth, origin = 'https://site.test', raw, range } = {}) {
    const headers = { origin, authorization: auth ?? `Bearer ${await token(user)}` };
    if (raw) headers['content-length'] = String(raw.length);
    if (range) headers.range = range;
    const res = await handle(new Request('https://api.test' + path, { method: method || (body || raw ? (raw ? 'PUT' : 'POST') : 'GET'), headers, body: raw ?? (body && JSON.stringify(body)) }), env, fetcher);
    const isJson = (res.headers.get('content-type') || '').includes('json');
    return { status: res.status, body: res.status === 204 ? null : isJson ? await res.json() : new Uint8Array(await res.arrayBuffer()), headers: res.headers };
  }
  const setTier = async (user, tier) => { await call('/api/ai/usage', { user }); env.DB.sql.prepare('UPDATE users SET tier=? WHERE user_id=?').run(tier, user); };
  const clearRate = () => env.DB.sql.exec('DELETE FROM rate_windows');
  return { env, model, call, token, setTier, clearRate };
}
