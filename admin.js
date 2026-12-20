(function () {
  'use strict';

  const loginView = document.getElementById('loginView');
  const sessionView = document.getElementById('sessionView');
  const loginForm = document.getElementById('loginForm');
  const passwordInput = document.getElementById('adminPassword');
  const rememberInput = document.getElementById('adminRemember');
  const loginBtn = document.getElementById('adminLoginBtn');
  const logoutBtn = document.getElementById('adminLogoutBtn');
  const feedback = document.getElementById('adminFeedback');
  const checkingNote = document.getElementById('checkingNote');
  const expiryEl = document.getElementById('adminExpiry');
  let checking = false;

  function setFeedback(message, type) {
    feedback.textContent = message || '';
    feedback.className = 'form-feedback' + (type ? ' ' + type : '');
    feedback.style.display = message ? 'block' : 'none';
  }

  function showView(authenticated, expiresAt) {
    checkingNote.style.display = 'none';
    loginView.style.display = authenticated ? 'none' : 'block';
    sessionView.style.display = authenticated ? 'block' : 'none';
    if (authenticated) {
      const d = new Date(expiresAt);
      expiryEl.textContent = Number.isFinite(d.getTime()) ? '会话有效期至 ' + d.toLocaleString('zh-CN') : '';
      expiryEl.style.display = expiryEl.textContent ? 'block' : 'none';
    } else {
      expiryEl.textContent = '';
    }
  }

  async function readJson(res) {
    try { return await res.json(); } catch (err) { return {}; }
  }

  async function checkSession() {
    if (checking) return;
    checking = true;
    try {
      const res = await fetch('/api/auth', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Accept': 'application/json' }
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || '检查登录状态失败');
      showView(data.authenticated === true, data.expiresAt);
    } catch (err) {
      checkingNote.style.display = 'none';
      showView(false);
      setFeedback('无法检查登录状态：' + err.message, 'error');
    } finally {
      checking = false;
    }
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!passwordInput.value) {
      setFeedback('请输入管理密码', 'error');
      passwordInput.focus();
      return;
    }
    setFeedback('', '');
    loginBtn.disabled = true;
    loginBtn.textContent = '登录中…';
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ action: 'login', password: passwordInput.value, remember: rememberInput.checked })
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || '登录失败');
      passwordInput.value = '';
      window.location.href = '/blog.html';
    } catch (err) {
      setFeedback(err.message, 'error');
    } finally {
      loginBtn.disabled = false;
      loginBtn.textContent = '登录';
    }
  });

  logoutBtn.addEventListener('click', async () => {
    setFeedback('', '');
    logoutBtn.disabled = true;
    logoutBtn.textContent = '退出中…';
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ action: 'logout' })
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || '退出登录失败');
      setFeedback('已退出登录', 'success');
      passwordInput.value = '';
      await checkSession();
    } catch (err) {
      setFeedback(err.message, 'error');
    } finally {
      logoutBtn.disabled = false;
      logoutBtn.textContent = '退出登录';
    }
  });

  checkSession();
})();
