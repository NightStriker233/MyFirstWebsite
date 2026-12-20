// ============================================================
//  工具箱 — Tab 切换
// ============================================================
document.querySelectorAll('.tools-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tools-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tools-panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('panel-' + tab.dataset.tab).classList.add('active');
    // 修复 CodeMirror 在隐藏容器中初始化导致的行号重叠
    if (tab.dataset.tab === 'runner') {
      requestAnimationFrame(() => {
        setTimeout(() => {
          const cmEl = document.querySelector('#panel-runner .CodeMirror');
          if (cmEl && cmEl.CodeMirror) {
            cmEl.CodeMirror.refresh();
          }
        }, 50);
      });
    }
  });
});

// ============================================================
//  🔐 Base64 编解码
// ============================================================
(function () {
  const input = document.getElementById('base64Input');
  const output = document.getElementById('base64Output');
  const fb = document.getElementById('base64Feedback');
  let lastResult = '';

  function show(msg, type) { fb.textContent = msg; fb.className = 'form-feedback ' + type; fb.style.display = 'block'; setTimeout(() => fb.style.display = 'none', 3000); }

  document.getElementById('base64EncodeBtn').addEventListener('click', () => {
    try { output.value = btoa(unescape(encodeURIComponent(input.value))); lastResult = output.value; show('编码成功', 'success'); }
    catch (e) { show('编码失败：' + e.message, 'error'); }
  });

  document.getElementById('base64DecodeBtn').addEventListener('click', () => {
    try { input.value = decodeURIComponent(escape(atob(output.value.trim()))); lastResult = input.value; show('解码成功', 'success'); }
    catch (e) { show('解码失败：Base64 格式不正确', 'error'); }
  });

  document.getElementById('base64CopyBtn').addEventListener('click', () => {
    const val = lastResult || output.value || input.value;
    if (!val) return show('没有可复制的内容', 'error');
    navigator.clipboard.writeText(val).then(() => show('已复制到剪贴板', 'success')).catch(() => show('复制失败', 'error'));
  });
})();

// ============================================================
//  🔍 Diff 对比器
// ============================================================
(function () {
  function lcs(a, b) {
    const m = a.length, n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 1; i <= m; i++)
      for (let j = 1; j <= n; j++)
        dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    const result = [];
    let i = m, j = n;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) { result.unshift({ type: 'same', line: a[i - 1] }); i--; j--; }
      else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) { result.unshift({ type: 'add', line: b[j - 1] }); j--; }
      else { result.unshift({ type: 'del', line: a[i - 1] }); i--; }
    }
    return result;
  }

  document.getElementById('diffBtn').addEventListener('click', () => {
    const oldLines = document.getElementById('diffOld').value.split('\n');
    const newLines = document.getElementById('diffNew').value.split('\n');
    const out = document.getElementById('diffOutput');
    const diff = lcs(oldLines, newLines);
    out.innerHTML = diff.map(d => {
      const cls = d.type === 'add' ? 'diff-add' : d.type === 'del' ? 'diff-del' : 'diff-same';
      const sym = d.type === 'add' ? '+' : d.type === 'del' ? '-' : ' ';
      return '<div class="diff-line ' + cls + '"><span class="diff-sym">' + sym + '</span>' + escapeHtml(d.line) + '</div>';
    }).join('');
    out.style.display = 'block';
  });

  document.getElementById('diffClearBtn').addEventListener('click', () => {
    document.getElementById('diffOld').value = '';
    document.getElementById('diffNew').value = '';
    document.getElementById('diffOutput').style.display = 'none';
  });
})();

// ============================================================
//  🎲 随机数生成器
// ============================================================
(function () {
  document.getElementById('randBtn').addEventListener('click', () => {
    const min = document.getElementById('randMin').value;
    const max = document.getElementById('randMax').value;
    const count = document.getElementById('randCount').value;
    const decimalsInput = document.getElementById('randDecimals').value;
    const decimals = Number(decimalsInput);
    const unique = document.getElementById('randUnique').checked;
    const sort = document.getElementById('randSort').checked;
    const out = document.getElementById('randOutput');

    const res = ToolCore.generateRandomNumbers({ min, max, count, decimals: decimalsInput, unique, sort });
    if (res.error) { out.value = '错误：' + res.error; return; }
    out.value = res.values.join(decimals === 0 ? ' ' : '\n');
  });

  document.getElementById('randCopyBtn').addEventListener('click', () => {
    const val = document.getElementById('randOutput').value;
    if (!val) return;
    navigator.clipboard.writeText(val);
  });
})();

// ============================================================
//  📋 剪切板分享
// ============================================================
(function () {
  document.getElementById('clipsCreateBtn').addEventListener('click', async () => {
    const content = document.getElementById('clipsContent').value.trim();
    if (!content) { showClipsFeedback('请输入内容', 'error'); return; }
    const burn = document.getElementById('clipsBurn').checked;
    const expire = parseInt(document.getElementById('clipsExpire').value) || 0;
    const btn = document.getElementById('clipsCreateBtn');
    btn.disabled = true; btn.textContent = '生成中…';
    try {
      const res = await fetch('/api/clips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, burn_after_read: burn, expire_hours: expire || undefined })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '创建失败');
      const fullUrl = window.location.origin + data.url;
      const result = document.getElementById('clipsResult');
      result.style.display = 'block';
      result.textContent = '';

      const title = document.createElement('p');
      title.style.fontWeight = '600';
      title.style.color = '#3E6248';
      title.textContent = '分享链接已生成';
      const urlBox = document.createElement('div');
      urlBox.className = 'clips-url-box';
      const urlCode = document.createElement('code');
      urlCode.textContent = fullUrl;
      urlBox.appendChild(urlCode);
      const copyBtn = document.createElement('button');
      copyBtn.className = 'btn-secondary btn-sm';
      copyBtn.textContent = '复制链接';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(fullUrl);
          copyBtn.textContent = '已复制';
          setTimeout(() => { copyBtn.textContent = '复制链接'; }, 1500);
        } catch (e) {
          showClipsFeedback('复制失败，请手动选择链接复制', 'error');
        }
      });
      result.appendChild(title);
      result.appendChild(urlBox);
      result.appendChild(copyBtn);
      if (data.burn_after_read) {
        const note = document.createElement('p');
        note.style.color = 'var(--accent)';
        note.style.fontSize = '0.8rem';
        note.style.marginTop = '8px';
        note.textContent = '阅后即焚：查看一次后自动删除';
        result.appendChild(note);
      }
    } catch (err) {
      showClipsFeedback(err.message, 'error');
    } finally {
      btn.disabled = false; btn.textContent = '生成分享链接';
    }
  });

  function showClipsFeedback(msg, type) {
    const fb = document.getElementById('clipsFeedback');
    fb.textContent = msg; fb.className = 'form-feedback ' + type; fb.style.display = 'block';
    setTimeout(() => fb.style.display = 'none', 4000);
  }
})();

// ============================================================
//  ▶ 在线代码运行器（Wandbox API）
// ============================================================
(function () {
  const runnerBtn = document.getElementById('runnerBtn');
  const runnerStatus = document.getElementById('runnerStatus');
  const runnerOutput = document.getElementById('runnerOutput');

  function showRunnerUnavailable() {
    runnerStatus.textContent = '编辑器加载失败';
    runnerBtn.disabled = false;
    runnerOutput.innerHTML = '<p style="color:#DC2626">代码编辑器加载失败，请刷新页面或检查网络后重试。</p>';
    runnerBtn.addEventListener('click', () => {
      runnerOutput.innerHTML = '<p style="color:#DC2626">代码编辑器加载失败，请刷新页面或检查网络后重试。</p>';
    });
  }

  // CodeMirror 来自 CDN。它加载失败时只停用代码运行器，不能中断后面的表格工具初始化。
  if (typeof CodeMirror === 'undefined') { showRunnerUnavailable(); return; }

  const wandboxMap = {
    cpp: 'gcc-head',
    python: 'cpython-3.12.0'
  };

  // CodeMirror 编辑器
  let editor;
  try {
    editor = CodeMirror(document.getElementById('runnerEditor'), {
      value: '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n  int a, b;\n  cin >> a >> b;\n  cout << a + b << endl;\n  return 0;\n}\n',
      mode: 'text/x-c++src',
      theme: 'material-darker',
      lineNumbers: true,
      indentUnit: 4,
      tabSize: 4,
      matchBrackets: true,
      autoCloseBrackets: true
    });
  } catch (err) {
    console.error('CodeMirror init failed:', err);
    showRunnerUnavailable();
    return;
  }
  // 不用 setSize，由 CSS 控制尺寸，避免隐藏状态下塌缩为 0

  // 语言切换
  document.getElementById('runnerLang').addEventListener('change', () => {
    const lang = document.getElementById('runnerLang').value;
    if (lang === 'cpp') {
      editor.setOption('mode', 'text/x-c++src');
    } else {
      editor.setOption('mode', 'text/x-python');
    }
  });

  document.getElementById('runnerBtn').addEventListener('click', async () => {
    const langKey = document.getElementById('runnerLang').value;
    const code = editor.getValue();
    const rawInput = document.getElementById('runnerInput').value;
    const status = document.getElementById('runnerStatus');
    const output = document.getElementById('runnerOutput');
    const btn = document.getElementById('runnerBtn');

    if (!code.trim()) { output.innerHTML = '<p style="color:#DC2626">请输入代码</p>'; return; }

    const inputs = rawInput.split(/^===$/m).map(s => s.trim()).filter(s => s);
    if (inputs.length === 0) inputs.push('');

    btn.disabled = true; status.textContent = '运行中…';
    output.innerHTML = '<p style="color:var(--faint)">执行中……</p>';

    const results = [];
    for (let i = 0; i < inputs.length; i++) {
      try {
        const body = JSON.stringify({
          compiler: wandboxMap[langKey],
          code: code,
          stdin: inputs[i],
          'compiler-option-raw': langKey === 'cpp' ? '-std=c++20' : ''
        });
        const res = await fetch('https://wandbox.org/api/compile.json', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: body
        });
        const data = await res.json();
        results.push({ index: i, input: inputs[i], data });
      } catch (e) {
        results.push({ index: i, input: inputs[i], error: e.message });
      }
    }

    output.innerHTML = results.map(r => {
      if (r.error) return '<div class="runner-case"><div class="runner-case-title">测试 ' + (r.index + 1) + '</div><pre class="runner-pre runner-pre-err">网络错误: ' + escapeHtml(r.error) + '</pre></div>';
      const d = r.data;
      let out = '';
      if (d.compiler_message) out += d.compiler_message + '\n';
      if (d.program_message) out += d.program_message;
      if (!out) out = d.status || '(无输出)';

      let statusText = '', statusCls = '';
      if (d.status === '0') { statusText = '通过'; statusCls = 'runner-ok'; }
      else if (d.status === '1') { statusText = 'CE (编译错误)'; statusCls = 'runner-ce'; }
      else if (d.status === '2') { statusText = 'RE/TLE (运行错误/超时)'; statusCls = 'runner-tle'; }
      else { statusText = d.status || '完成'; statusCls = 'runner-ok'; }

      return '<div class="runner-case"><div class="runner-case-title">测试 ' + (r.index + 1) + ' <span class="' + statusCls + '">' + statusText + '</span>' + (r.input ? '<span style="font-size:0.75rem;color:var(--faint);margin-left:8px">输入: ' + escapeHtml(r.input.slice(0, 40)) + (r.input.length > 40 ? '…' : '') + '</span>' : '') + '</div><pre class="runner-pre">' + escapeHtml(out) + '</pre></div>';
    }).join('');

    status.textContent = '完成 (' + results.length + ' 组)';
    btn.disabled = false;
  });
})();

// ============================================================
//  📊 Markdown 表格生成器
// ============================================================
(function () {
  document.getElementById('tableBuild').addEventListener('click', () => {
    const rows = parseInt(document.getElementById('tableRows').value) || 3;
    const cols = parseInt(document.getElementById('tableCols').value) || 3;
    let html = '<table class="md-table-edit"><thead><tr>';
    for (let c = 0; c < cols; c++) html += '<th><input class="md-cell" placeholder="表头' + (c + 1) + '"></th>';
    html += '</tr></thead><tbody>';
    for (let r = 0; r < rows; r++) {
      html += '<tr>';
      for (let c = 0; c < cols; c++) html += '<td><input class="md-cell" placeholder="' + (r + 1) + ',' + (c + 1) + '"></td>';
      html += '</tr>';
    }
    html += '</tbody></table>';
    document.getElementById('tableEditor').innerHTML = html;
  });

  document.getElementById('tableExportMd').addEventListener('click', () => {
    const table = document.querySelector('.md-table-edit');
    if (!table) return;
    const rows = table.querySelectorAll('tr');
    let md = '';
    rows.forEach((row, i) => {
      const cells = row.querySelectorAll('input');
      const vals = Array.from(cells).map(c => ToolCore.escapeMarkdownTableCell(c.value || ' '));
      md += '| ' + vals.join(' | ') + ' |\n';
      if (i === 0) md += '| ' + vals.map(() => '---').join(' | ') + ' |\n';
    });
    navigator.clipboard.writeText(md);
    document.getElementById('tableFeedback').textContent = 'Markdown 表格已复制';
    setTimeout(() => document.getElementById('tableFeedback').textContent = '', 2000);
  });

  document.getElementById('tableBuild').click();
})();

// ============================================================
//  工具函数
// ============================================================
function escapeHtml(str) {
  var div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
