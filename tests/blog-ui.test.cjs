'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const blogSource = fs.readFileSync(path.join(__dirname, '..', 'blog.js'), 'utf8');
const instrumented = blogSource + '\n;globalThis.__blogTest = { savePost: savePost, renderContent: renderContent, stripMarkdown: stripMarkdown, checkSession: checkSession, getState: () => ({ isAuthenticated: isAuthenticated, authChecked: authChecked }) };\n';

function makeElement(tag) {
  let html = '';
  let text = '';
  const classes = new Set();
  const el = {
    tag, children: [], style: {}, dataset: {}, value: '', disabled: false,
    className: '', listeners: {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    appendChild(child) { this.children.push(child); return child; },
    querySelectorAll() { return []; },
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      toggle(name, force) { if (force === undefined) force = !classes.has(name); if (force) classes.add(name); else classes.delete(name); return force; },
      contains(name) { return classes.has(name); }
    }
  };
  Object.defineProperty(el, 'textContent', {
    get() { return text; },
    set(value) { text = String(value); html = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  });
  Object.defineProperty(el, 'innerHTML', {
    get() { return html; },
    set(value) { html = String(value); text = ''; this.children.length = 0; }
  });
  return el;
}

function makeBlogHarness() {
  const elements = new Map();
  const sanitizerCalls = [];
  const consoleErrors = [];
  const document = {
    getElementById(id) { if (!elements.has(id)) elements.set(id, makeElement('div')); return elements.get(id); },
    createElement(tag) { return makeElement(tag); },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    addEventListener() {}
  };
  const context = {
    console: { error: (...args) => consoleErrors.push(args.join(' ')), log() {} },
    document,
    alert() {}, confirm() { return true; },
    setTimeout, clearTimeout,
    fetch: async () => { throw new Error('fetch not stubbed'); },
    marked: { setOptions() {}, parse(text) { return '<p>' + text + '</p>'; } },
    katex: { renderToString(formula) { return '<span class="katex">' + formula + '</span>'; } },
    hljs: { getLanguage() { return false; }, highlight() { return { value: '' }; } },
    DOMPurify: { sanitize(html) { sanitizerCalls.push(html); return '<clean>' + html + '</clean>'; } }
  };
  vm.createContext(context);
  vm.runInContext(instrumented, context, { filename: 'blog.js' });
  return { context, elements, sanitizerCalls, consoleErrors, api: context.__blogTest };
}

test('blog renderContent passes marked output through DOMPurify and fails closed without it', () => {
  const { context, sanitizerCalls, consoleErrors, api } = makeBlogHarness();
  const dirty = 'hello <img src=x onerror=alert(1)> $x$';
  const out = api.renderContent(dirty);
  assert.equal(sanitizerCalls.length, 1);
  assert.ok(sanitizerCalls[0].includes('onerror=alert(1)'), 'sanitizer should see the raw HTML emitted by marked');
  assert.ok(out.startsWith('<clean>'), 'renderContent must return the sanitizer output');

  context.DOMPurify = undefined;
  const fallback = api.renderContent('**bold**');
  assert.match(fallback, /内容渲染组件加载失败/);
  assert.ok(!fallback.includes('<p>'), 'must not return unsanitized marked HTML when sanitizer is unavailable');
  assert.ok(consoleErrors.length >= 1);
});

test('blog checkSession shows the editor entry only for an authenticated server session', async () => {
  const { context, elements, api } = makeBlogHarness();
  assert.equal(elements.get('showEditorBtn').style.display, 'none');
  assert.equal(api.getState().isAuthenticated, false);
  let request = null;
  context.fetch = async (url, options = {}) => {
    request = { url, options };
    return { ok: true, status: 200, json: async () => ({ authenticated: true, expiresAt: '2026-12-31T00:00:00.000Z' }) };
  };
  assert.equal(await api.checkSession(), true);
  assert.equal(request.url, '/api/auth');
  assert.equal(request.options.cache, 'no-store');
  assert.equal(request.options.credentials, 'same-origin');
  assert.equal(elements.get('showEditorBtn').style.display, 'inline-flex');
  assert.equal(api.getState().authChecked, true);

  context.fetch = async () => ({ ok: true, status: 200, json: async () => ({ authenticated: false }) });
  assert.equal(await api.checkSession(), false);
  assert.equal(elements.get('showEditorBtn').style.display, 'none');
  assert.equal(api.getState().isAuthenticated, false);
});

test('blog savePost sends no password and clears the stale session on 401', async () => {
  const { context, elements, api } = makeBlogHarness();
  context.fetch = async (url, options = {}) => {
    if (url === '/api/auth') return { ok: true, status: 200, json: async () => ({ authenticated: true }) };
    return { ok: false, status: 401, json: async () => ({ error: '请先登录' }) };
  };
  await api.checkSession();
  assert.equal(elements.get('showEditorBtn').style.display, 'inline-flex');

  let writeRequest = null;
  context.fetch = async (url, options = {}) => {
    writeRequest = { url, options };
    return { ok: false, status: 401, json: async () => ({ error: '请先登录' }) };
  };
  context.document.getElementById('postTitleInput').value = '标题';
  context.document.getElementById('postTagsInput').value = 'OI';
  context.document.getElementById('postContentInput').value = '正文';
  await api.savePost();
  assert.equal(writeRequest.url, '/api/posts');
  assert.equal(writeRequest.options.method, 'POST');
  assert.equal(writeRequest.options.credentials, 'same-origin');
  const body = JSON.parse(writeRequest.options.body);
  assert.deepEqual(body, { title: '标题', content: '正文', tags: 'OI' });
  assert.equal('password' in body, false, 'write payload must not contain a password');
  assert.equal(api.getState().isAuthenticated, false);
  assert.equal(elements.get('showEditorBtn').style.display, 'none');
  assert.match(elements.get('editorFeedback').textContent, /登录已过期.*\/admin/);
  assert.equal(elements.get('editorFeedback').style.display, 'block');
  assert.equal(elements.get('savePostBtn').disabled, false);
  assert.equal(elements.get('savePostBtn').textContent, '发布');
});

test('blog savePost keeps the authenticated state when the failure is not an auth failure', async () => {
  const { context, elements, api } = makeBlogHarness();
  context.fetch = async () => ({ ok: true, status: 200, json: async () => ({ authenticated: true }) });
  await api.checkSession();
  assert.equal(api.getState().isAuthenticated, true);
  context.fetch = async () => ({ ok: false, status: 500, json: async () => ({ error: '服务器内部错误' }) });
  context.document.getElementById('postTitleInput').value = '标题';
  context.document.getElementById('postContentInput').value = '正文';
  await api.savePost();
  assert.equal(api.getState().isAuthenticated, true);
  assert.equal(elements.get('showEditorBtn').style.display, 'inline-flex');
  assert.match(elements.get('editorFeedback').textContent, /服务器内部错误/);
});
