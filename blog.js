const POSTS_API = '/api/posts';

// 配置 marked
marked.setOptions({
  breaks: true,
  gfm: true,
  highlight: function(code, lang) {
    if (lang && hljs.getLanguage(lang)) {
      try { return hljs.highlight(code, { language: lang }).value; } catch(e) {}
    }
    return code;
  }
});

// DOM 元素
const listView = document.getElementById('listView');
const editorView = document.getElementById('editorView');
const detailView = document.getElementById('detailView');
const postsList = document.getElementById('postsList');
const showEditorBtn = document.getElementById('showEditorBtn');

let isAuthenticated = false;
let authChecked = false;
let editingPostId = null; // null = 新建, number = 编辑

// 会话状态只保存在 HttpOnly Cookie 中，前端只查询“是否已登录”。
async function checkSession() {
  try {
    const res = await fetch('/api/auth', { cache: 'no-store', credentials: 'same-origin' });
    const data = await res.json();
    isAuthenticated = res.ok && data.authenticated === true;
  } catch (err) {
    isAuthenticated = false;
  }
  authChecked = true;
  showEditorBtn.style.display = isAuthenticated ? 'inline-flex' : 'none';
  return isAuthenticated;
}

// 会话失效：收起编辑入口并提示重新登录
function clearAuth(message) {
  isAuthenticated = false;
  authChecked = true;
  showEditorBtn.style.display = 'none';
  const feedback = document.getElementById('editorFeedback');
  feedback.textContent = message;
  feedback.className = 'form-feedback error';
  feedback.style.display = 'block';
}

// 登录状态确认前不显示编辑入口
showEditorBtn.style.display = 'none';

// ---- Markdown + LaTeX 渲染 ----
function renderContent(text) {
  if (!text) return '';
  // 第一步：保护代码块，避免被后续正则干扰
  const codeBlocks = [];
  let processed = text.replace(/```[\s\S]*?```/g, (match) => {
    codeBlocks.push(match);
    return '%%CODEBLOCK_' + (codeBlocks.length - 1) + '%%';
  });
  // 第二步：渲染 LaTeX 公式
  // $$...$$ 块公式
  processed = processed.replace(/\$\$([\s\S]*?)\$\$/g, (_, formula) => {
    try { return katex.renderToString(formula.trim(), { displayMode: true, throwOnError: false }); }
    catch (e) { return '<span class="katex-error">公式错误: ' + escapeHtml(formula) + '</span>'; }
  });
  // $...$ 行内公式（不匹配 $$）
  processed = processed.replace(/(?<!\$)\$(?!\$)([^$]+?)\$(?!\$)/g, (_, formula) => {
    try { return katex.renderToString(formula.trim(), { displayMode: false, throwOnError: false }); }
    catch (e) { return '<span class="katex-error">公式错误: ' + escapeHtml(formula) + '</span>'; }
  });
  // 第三步：渲染 Markdown
  let html = marked.parse(processed);
  // 第四步：还原代码块（marked 已经渲染了它们，但占位符在 HTML 里，需要恢复原内容）
  codeBlocks.forEach((block, i) => {
    const rendered = marked.parse(block);
    html = html.replace('%%CODEBLOCK_' + i + '%%', rendered);
  });
  // marked 允许原始 HTML，必须在写入 innerHTML 前统一清洗（KaTeX / highlight.js 的输出也会保留）。
  if (typeof DOMPurify === 'undefined' || typeof DOMPurify.sanitize !== 'function') {
    console.error('DOMPurify 未加载，已拒绝渲染文章 HTML');
    return '<p class="katex-error">内容渲染组件加载失败，请刷新页面重试。</p>';
  }
  return DOMPurify.sanitize(html);
}

// 去掉 Markdown 标记，生成纯文本摘要
function stripMarkdown(text) {
  if (!text) return '';
  return text
    .replace(/```[\s\S]*?```/g, ' [代码块] ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' [公式] ')
    .replace(/\$[^$]+?\$/g, '')
    .replace(/[#*>`~\[\]()_|-]/g, '')
    .replace(/\n+/g, ' ')
    .substring(0, 200)
    .trim();
}

// ---- 视图切换 ----
function showList() {
  listView.style.display = 'block';
  editorView.style.display = 'none';
  detailView.style.display = 'none';
  loadPosts();
}
function showEditor() {
  listView.style.display = 'none';
  editorView.style.display = 'block';
  detailView.style.display = 'none';
}
function showDetail() {
  listView.style.display = 'none';
  editorView.style.display = 'none';
  detailView.style.display = 'block';
}

// ---- 加载文章列表 ----
let allPosts = [];

async function loadPosts() {
  try {
    const res = await fetch(POSTS_API);
    if (!res.ok) throw new Error('加载失败');
    const data = await res.json();
    allPosts = data.posts || [];
    renderTagCloud(allPosts);
    filterAndRender();
  } catch (err) {
    postsList.innerHTML = '<div class="blog-empty" style="color:var(--accent)">加载失败：' + err.message + '</div>';
  }
}

function filterAndRender() {
  const query = document.getElementById('blogSearch').value.trim().toLowerCase();
  const posts = allPosts.filter(p => {
    if (!query) return true;
    return p.title.toLowerCase().includes(query) || (p.tags || '').toLowerCase().includes(query);
  });
  renderPosts(posts);
}

document.getElementById('blogSearch').addEventListener('input', filterAndRender);

function renderTagCloud(posts) {
  const tagCount = {};
  posts.forEach(p => {
    if (!p.tags) return;
    p.tags.split(',').forEach(t => { const k = t.trim(); if (k) tagCount[k] = (tagCount[k] || 0) + 1; });
  });
  const tags = Object.entries(tagCount).sort((a, b) => b[1] - a[1]);
  document.getElementById('blogTags').innerHTML = tags.length > 0
    ? '<span style="font-family:var(--kai);font-size:0.9rem;color:var(--faint);margin-right:10px">标签</span>' + tags.map(([t, c]) => '<span class="blog-tag-pill" data-tag="' + escapeHtml(t) + '">' + escapeHtml(t) + ' (' + c + ')</span>').join('')
    : '';
  document.querySelectorAll('.blog-tag-pill').forEach(el => {
    el.addEventListener('click', () => {
      document.getElementById('blogSearch').value = el.dataset.tag;
      filterAndRender();
    });
  });
}

function renderPosts(posts) {
  if (posts.length === 0) {
    postsList.innerHTML = '<div class="blog-empty"><p>没有匹配的文章。</p></div>';
    return;
  }
    postsList.innerHTML = posts.map(p => `
      <div class="blog-post-card" data-post-id="${p.id}">
        <h2 class="blog-post-title">${escapeHtml(p.title)}</h2>
        <div class="blog-post-meta">${formatDate(p.created_at)}${p.tags ? ' · ' + p.tags.split(',').map(t => '<span class="blog-tag-sm">' + escapeHtml(t.trim()) + '</span>').join(' ') : ''}</div>
        <p class="blog-post-excerpt">${escapeHtml(stripMarkdown(p.excerpt || ''))}</p>
        <div class="blog-post-actions" style="display:none">
          <button class="btn-secondary btn-sm edit-post-btn" data-id="${p.id}">编辑</button>
        </div>
      </div>
    `).join('');

    // 点击卡片查看详情
    postsList.querySelectorAll('.blog-post-card').forEach(card => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('button') || e.target.closest('.blog-tag-sm')) return;
        const id = parseInt(card.dataset.postId, 10);
        loadPostDetail(id);
      });
    });
  }

// ---- 加载单篇文章详情 ----
async function loadPostDetail(id) {
  try {
    const res = await fetch(POSTS_API + '?id=' + id);
    if (!res.ok) throw new Error('文章不存在');
    const data = await res.json();
    const post = data.post;
    const postFull = document.getElementById('postFull');
    postFull.innerHTML = `
      <h1 class="post-full-title">${escapeHtml(post.title)}</h1>
      <div class="post-full-meta">发布于 ${formatDate(post.created_at)}${post.updated_at !== post.created_at ? ' · 更新于 ' + formatDate(post.updated_at) : ''}</div>
      <div class="post-full-content">${renderContent(post.content)}</div>
    `;
    // 已登录时才显示编辑按钮
    if (!authChecked) await checkSession();
    if (isAuthenticated) {
      const btnRow = document.createElement('div');
      btnRow.className = 'blog-post-actions';
      btnRow.style.marginTop = '24px';
      btnRow.innerHTML = '<button class="btn-secondary btn-sm" id="editFromDetailBtn">编辑</button>';
      postFull.appendChild(btnRow);
      document.getElementById('editFromDetailBtn').addEventListener('click', () => openEditor(id));
    }
    // 生成目录
    generateTOC(postFull);
    showDetail();
  } catch (err) {
    alert('加载文章失败：' + err.message);
  }
}

// ---- 打开编辑器（新建/编辑） ----
function openEditor(postId) {
  editingPostId = postId || null;
  const titleInput = document.getElementById('postTitleInput');
  const tagsInput = document.getElementById('postTagsInput');
  const contentInput = document.getElementById('postContentInput');
  const editorTitle = document.getElementById('editorTitle');
  const deleteBtn = document.getElementById('deletePostBtn');
  const feedback = document.getElementById('editorFeedback');
  const livePreview = document.getElementById('livePreview');

  titleInput.value = '';
  tagsInput.value = '';
  contentInput.value = '';
  feedback.style.display = 'none';
  livePreview.innerHTML = '<p style="color:var(--faint)">在左侧输入内容，这里实时预览……</p>';

  // 实时预览
  contentInput.oninput = () => {
    const val = contentInput.value.trim();
    if (!val) {
      livePreview.innerHTML = '<p style="color:var(--faint)">在左侧输入内容，这里实时预览……</p>';
    } else {
      livePreview.innerHTML = renderContent(val);
    }
  };

  if (postId) {
    editorTitle.textContent = '编辑文章';
    deleteBtn.style.display = 'inline-block';
    // 加载现有内容
    fetch(POSTS_API + '?id=' + postId)
      .then(async r => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || '加载文章失败');
        return data;
      })
      .then(data => {
        titleInput.value = data.post.title;
        tagsInput.value = data.post.tags || '';
        contentInput.value = data.post.content;
        contentInput.oninput();
      })
      .catch(err => {
        feedback.textContent = err.message;
        feedback.className = 'form-feedback error';
        feedback.style.display = 'block';
      });
  } else {
    editorTitle.textContent = '写新文章';
    deleteBtn.style.display = 'none';
  }
  showEditor();
}

// ---- 保存文章 ----
async function savePost() {
  const title = document.getElementById('postTitleInput').value.trim();
  const tags = document.getElementById('postTagsInput').value.trim();
  const content = document.getElementById('postContentInput').value.trim();
  const feedback = document.getElementById('editorFeedback');
  if (!title || !content) {
    feedback.textContent = '请填写标题和内容';
    feedback.className = 'form-feedback error';
    feedback.style.display = 'block';
    return;
  }
  const btn = document.getElementById('savePostBtn');
  btn.disabled = true;
  btn.textContent = '保存中…';
  feedback.style.display = 'none';
  try {
    let res;
    if (editingPostId) {
      res = await fetch(POSTS_API, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: editingPostId, title, content, tags })
      });
    } else {
      res = await fetch(POSTS_API, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, content, tags })
      });
    }
    const data = await res.json();
    if (res.status === 401) {
      clearAuth('登录已过期，请前往 /admin 重新登录后刷新本页');
      return;
    }
    if (!res.ok) throw new Error(data.error || '保存失败');
    showList();
  } catch (err) {
    feedback.textContent = err.message;
    feedback.className = 'form-feedback error';
    feedback.style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = '发布';
  }
}

// ---- 删除文章 ----
async function deletePost() {
  if (!editingPostId) return;
  if (!confirm('确定要删除这篇文章吗？此操作不可撤销。')) return;
  try {
    const res = await fetch(POSTS_API, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: editingPostId })
    });
    const data = await res.json();
    if (res.status === 401) {
      clearAuth('登录已过期，请前往 /admin 重新登录后刷新本页');
      alert('登录已过期，请重新登录');
      showList();
      return;
    }
    if (!res.ok) throw new Error(data.error || '删除失败');
    editingPostId = null;
    showList();
  } catch (err) {
    alert('删除失败：' + err.message);
  }
}

// ---- 事件绑定 ----
document.getElementById('showEditorBtn').addEventListener('click', () => {
  openEditor(null);
});

document.getElementById('savePostBtn').addEventListener('click', savePost);
document.getElementById('deletePostBtn').addEventListener('click', deletePost);
document.getElementById('cancelEditBtn').addEventListener('click', showList);
document.getElementById('backToListFromEditor').addEventListener('click', (e) => { e.preventDefault(); showList(); });
document.getElementById('backToListFromDetail').addEventListener('click', (e) => { e.preventDefault(); showList(); });

// ---- 工具函数 ----
function escapeHtml(str) {
  var div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function formatDate(dateStr) {
  const d = new Date(dateStr);
  const pad = n => n < 10 ? '0' + n : '' + n;
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

// ---- 初始化 ----
document.addEventListener('DOMContentLoaded', () => {
  loadPosts();
  checkSession();
});

// ---- 文章目录生成 ----
function generateTOC(container) {
  const tocEl = document.getElementById('postToc');
  const tocNav = document.getElementById('tocNav');
  const headings = container.querySelectorAll('h1, h2, h3');
  if (headings.length < 2) { tocEl.style.display = 'none'; return; }
  let html = '';
  headings.forEach((h, i) => {
    const id = 'heading-' + i;
    h.id = id;
    const level = parseInt(h.tagName[1]);
    html += '<a href="#' + id + '" class="toc-link toc-l' + level + '">' + h.textContent + '</a>';
  });
  tocNav.innerHTML = html;
  tocEl.style.display = 'block';
  document.querySelector('.post-detail-layout').classList.add('has-toc');
}
