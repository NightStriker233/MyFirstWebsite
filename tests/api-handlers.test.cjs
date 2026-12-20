'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const importLib = (name) => import(`../api/_lib/${name}`);

function makeRes() {
  const res = { statusCode: 200, headers: {}, body: undefined, ended: false };
  res.setHeader = (key, value) => { res.headers[key.toLowerCase()] = String(value); };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; res.ended = true; return res; };
  res.send = (body) => { res.body = body; res.ended = true; return res; };
  res.end = () => { res.ended = true; return res; };
  return res;
}

function postPool(overrides = {}) {
  const calls = [];
  const pool = {
    calls,
    async connect() {
      return {
        async query(sql, params) {
          calls.push({ sql, params });
          if (/^(CREATE TABLE|CREATE INDEX|ALTER TABLE)/i.test(sql.trim())) return { rows: [] };
          for (const [pattern, handler] of Object.entries(overrides)) {
            if (sql.includes(pattern)) return typeof handler === 'function' ? handler(params) : handler;
          }
          throw new Error('Unexpected SQL in fake pool: ' + sql);
        },
        release() {}
      };
    }
  };
  return pool;
}

const SITE_ORIGIN = 'https://www.nightstriker.top';
const SITE_HOST = 'www.nightstriker.top';
const VALID_SESSION_TOKEN = 'valid-session-token-1234567890abcdef';

function sameOriginHeaders(extra = {}) {
  return {
    origin: SITE_ORIGIN,
    host: SITE_HOST,
    'x-forwarded-proto': 'https',
    'x-forwarded-for': '10.0.0.1',
    ...extra
  };
}

function fakeSessions(validToken = VALID_SESSION_TOKEN) {
  const store = new Map([[validToken, { expiresAt: new Date('2026-12-31T00:00:00.000Z') }]]);
  return {
    store,
    async getSession(token) { return store.get(token) || null; },
    async destroySession(token) { store.delete(token); }
  };
}

test('posts: payload validation rejects non-string values instead of throwing', async () => {
  const { normalizePostPayload, parsePostId } = await importLib('posts-handler.js');
  assert.equal(normalizePostPayload({ title: 123, content: 'x' }).error, '请填写标题和内容');
  assert.equal(normalizePostPayload({ title: '  ', content: 'x' }).error, '请填写标题和内容');
  assert.equal(normalizePostPayload(null).error, '请填写标题和内容');
  const ok = normalizePostPayload({ title: '  hi  ', content: ' body ', tags: 7 });
  assert.deepEqual(ok.value, { title: 'hi', content: 'body', tags: '' });
  assert.equal(parsePostId('1abc'), null);
  assert.equal(parsePostId('0'), null);
  assert.equal(parsePostId('42'), 42);
});

test('posts: writes require a valid same-origin session; GET stays public', async () => {
  const { createPostsHandler } = await importLib('posts-handler.js');
  const pool = postPool({
    'FROM posts ORDER BY created_at DESC LIMIT 50': { rows: [{ id: 1, title: 'hello' }] },
    'INSERT INTO posts': (params) => ({ rows: [{ id: 2, title: params[0], content: params[1], tags: params[2], created_at: 'now' }] })
  });
  const sessions = fakeSessions();
  const handler = createPostsHandler({ pool, sessions });

  const listRes = makeRes();
  await handler({ method: 'GET', query: {}, headers: {} }, listRes);
  assert.equal(listRes.statusCode, 200);
  assert.equal(listRes.body.posts[0].title, 'hello');
  assert.equal(listRes.headers['access-control-allow-origin'], undefined, 'public wildcard CORS should be gone');

  // 旧的密码字段不再能直接写文章（即使值完全正确）。
  const legacy = makeRes();
  await handler({ method: 'POST', headers: sameOriginHeaders(), body: { title: 't', content: 'c', password: 'strong-password' } }, legacy);
  assert.equal(legacy.statusCode, 401);
  assert.equal(legacy.body.error, '请先登录');

  // 有 Cookie 但来源不是同源，拒绝。
  const missingOrigin = makeRes();
  await handler({ method: 'POST', headers: { cookie: 'nx_admin_session=' + VALID_SESSION_TOKEN }, body: { title: 't', content: 'c' } }, missingOrigin);
  assert.equal(missingOrigin.statusCode, 403);
  assert.equal(missingOrigin.body.error, '请求来源不合法');

  const evilOrigin = makeRes();
  await handler({ method: 'POST', headers: sameOriginHeaders({ origin: 'https://evil.example', cookie: 'nx_admin_session=' + VALID_SESSION_TOKEN }), body: { title: 't', content: 'c' } }, evilOrigin);
  assert.equal(evilOrigin.statusCode, 403);

  const wrongToken = makeRes();
  await handler({ method: 'POST', headers: sameOriginHeaders({ cookie: 'nx_admin_session=not-a-real-token-1234567890abcdef' }), body: { title: 't', content: 'c' } }, wrongToken);
  assert.equal(wrongToken.statusCode, 401);

  const created = makeRes();
  await handler({
    method: 'POST',
    headers: sameOriginHeaders({ cookie: 'nx_admin_session=' + VALID_SESSION_TOKEN }),
    body: { title: 't', content: 'c', tags: 'OI' }
  }, created);
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.post.id, 2);
});

test('posts: invalid payload types return 400 rather than 500', async () => {
  const { createPostsHandler } = await importLib('posts-handler.js');
  const pool = postPool({});
  const handler = createPostsHandler({ pool, sessions: fakeSessions() });
  for (const method of ['POST', 'PUT']) {
    const res = makeRes();
    await handler({ method, headers: sameOriginHeaders({ cookie: 'nx_admin_session=' + VALID_SESSION_TOKEN }), body: { id: 1, title: 123, content: ['x'] } }, res);
    assert.equal(res.statusCode, 400);
  }
});

function memorySessions(clock) {
  const store = new Map();
  return {
    store,
    async createSession(ttlMs) {
      const token = crypto.randomBytes(32).toString('base64url');
      const expiresAt = new Date(clock.now + ttlMs);
      store.set(token, { expiresAt, ttlMs });
      return { token, expiresAt };
    },
    async getSession(token) {
      const session = store.get(token);
      if (!session) return null;
      if (session.expiresAt.getTime() <= clock.now) { store.delete(token); return null; }
      return { expiresAt: session.expiresAt };
    },
    async destroySession(token) { store.delete(token); }
  };
}

test('auth: login creates an HttpOnly cookie session, GET checks it, logout revokes it', async () => {
  const { createAuthHandler } = await importLib('auth-handler.js');
  const clock = { now: 1_800_000_000_000 };
  const sessions = memorySessions(clock);
  const handler = createAuthHandler({ sessions, env: { BLOG_PASSWORD: 'strong-password' } });

  const initial = makeRes();
  await handler({ method: 'GET', headers: {} }, initial);
  assert.equal(initial.statusCode, 200);
  assert.deepEqual(initial.body, { authenticated: false });
  assert.equal(initial.headers['cache-control'], 'no-store');

  const crossSite = makeRes();
  await handler({ method: 'POST', headers: { host: SITE_HOST, 'x-forwarded-proto': 'https', origin: 'https://evil.example' }, body: { action: 'login', password: 'strong-password' } }, crossSite);
  assert.equal(crossSite.statusCode, 403);

  const login = makeRes();
  await handler({ method: 'POST', headers: sameOriginHeaders(), body: { action: 'login', password: 'strong-password', remember: true } }, login);
  assert.equal(login.statusCode, 200);
  const setCookie = login.headers['set-cookie'];
  assert.match(setCookie, /^nx_admin_session=[A-Za-z0-9_-]{43};/);
  for (const attr of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=604800']) {
    assert.ok(setCookie.includes(attr), 'cookie should include ' + attr);
  }
  const token = setCookie.split(';')[0].split('=')[1];
  assert.ok(sessions.store.has(token));
  assert.equal(sessions.store.get(token).ttlMs, 7 * 24 * 60 * 60 * 1000);
  assert.equal(login.body.authenticated, true);

  const check = makeRes();
  await handler({ method: 'GET', headers: { cookie: 'theme=paper; nx_admin_session=' + token } }, check);
  assert.equal(check.statusCode, 200);
  assert.equal(check.body.authenticated, true);
  assert.equal(check.body.expiresAt, new Date(clock.now + 7 * 24 * 60 * 60 * 1000).toISOString());

  const logout = makeRes();
  await handler({ method: 'POST', headers: sameOriginHeaders({ cookie: 'nx_admin_session=' + token }), body: { action: 'logout' } }, logout);
  assert.equal(logout.statusCode, 200);
  assert.ok(logout.headers['set-cookie'].includes('Max-Age=0'));
  assert.ok(logout.headers['set-cookie'].includes('Expires=Thu, 01 Jan 1970 00:00:00 GMT'));
  assert.equal(sessions.store.has(token), false);

  const afterLogout = makeRes();
  await handler({ method: 'GET', headers: { cookie: 'nx_admin_session=' + token } }, afterLogout);
  assert.equal(afterLogout.body.authenticated, false);
});

test('auth: non-remembered login uses a browser-session cookie with a 12 hour server TTL', async () => {
  const { createAuthHandler } = await importLib('auth-handler.js');
  const clock = { now: 1_800_000_000_000 };
  const sessions = memorySessions(clock);
  const handler = createAuthHandler({ sessions, env: { BLOG_PASSWORD: 'strong-password' } });
  const res = makeRes();
  await handler({ method: 'POST', headers: sameOriginHeaders(), body: { action: 'login', password: 'strong-password', remember: false } }, res);
  assert.equal(res.statusCode, 200);
  const setCookie = res.headers['set-cookie'];
  assert.ok(!setCookie.includes('Max-Age='), 'non-remembered login must not persist a Max-Age cookie');
  const token = setCookie.split(';')[0].split('=')[1];
  assert.equal(sessions.store.get(token).ttlMs, 12 * 60 * 60 * 1000);
});

test('auth: wrong password is rate limited and a successful login resets the counter', async () => {
  const { createAuthHandler } = await importLib('auth-handler.js');
  const { createRateLimiter } = await importLib('rate-limit.js');
  let time = 1_000_000;
  const limiter = createRateLimiter({ maxFailures: 2, windowMs: 60_000, now: () => time });
  const clock = { now: 1_800_000_000_000 };
  const sessions = memorySessions(clock);
  const handler = createAuthHandler({ sessions, env: { BLOG_PASSWORD: 'strong-password' }, limiter });
  const headers = sameOriginHeaders({ 'x-forwarded-for': '10.0.0.2' });

  for (let i = 0; i < 2; i++) {
    const res = makeRes();
    await handler({ method: 'POST', headers, body: { action: 'login', password: 'wrong' } }, res);
    assert.equal(res.statusCode, 401);
  }
  const blocked = makeRes();
  await handler({ method: 'POST', headers, body: { action: 'login', password: 'strong-password' } }, blocked);
  assert.equal(blocked.statusCode, 429);
  assert.ok(Number(blocked.headers['retry-after']) >= 1);

  time += 60_001;
  const ok = makeRes();
  await handler({ method: 'POST', headers, body: { action: 'login', password: 'strong-password' } }, ok);
  assert.equal(ok.statusCode, 200);

  const wrongAgain = makeRes();
  await handler({ method: 'POST', headers, body: { action: 'login', password: 'wrong' } }, wrongAgain);
  assert.equal(wrongAgain.statusCode, 401, 'successful login should reset consecutive failures');
});

test('auth: missing BLOG_PASSWORD fails closed and unknown actions are rejected', async () => {
  const { createAuthHandler } = await importLib('auth-handler.js');
  const clock = { now: 1_800_000_000_000 };
  const sessions = memorySessions(clock);
  const handler = createAuthHandler({ sessions, env: {} });
  const missingConfig = makeRes();
  await handler({ method: 'POST', headers: sameOriginHeaders(), body: { action: 'login', password: 'anything' } }, missingConfig);
  assert.equal(missingConfig.statusCode, 503);
  assert.equal(sessions.store.size, 0);

  const unknown = makeRes();
  await handler({ method: 'POST', headers: sameOriginHeaders(), body: { action: 'nope' } }, unknown);
  assert.equal(unknown.statusCode, 400);
});

test('sessions: tokens are stored hashed in the database, expire and can be revoked', async () => {
  const {
    createSessionStore, hashSessionToken, buildSessionCookie, buildClearSessionCookie,
    isSameOriginRequest, SESSION_COOKIE
  } = await importLib('sessions.js');
  assert.equal(SESSION_COOKIE, 'nx_admin_session');
  let nowVal = 1_800_000_000_000;
  const rows = new Map();
  let schemaCalls = 0;
  const pool = {
    async connect() {
      return {
        async query(sql, params = []) {
          const s = sql.trim().replace(/\s+/g, ' ');
          if (/^CREATE TABLE/i.test(s)) { schemaCalls++; return { rows: [] }; }
          if (/^CREATE INDEX/i.test(s)) return { rows: [] };
          if (/^DELETE FROM admin_sessions WHERE expires_at <= \$1/i.test(s)) {
            const cutoff = new Date(params[0]).getTime();
            for (const [key, value] of rows) if (new Date(value.expires_at).getTime() <= cutoff) rows.delete(key);
            return { rows: [] };
          }
          if (/^INSERT INTO admin_sessions/i.test(s)) { rows.set(params[0], { expires_at: params[1] }); return { rows: [] }; }
          if (/^SELECT expires_at FROM admin_sessions WHERE token_hash = \$1/i.test(s)) {
            const row = rows.get(params[0]);
            return { rows: row ? [{ expires_at: row.expires_at }] : [] };
          }
          if (/^DELETE FROM admin_sessions WHERE token_hash = \$1/i.test(s)) { rows.delete(params[0]); return { rows: [] }; }
          throw new Error('Unexpected session SQL: ' + s);
        },
        release() {}
      };
    }
  };
  const store = createSessionStore({ pool, now: () => nowVal });
  const { token, expiresAt } = await store.createSession(60_000);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(rows.has(token), false, 'raw token must never be stored');
  assert.equal(rows.has(hashSessionToken(token)), true, 'stored key should be the SHA-256 token hash');
  assert.equal(expiresAt.getTime(), nowVal + 60_000);
  assert.equal(schemaCalls, 1, 'schema setup should be cached per store instance');

  const found = await store.getSession(token);
  assert.equal(found.expiresAt.getTime(), nowVal + 60_000);
  assert.equal(await store.getSession('x'.repeat(43)), null);

  nowVal += 60_001;
  assert.equal(await store.getSession(token), null);
  assert.equal(rows.size, 0, 'expired session row should be deleted');

  const second = await store.createSession(10_000);
  await store.destroySession(second.token);
  assert.equal(await store.getSession(second.token), null);
  assert.equal(schemaCalls, 1);

  const cookie = buildSessionCookie('abc', { secure: true, maxAgeSeconds: 604800 });
  assert.equal(cookie, 'nx_admin_session=abc; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age=604800');
  assert.ok(!buildSessionCookie('abc', { secure: false }).includes('Max-Age='));
  assert.ok(!buildSessionCookie('abc', { secure: false }).includes('Secure'));
  const cleared = buildClearSessionCookie({ secure: true });
  assert.ok(cleared.includes('Max-Age=0') && cleared.includes('Secure') && cleared.includes('HttpOnly'));

  const goodReq = { headers: { origin: SITE_ORIGIN, host: SITE_HOST, 'x-forwarded-proto': 'https' } };
  assert.equal(isSameOriginRequest(goodReq), true);
  assert.equal(isSameOriginRequest({ headers: { origin: 'https://evil.example', host: SITE_HOST } }), false);
  assert.equal(isSameOriginRequest({ headers: { host: SITE_HOST } }), false);
  assert.equal(isSameOriginRequest({ headers: { origin: 'http://www.nightstriker.top', host: SITE_HOST, 'x-forwarded-proto': 'https' } }), false);
});

function createFakeClipsPool(initialRows = [], nowValue = 1_800_000_000_000) {
  const rows = new Map();
  for (const row of initialRows) rows.set(row.code, { view_count: 0, created_at: new Date(nowValue).toISOString(), ...row });
  let nextId = 1;
  const locks = new Map();
  const log = [];
  const pool = {
    rows,
    log,
    async acquire(key) {
      while (locks.has(key)) await locks.get(key).promise;
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      locks.set(key, { promise, resolve });
    },
    release(key) {
      const lock = locks.get(key);
      if (lock) { locks.delete(key); lock.resolve(); }
    },
    async connect() {
      let held = null;
      return {
        async query(sql, params = []) {
          const s = sql.trim().replace(/\s+/g, ' ');
          log.push(s);
          if (/^CREATE TABLE/i.test(s)) return { rows: [] };
          if (s === 'BEGIN') return { rows: [] };
          if (s === 'COMMIT' || s === 'ROLLBACK') {
            if (held) { pool.release(held); held = null; }
            return { rows: [] };
          }
          if (/SELECT .* FROM clips WHERE code = \$1 FOR UPDATE/i.test(s)) {
            const code = params[0];
            await pool.acquire(code);
            held = code;
            const row = rows.get(code);
            return { rows: row ? [{ ...row }] : [] };
          }
          if (/^DELETE FROM clips WHERE id = \$1/i.test(s)) {
            let deleted = null;
            for (const [code, row] of rows) {
              if (row.id === params[0]) { deleted = { id: row.id }; rows.delete(code); break; }
            }
            return { rows: deleted ? [deleted] : [] };
          }
          if (/^UPDATE clips SET view_count = view_count \+ 1 WHERE id = \$1/i.test(s)) {
            for (const row of rows.values()) if (row.id === params[0]) { row.view_count += 1; return { rows: [{ id: row.id }] }; }
            return { rows: [] };
          }
          if (/^INSERT INTO clips/i.test(s)) {
            const [code, content, burn_after_read, expires_at] = params;
            const row = { id: nextId++, code, content, burn_after_read, expires_at, view_count: 0, created_at: new Date(nowValue).toISOString() };
            rows.set(code, row);
            return { rows: [row] };
          }
          throw new Error('Unexpected SQL in fake clips pool: ' + s);
        },
        release() {
          if (held) { pool.release(held); held = null; }
        }
      };
    }
  };
  return pool;
}

test('clips: normalization enforces content size and expiry bounds', async () => {
  const { normalizeClipPayload } = await importLib('clips-handler.js');
  assert.equal(normalizeClipPayload({ content: 123 }).error, '内容不能为空');
  assert.equal(normalizeClipPayload({ content: '   ' }).error, '内容不能为空');
  assert.equal(normalizeClipPayload({ content: 'x'.repeat(50 * 1024 + 1) }).error, '内容不能超过 50KB');
  assert.equal(normalizeClipPayload({ content: 'ok', expire_hours: -1 }).error, '有效期设置不合法');
  assert.equal(normalizeClipPayload({ content: 'ok', expire_hours: 'abc' }).error, '有效期设置不合法');
  assert.deepEqual(normalizeClipPayload({ content: '  hi  ', burn_after_read: true, expire_hours: '24' }).value, { content: 'hi', burn: true, hours: 24 });
  assert.equal(normalizeClipPayload({ content: 'ok', expire_hours: '0' }).value.hours, 0);
});

test('clips: POST stores hashed URL data and the HTML template quotes styles correctly', async () => {
  const { createClipsHandler, wrapHTML } = await importLib('clips-handler.js');
  const now = 1_800_000_000_000;
  const pool = createFakeClipsPool([], now);
  const handler = createClipsHandler({ pool, now: () => now });
  const res = makeRes();
  await handler({ method: 'POST', headers: {}, body: { content: 'secret', burn_after_read: true, expire_hours: 1 } }, res);
  assert.equal(res.statusCode, 201);
  assert.match(res.body.code, /^[0-9a-f]{8}$/);
  const row = pool.rows.get(res.body.code);
  assert.equal(row.burn_after_read, true);
  assert.equal(row.expires_at, new Date(now + 3600000).toISOString());

  const html = wrapHTML('标题', '<p>x</p>');
  assert.ok(html.includes("font-family:'Noto Sans SC'"), 'body font-family must stay inside the double-quoted style attribute');
  assert.ok(!html.includes('font-family:"Noto Sans SC"'), 'unescaped double quotes in style attribute are a bug');
  assert.ok(html.includes('<title>标题</title>'));
});

test('clips: burn-after-read content is served exactly once under concurrent requests', async () => {
  const { createClipsHandler } = await importLib('clips-handler.js');
  const now = 1_800_000_000_000;
  const pool = createFakeClipsPool([{ id: 7, code: 'deadbeef', content: '<b>only once</b>', burn_after_read: true, expires_at: null, view_count: 0 }], now);
  const handler = createClipsHandler({ pool, now: () => now });
  const makeReq = () => ({ method: 'GET', headers: {}, query: { code: 'deadbeef' } });
  const r1 = makeRes();
  const r2 = makeRes();
  await Promise.all([handler(makeReq(), r1), handler(makeReq(), r2)]);
  assert.deepEqual([r1.statusCode, r2.statusCode].sort(), [200, 404]);
  const ok = r1.statusCode === 200 ? r1 : r2;
  assert.ok(ok.body.includes('&lt;b&gt;only once&lt;/b&gt;'), 'clip content must be HTML escaped');
  assert.ok(!ok.body.includes('<b>only once</b>'));
  assert.equal(pool.rows.has('deadbeef'), false);
  assert.ok(pool.log.some((sql) => /FOR UPDATE/.test(sql)));
  assert.ok(pool.log.includes('BEGIN') && pool.log.includes('COMMIT'));
});

test('clips: normal views increment, expired clips return 410 and are removed', async () => {
  const { createClipsHandler } = await importLib('clips-handler.js');
  const now = 1_800_000_000_000;
  const pool = createFakeClipsPool([
    { id: 1, code: 'aaaaaaaa', content: 'keep me', burn_after_read: false, expires_at: null, view_count: 1 },
    { id: 2, code: 'bbbbbbbb', content: 'gone', burn_after_read: false, expires_at: new Date(now - 1).toISOString(), view_count: 0 }
  ], now);
  const handler = createClipsHandler({ pool, now: () => now });
  const first = makeRes();
  await handler({ method: 'GET', query: { code: 'aaaaaaaa' }, headers: {} }, first);
  assert.equal(first.statusCode, 200);
  assert.ok(first.body.includes('2 次浏览'));
  assert.equal(pool.rows.get('aaaaaaaa').view_count, 2);

  const expired = makeRes();
  await handler({ method: 'GET', query: { code: 'bbbbbbbb' }, headers: {} }, expired);
  assert.equal(expired.statusCode, 410);
  assert.equal(pool.rows.has('bbbbbbbb'), false);
});

test('stats: POST returns both site total and the requested path count', async () => {
  const { createStatsHandler, normalizeStatsPath } = await importLib('stats-handler.js');
  const rows = [];
  const pool = {
    async connect() {
      return {
        async query(sql, params = []) {
          if (/^CREATE TABLE/i.test(sql.trim())) return { rows: [] };
          if (/^INSERT INTO site_stats/i.test(sql.trim())) { rows.push({ path: params[0] }); return { rows: [] }; }
          if (/COUNT\(\*\) FILTER/.test(sql)) {
            const path = params[0];
            return { rows: [{ total: rows.length, path_total: rows.filter((r) => r.path === path).length }] };
          }
          throw new Error('Unexpected stats SQL: ' + sql);
        },
        release() {}
      };
    }
  };
  const handler = createStatsHandler({ pool });
  const req = (path) => ({ method: 'POST', headers: {}, body: { path } });
  const r1 = makeRes();
  await handler(req('/blog'), r1);
  assert.equal(r1.statusCode, 201);
  assert.deepEqual(r1.body, { total: 1, pathTotal: 1 });
  const r2 = makeRes();
  await handler(req('/'), r2);
  assert.deepEqual(r2.body, { total: 2, pathTotal: 1 });
  const r3 = makeRes();
  await handler(req('/blog'), r3);
  assert.deepEqual(r3.body, { total: 3, pathTotal: 2 });

  const get = makeRes();
  await handler({ method: 'GET', headers: {}, query: { path: '/blog' } }, get);
  assert.deepEqual(get.body, { total: 3, pathTotal: 2 });
  const all = makeRes();
  await handler({ method: 'GET', headers: {}, query: {} }, all);
  assert.deepEqual(all.body, { total: 3 });
  assert.equal(normalizeStatsPath('  /blog  '), '/blog');
  assert.equal(normalizeStatsPath(123), null);
});
