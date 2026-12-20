'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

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

test('posts: write operations fail closed when BLOG_PASSWORD is missing', async () => {
  const { createPostsHandler } = await importLib('posts-handler.js');
  let dbTouched = false;
  const pool = { async connect() { dbTouched = true; throw new Error('DB must not be touched'); } };
  const handler = createPostsHandler({ pool, env: {} });
  for (const password of ['', '110206']) {
    const res = makeRes();
    await handler({ method: 'POST', headers: {}, body: { title: 't', content: 'c', password } }, res);
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.error, '服务端未配置管理密码');
  }
  assert.equal(dbTouched, false);
});

test('posts: URL query password is not accepted; body password works; GET stays public', async () => {
  const { createPostsHandler } = await importLib('posts-handler.js');
  const pool = postPool({
    'FROM posts ORDER BY created_at DESC LIMIT 50': { rows: [{ id: 1, title: 'hello' }] },
    'INSERT INTO posts': (params) => ({ rows: [{ id: 2, title: params[0], content: params[1], tags: params[2], created_at: 'now' }] })
  });
  const handler = createPostsHandler({ pool, env: { BLOG_PASSWORD: 'strong-password' } });

  const listRes = makeRes();
  await handler({ method: 'GET', query: {}, headers: {} }, listRes);
  assert.equal(listRes.statusCode, 200);
  assert.equal(listRes.body.posts[0].title, 'hello');

  const queryOnly = makeRes();
  await handler({ method: 'POST', query: { password: 'strong-password' }, body: { title: 't', content: 'c' }, headers: {} }, queryOnly);
  assert.equal(queryOnly.statusCode, 401);

  const created = makeRes();
  await handler({ method: 'POST', headers: { 'x-forwarded-for': '10.0.0.1' }, body: { title: 't', content: 'c', password: 'strong-password' } }, created);
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.post.id, 2);
});

test('posts: wrong password is rate limited and a successful login resets the counter', async () => {
  const { createPostsHandler } = await importLib('posts-handler.js');
  const { createRateLimiter } = await importLib('rate-limit.js');
  let time = 1_000_000;
  const limiter = createRateLimiter({ maxFailures: 2, windowMs: 60_000, now: () => time });
  const pool = postPool({ 'INSERT INTO posts': () => ({ rows: [{ id: 1 }] }) });
  const handler = createPostsHandler({ pool, env: { BLOG_PASSWORD: 'strong-password' }, limiter });
  const req = { method: 'POST', headers: { 'x-forwarded-for': '10.0.0.2' }, body: { title: 't', content: 'c' } };

  for (let i = 0; i < 2; i++) {
    const res = makeRes();
    await handler({ ...req, body: { ...req.body, password: 'wrong' } }, res);
    assert.equal(res.statusCode, 401);
  }
  const blocked = makeRes();
  await handler({ ...req, body: { ...req.body, password: 'strong-password' } }, blocked);
  assert.equal(blocked.statusCode, 429);
  assert.ok(Number(blocked.headers['retry-after']) >= 1);

  time += 60_001;
  const ok = makeRes();
  await handler({ ...req, body: { ...req.body, password: 'strong-password' } }, ok);
  assert.equal(ok.statusCode, 201);

  const wrongAgain = makeRes();
  await handler({ ...req, body: { ...req.body, password: 'wrong' } }, wrongAgain);
  assert.equal(wrongAgain.statusCode, 401, 'successful login should reset consecutive failures');
});

test('posts: invalid payload types return 400 rather than 500', async () => {
  const { createPostsHandler } = await importLib('posts-handler.js');
  const pool = postPool({});
  const handler = createPostsHandler({ pool, env: { BLOG_PASSWORD: 'strong-password' } });
  for (const method of ['POST', 'PUT']) {
    const res = makeRes();
    await handler({ method, headers: { 'x-forwarded-for': '10.0.0.3' }, body: { id: 1, title: 123, content: ['x'], password: 'strong-password' } }, res);
    assert.equal(res.statusCode, 400);
  }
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
