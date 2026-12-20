'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('homepage copy removals and the shortened introduction match the request', () => {
  const html = read('index.html');
  assert.ok(!html.includes('大连 · 高一 · OIer'));
  assert.ok(!html.includes('这是我搭建的第一个网站。放一点写过的题解和随笔，也放几个自己会用的小工具。'));
  assert.ok(!html.includes('class="signature"'), 'footer signature name should be removed');
  assert.ok(html.includes('<p class="intro-text">来自大连的高一学生，也是一名 OIer。</p>'));
  assert.ok(!html.includes('你好！我是来自大连'));
  assert.ok(html.includes('<h1 class="hero-title">NightStriker</h1>'));
  assert.ok(!html.includes('关于我 ↓'), 'hero “关于我” jump text should be removed');
  assert.ok(!html.includes('class="hero-cta"') && !html.includes('class="text-link"'));
  const css = read('style.css');
  assert.ok(!css.includes('.hero-cta') && !css.includes('.text-link'));
});

test('seat allocation inputs no longer have placeholder prompts', () => {
  const html = read('SeatAllocation.html');
  const textareas = [...html.matchAll(/<textarea\b[^>]*>/g)].map((m) => m[0]);
  assert.ok(textareas.length >= 2);
  assert.ok(textareas.every((tag) => !/\bplaceholder\s*=/.test(tag)));
  for (const id of ['nameInput', 'importText']) {
    const tag = textareas.find((t) => t.includes('id="' + id + '"'));
    assert.ok(tag, 'missing textarea #' + id);
    assert.ok(!tag.includes('placeholder'));
  }
});

test('graph and base-conversion tools are fully removed', () => {
  const html = read('tools.html');
  const js = read('tools.js');
  const css = read('style.css');
  assert.ok(!/data-tab="(graph|base)"/.test(html));
  assert.ok(!html.includes('id="panel-graph"') && !html.includes('id="panel-base"'));
  assert.ok(!html.includes('图论') && !html.includes('进制'));
  assert.ok(!js.includes('graphSvg') && !js.includes('graphNodeCount'));
  assert.ok(!js.includes('baseInput') && !js.includes('baseOpResult'));
  assert.ok(!css.includes('.graph-') && !css.includes('.base-grid') && !css.includes('.toggle-btn'));
  // 剩余的工具仍然存在
  for (const tab of ['base64', 'diff', 'random', 'clips', 'runner', 'table']) {
    assert.ok(html.includes('data-tab="' + tab + '"'), 'missing tab ' + tab);
  }
  assert.ok(html.indexOf('tools-core.js') > 0 && html.indexOf('tools-core.js') < html.indexOf('tools.js'));
});

test('blog loads a pinned DOMPurify before blog.js and uses per-page stats', () => {
  const html = read('blog.html');
  const js = read('blog.js');
  const sanitizer = html.indexOf('dompurify@3.2.6');
  assert.ok(sanitizer > 0);
  assert.ok(sanitizer < html.indexOf('blog.js'), 'DOMPurify must load before blog.js');
  assert.ok(js.includes('DOMPurify.sanitize(html)'));
  assert.ok(html.includes('d.pathTotal'));
  assert.ok(!html.includes("'本页 ' + d.total"));
});

test('old key-query/localStorage admin flow is fully removed from blog files', () => {
  const html = read('blog.html');
  const js = read('blog.js');
  for (const source of [html, js]) {
    assert.ok(!source.includes('localStorage'));
    assert.ok(!source.includes('blog_key'));
    assert.ok(!source.includes('params.get(\'key\')'));
  }
  assert.ok(!html.includes('?key='));
  assert.ok(!js.includes('authPassword'));
  assert.ok(!/\bpassword\s*:/.test(js), 'blog write payloads must not include a password field');
  assert.ok(js.includes("fetch('/api/auth'"));
  assert.ok(js.includes("cache: 'no-store'"));
});

test('admin login page, session endpoints and /admin rewrite are wired', () => {
  const adminHtml = read('admin.html');
  const adminJs = read('admin.js');
  const vercel = JSON.parse(read('vercel.json'));
  assert.ok(adminHtml.includes('id="loginForm"'));
  assert.ok(adminHtml.includes('id="adminPassword"'));
  assert.ok(adminHtml.includes('type="password"'));
  assert.ok(/src="admin\.js\?v=[^"]+"/.test(adminHtml));
  assert.ok(adminJs.includes("fetch('/api/auth'"));
  assert.ok(adminJs.includes("action: 'login'"));
  assert.ok(adminJs.includes("action: 'logout'"));
  assert.ok(!adminJs.includes('localStorage') && !adminJs.includes('sessionStorage'));
  const rewrite = vercel.rewrites.find((r) => r.source === '/admin');
  assert.ok(rewrite);
  assert.equal(rewrite.destination, '/admin.html');
  const authRoute = read('api/auth.js');
  assert.ok(authRoute.includes('createAuthHandler'));
  const sessions = read('api/_lib/sessions.js');
  for (const token of ['HttpOnly', 'SameSite=Strict', 'Secure', 'Max-Age=0', 'timingSafeEqual']) {
    assert.ok(sessions.includes(token) || read('api/_lib/auth.js').includes(token), 'missing session hardening: ' + token);
  }
  const postsHandler = read('api/_lib/posts-handler.js');
  assert.ok(postsHandler.includes('sessions.getSession'));
  assert.ok(postsHandler.includes('isSameOriginRequest'));
  assert.ok(!postsHandler.includes('verifyPassword'));
  assert.ok(!postsHandler.includes('BLOG_PASSWORD'));
});

test('no hard-coded fallback admin password or query-string password remains in API code', () => {
  const files = ['api/posts.js', 'api/auth.js', 'api/_lib/posts-handler.js', 'api/_lib/auth-handler.js', 'api/_lib/auth.js'];
  for (const file of files) {
    const source = read(file);
    assert.ok(!source.includes('110206'), file + ' still contains the old default password');
    assert.ok(!source.includes('query?.password'), file + ' still reads password from the query string');
  }
  const auth = read('api/_lib/auth.js');
  assert.ok(auth.includes('timingSafeEqual'));
  const authHandler = read('api/_lib/auth-handler.js');
  assert.ok(authHandler.includes('verifyPassword'));
  assert.ok(authHandler.includes('isSameOriginRequest'));
});

test('package scripts expose a cross-platform test entry', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts.test, 'node tests/run-all.cjs');
  assert.ok(pkg.dependencies.pg);
});

test('local scripts and styles are cache-busted and revalidate after deploys', () => {
  const version = '20261220a';
  const expectations = {
    'index.html': ['style.css?v=' + version, 'script.js?v=' + version],
    'blog.html': ['style.css?v=' + version, 'blog.js?v=' + version],
    'tools.html': ['style.css?v=' + version, 'tools-core.js?v=' + version, 'tools.js?v=' + version],
    'SeatAllocation.html': ['style.css?v=' + version, 'seat-allocation.js?v=' + version],
    'admin.html': ['style.css?v=' + version, 'admin.js?v=' + version]
  };
  for (const [file, assets] of Object.entries(expectations)) {
    for (const asset of assets) assert.ok(read(file).includes(asset), file + ' missing ' + asset);
  }
  const vercel = JSON.parse(read('vercel.json'));
  const headerSources = vercel.headers.map((h) => h.source);
  for (const asset of ['/tools.js', '/tools-core.js', '/style.css', '/blog.js', '/admin.js', '/script.js', '/seat-allocation.js']) {
    assert.ok(headerSources.includes(asset), 'missing cache header for ' + asset);
    const entry = vercel.headers.find((h) => h.source === asset);
    const cacheControl = entry.headers.find((h) => h.key === 'Cache-Control').value;
    assert.match(cacheControl, /max-age=0/);
    assert.match(cacheControl, /must-revalidate/);
  }
  // CodeMirror CDN 失败时只应影响运行代码，不能中断后面的表格工具初始化
  assert.ok(read('tools.js').includes("typeof CodeMirror === 'undefined'"));
});
