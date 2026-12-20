'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const blogSource = fs.readFileSync(path.join(__dirname, '..', 'blog.js'), 'utf8');
const instrumented = blogSource + '\n;globalThis.__blogTest = { savePost: savePost, renderContent: renderContent, stripMarkdown: stripMarkdown };\n';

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

function makeBlogHarness({ authKey = '' } = {}) {
  const elements = new Map();
  const store = new Map(authKey ? [['blog_key', authKey]] : []);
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
    localStorage: {
      getItem(key) { return store.has(key) ? store.get(key) : null; },
      setItem(key, value) { store.set(key, String(value)); },
      removeItem(key) { store.delete(key); }
    },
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
  return { context, elements, store, sanitizerCalls, consoleErrors, api: context.__blogTest };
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

test('blog savePost clears stale credentials on 401 so the user can re-authenticate', async () => {
  const { context, elements, store, api } = makeBlogHarness({ authKey: 'stale-key' });
  assert.equal(elements.get('showEditorBtn')?.style.display, 'inline-flex');
  context.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: '密码错误' }) });
  context.document.getElementById('postTitleInput').value = '标题';
  context.document.getElementById('postTagsInput').value = 'OI';
  context.document.getElementById('postContentInput').value = '正文';
  await api.savePost();
  assert.equal(store.has('blog_key'), false, 'invalid password must be removed from localStorage');
  assert.equal(elements.get('showEditorBtn').style.display, 'none');
  assert.match(elements.get('editorFeedback').textContent, /密码错误或已失效/);
  assert.equal(elements.get('editorFeedback').style.display, 'block');
  assert.equal(elements.get('savePostBtn').disabled, false);
  assert.equal(elements.get('savePostBtn').textContent, '发布');
  assert.equal(vm.runInContext('authPassword', context), '');
});

test('blog savePost keeps credentials when the failure is not an auth failure', async () => {
  const { context, elements, store, api } = makeBlogHarness({ authKey: 'good-key' });
  context.fetch = async () => ({ ok: false, status: 500, json: async () => ({ error: '服务器内部错误' }) });
  context.document.getElementById('postTitleInput').value = '标题';
  context.document.getElementById('postContentInput').value = '正文';
  await api.savePost();
  assert.equal(store.get('blog_key'), 'good-key');
  assert.match(elements.get('editorFeedback').textContent, /服务器内部错误/);
  assert.equal(vm.runInContext('authPassword', context), 'good-key');
});
