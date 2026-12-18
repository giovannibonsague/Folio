import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handle } from '../src/index.js';
import { hashPassword } from '../src/accounts.js';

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
  const map = new Map(), pending = new Map();
  // Multipart uploads; like R2, every part but the last must be at least 5 MiB and the same size.
  const upload = (key, uploadId) => ({
    uploadId,
    uploadPart: async (n, data) => { const p = pending.get(uploadId) || []; p[n - 1] = new Uint8Array(data); pending.set(uploadId, p); return { partNumber: n, etag: 'e' + n }; },
    complete: async parts => {
      const p = pending.get(uploadId);
      if (p.slice(0, -1).some(x => x.length < 5 * 1024 * 1024 || x.length !== p[0].length)) throw new Error('bad part sizes');
      const all = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let o = 0;
      for (const x of p) { all.set(x, o); o += x.length; }
      map.set(key, all); pending.delete(uploadId); return {};
    },
    abort: async () => { pending.delete(uploadId); },
  });
  return {
    map,
    put: async (k, v) => { map.set(k, new Uint8Array(await new Response(v).arrayBuffer())); },
    get: async (k, o) => { const v = map.get(k); if (!v) return null; const r = o?.range; return { body: r ? v.slice(r.offset, r.offset + r.length) : v }; },
    delete: async k => { for (const x of [].concat(k)) map.delete(x); },
    head: async k => (map.has(k) ? { size: map.get(k).length } : null),
    createMultipartUpload: async k => upload(k, crypto.randomUUID()),
    resumeMultipartUpload: (k, id) => upload(k, id),
    list: async ({ prefix }) => ({ objects: [...map.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })), truncated: false }),
  };
}
export async function setup(overrides = {}) {
  const env = { DB: makeD1(), ALLOWED_ORIGINS: 'https://site.test', OPENAI_API_KEY: 'test', FILES: makeR2(), MODEL: 'm', ...overrides };
  const model = { calls: [], reply: null };
  const outside = { handler: null }; // tests set this to answer Firebase calls
  const fetcher = async (url, init) => {
    if (outside.handler) { const r = await outside.handler(String(url), init); if (r) return r; }
    const body = JSON.parse(init.body); model.calls.push(body);
    if (model.reply === 'fail') return new Response('no', { status: 500 });
    const name = body.response_format?.json_schema.name;
    const wantN = /Write (\d+) flashcards/.exec(body.messages[0].content)?.[1];
    const content = (model.unique && name === 'flashcards' ? JSON.stringify({ cards: Array.from({ length: +wantN }, () => ({ front: 'U' + (model.n = (model.n || 0) + 1), back: 'A' })) }) : null) ?? model.reply ?? (name === 'flashcards' ? JSON.stringify({ cards: [1, 2, 3].map(i => ({ front: 'Q' + i, back: 'A' + i })) })
      : name === 'quiz' ? JSON.stringify({ questions: [0, 1, 2, 3, 0].map((c, i) => ({ question: 'Q' + i, options: ['a', 'b', 'c', 'd'], correctIndex: c, explanation: 'e' })) })
      : body.messages[1].content.includes('Question:') ? 'It is so [Page 2] [Page 99].' : '## TL;DR\nOne. Two.\n## Key concepts\n- **Thing**\n## Definitions and formulas\n- E = mc^2');
    return Response.json({ choices: [{ message: { content } }] });
  };
  // Signs a user in directly: an account (password "secret1") and a session token.
  const pw = await hashPassword('secret1');
  async function token(sub, { expired = false } = {}) {
    env.DB.sql.prepare('INSERT OR IGNORE INTO accounts (user_id, email, name, pw_hash, pw_salt, pw_iter, created_at) VALUES (?, ?, ?, ?, ?, ?, 0)')
      .run(sub, `${sub}@test.dev`, sub, pw.pw_hash, pw.pw_salt, pw.pw_iter);
    const t = 'tok_' + sub + '_' + Math.random().toString(36).slice(2);
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))).toString('hex');
    env.DB.sql.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash, sub, expired ? Date.now() - 1 : Date.now() + 86400000);
    return t;
  }
  async function call(path, { user = 'alice', method, body, auth, origin = 'https://site.test', raw, range, ip } = {}) {
    const headers = { origin, authorization: auth ?? `Bearer ${await token(user)}` };
    if (raw) headers['content-length'] = String(raw.length);
    if (range) headers.range = range;
    if (ip) headers['cf-connecting-ip'] = ip;
    const res = await handle(new Request('https://api.test' + path, { method: method || (body || raw ? (raw ? 'PUT' : 'POST') : 'GET'), headers, body: raw ?? (body && JSON.stringify(body)) }), env, fetcher);
    const isJson = (res.headers.get('content-type') || '').includes('json');
    return { status: res.status, body: res.status === 204 ? null : isJson ? await res.json() : new Uint8Array(await res.arrayBuffer()), headers: res.headers };
  }
  const setTier = async (user, tier) => { await call('/api/ai/usage', { user }); env.DB.sql.prepare('UPDATE users SET tier=? WHERE user_id=?').run(tier, user); };
  const clearRate = () => env.DB.sql.exec('DELETE FROM rate_windows');
  return { env, model, call, token, setTier, clearRate, outside };
}
