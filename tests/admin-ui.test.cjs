'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const adminSource = fs.readFileSync(path.join(__dirname, '..', 'admin.js'), 'utf8');
const flush = () => new Promise((resolve) => setImmediate(resolve));

function makeAdminHarness(fetchImpl) {
  const elements = new Map();
  const calls = [];
  function getEl(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        id, style: {}, value: '', checked: false, disabled: false, textContent: '', listeners: {},
        addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
        focus() {}
      });
    }
    return elements.get(id);
  }
  getEl('adminRemember').checked = true;
  const context = {
    console,
    document: { getElementById: getEl },
    window: { location: { href: 'https://www.nightstriker.top/admin' } },
    fetch: async (url, options = {}) => {
      calls.push({ url, options });
      return fetchImpl(url, options, calls.length);
    }
  };
  vm.createContext(context);
  vm.runInContext(adminSource, context, { filename: 'admin.js' });
  return { context, elements, calls, getEl };
}

const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('admin page shows the login form when not authenticated and submits credentials', async () => {
  let mode = 'check';
  const { context, getEl, calls } = makeAdminHarness(async (url, options) => {
    if (mode === 'check') return jsonRes(200, { authenticated: false });
    if (mode === 'fail') return jsonRes(401, { error: '密码错误' });
    return jsonRes(200, { authenticated: true, expiresAt: '2026-12-31T00:00:00.000Z' });
  });
  await flush();
  assert.equal(getEl('loginView').style.display, 'block');
  assert.equal(getEl('sessionView').style.display, 'none');
  assert.equal(getEl('checkingNote').style.display, 'none');
  assert.equal(calls[0].url, '/api/auth');
  assert.equal(calls[0].options.credentials, 'same-origin');

  mode = 'fail';
  getEl('adminPassword').value = 'wrong-password';
  getEl('loginForm').listeners.submit[0]({ preventDefault() {} });
  await flush();
  await flush();
  assert.equal(getEl('adminFeedback').textContent, '密码错误');
  assert.equal(getEl('adminFeedback').style.display, 'block');
  assert.equal(getEl('adminLoginBtn').disabled, false);
  assert.equal(getEl('adminLoginBtn').textContent, '登录');

  mode = 'ok';
  getEl('adminPassword').value = 'strong-password';
  getEl('loginForm').listeners.submit[0]({ preventDefault() {} });
  await flush();
  await flush();
  const loginCall = calls.filter((c) => c.options.method === 'POST').at(-1);
  assert.equal(loginCall.url, '/api/auth');
  assert.equal(loginCall.options.credentials, 'same-origin');
  assert.deepEqual(JSON.parse(loginCall.options.body), { action: 'login', password: 'strong-password', remember: true });
  assert.equal(getEl('adminPassword').value, '');
  assert.equal(context.window.location.href, '/blog.html');
});

test('admin page recognizes an existing session, shows expiry, and logs out', async () => {
  let authenticated = true;
  const { getEl, calls } = makeAdminHarness(async (url, options) => {
    if (options.method === 'POST') {
      authenticated = false;
      return jsonRes(200, { authenticated: false });
    }
    return authenticated
      ? jsonRes(200, { authenticated: true, expiresAt: '2026-12-31T00:00:00.000Z' })
      : jsonRes(200, { authenticated: false });
  });
  await flush();
  assert.equal(getEl('sessionView').style.display, 'block');
  assert.equal(getEl('loginView').style.display, 'none');
  assert.match(getEl('adminExpiry').textContent, /^会话有效期至 /);

  getEl('adminLogoutBtn').listeners.click[0]();
  await flush();
  await flush();
  const logoutCall = calls.find((c) => c.options.method === 'POST');
  assert.deepEqual(JSON.parse(logoutCall.options.body), { action: 'logout' });
  assert.equal(getEl('loginView').style.display, 'block');
  assert.equal(getEl('sessionView').style.display, 'none');
  assert.equal(getEl('adminFeedback').textContent, '已退出登录');
});
