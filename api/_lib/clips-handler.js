import crypto from "node:crypto";

const MAX_CONTENT_BYTES = 50 * 1024;
const MAX_EXPIRE_HOURS = 24 * 365;

export function normalizeClipPayload(body) {
  if (typeof body?.content !== "string" || !body.content.trim()) {
    return { error: "内容不能为空" };
  }
  const content = body.content.trim();
  if (Buffer.byteLength(content, "utf8") > MAX_CONTENT_BYTES) {
    return { error: "内容不能超过 50KB" };
  }

  let hours = 0;
  const rawHours = body?.expire_hours;
  if (rawHours !== undefined && rawHours !== null && rawHours !== "") {
    hours = Number(rawHours);
    if (hours === 0) {
      // "0" / 0 都表示永不过期
    } else if (!Number.isFinite(hours) || hours < 0 || hours > MAX_EXPIRE_HOURS) {
      return { error: "有效期设置不合法" };
    }
  }
  return { value: { content, burn: body?.burn_after_read === true, hours } };
}

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function wrapHTML(title, body) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="/style.css?v=20261220a">
</head>
<body style="background:#FBFAF6;color:#3B3A34;font-family:'Noto Sans SC','PingFang SC','Microsoft YaHei',system-ui,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center">
  <div style="max-width:680px;width:90%;background:transparent;border:1px solid #D8D3C5;border-radius:2px;padding:36px 40px">
    ${body}
    <p style="margin-top:24px"><a href="/tools.html" style="color:var(--ink)">← 返回工具箱</a></p>
  </div>
</body>
</html>`;
}

export function createClipsHandler({ pool, now = Date.now } = {}) {
  if (!pool) throw new Error("clips handler requires a database pool");

  let schemaReady = null;
  async function setupSchema() {
    const client = await pool.connect();
    try {
      await client.query(
        "CREATE TABLE IF NOT EXISTS clips (id SERIAL PRIMARY KEY, code VARCHAR(10) UNIQUE NOT NULL, content TEXT NOT NULL, burn_after_read BOOLEAN DEFAULT false, expires_at TIMESTAMP WITH TIME ZONE, view_count INTEGER DEFAULT 0, created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW())"
      );
    } finally { client.release(); }
  }
  function ensureSchema() {
    if (!schemaReady) {
      schemaReady = setupSchema().catch((err) => { schemaReady = null; throw err; });
    }
    return schemaReady;
  }

  return async function handler(req, res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") return res.status(200).end();

    try {
      await ensureSchema();

      if (req.method === "GET") {
        const rawCode = req.query?.code;
        if (typeof rawCode !== "string" || !rawCode.trim()) {
          return res.status(400).json({ error: "缺少 code 参数" });
        }
        const code = rawCode.trim();
        if (code.length > 40) return res.status(400).json({ error: "code 参数不合法" });

        const client = await pool.connect();
        try {
          // 行锁让并发查看串行化：阅后即焚的内容只可能被第一个请求读到。
          await client.query("BEGIN");
          const r = await client.query(
            "SELECT id, code, content, burn_after_read, expires_at, view_count, created_at FROM clips WHERE code = $1 FOR UPDATE",
            [code]
          );
          if (r.rows.length === 0) {
            await client.query("COMMIT");
            return res.status(404).send(wrapHTML("404", "<h2>链接不存在或已过期</h2><p>该剪切板内容可能已被删除。</p>"));
          }
          const clip = r.rows[0];
          if (clip.expires_at && new Date(clip.expires_at).getTime() <= now()) {
            await client.query("DELETE FROM clips WHERE id = $1", [clip.id]);
            await client.query("COMMIT");
            return res.status(410).send(wrapHTML("已过期", "<h2>⏰ 内容已过期</h2><p>该剪切板已超过有效期。</p>"));
          }

          const viewCount = Number(clip.view_count || 0) + 1;
          if (clip.burn_after_read) {
            await client.query("DELETE FROM clips WHERE id = $1", [clip.id]);
          } else {
            await client.query("UPDATE clips SET view_count = view_count + 1 WHERE id = $1", [clip.id]);
          }
          await client.query("COMMIT");

          const burnNote = clip.burn_after_read ? '<p style="color:var(--accent);font-size:0.85rem">此内容已被删除（阅后即焚）</p>' : '';
          return res.status(200).send(wrapHTML("剪切板 - " + code, `
          <pre style="background:#F3F1E9;padding:20px 22px;border-radius:2px;font-size:0.9rem;line-height:1.8;white-space:pre-wrap;word-break:break-all;border:1px solid #E6E2D6;font-family:'JetBrains Mono',Consolas,monospace">${escapeHtml(clip.content)}</pre>
          <p style="color:var(--faint);font-size:0.8rem;margin-top:12px">${viewCount} 次浏览 · 创建于 ${escapeHtml(new Date(clip.created_at).toLocaleString("zh-CN"))}</p>
          ${burnNote}
        `));
        } catch (err) {
          try { await client.query("ROLLBACK"); } catch (rollbackErr) { /* 保留原始错误 */ }
          throw err;
        } finally { client.release(); }
      }

      if (req.method === "POST") {
        const payload = normalizeClipPayload(req.body);
        if (payload.error) return res.status(400).json({ error: payload.error });
        const { content, burn, hours } = payload.value;
        const code = crypto.randomBytes(4).toString("hex");
        const expiresAt = hours ? new Date(now() + hours * 3600000).toISOString() : null;
        const client = await pool.connect();
        try {
          await client.query(
            "INSERT INTO clips (code, content, burn_after_read, expires_at) VALUES ($1, $2, $3, $4)",
            [code, content, burn, expiresAt]
          );
          return res.status(201).json({ code, url: "/api/clips?code=" + code, burn_after_read: burn });
        } finally { client.release(); }
      }

      return res.status(405).json({ error: "方法不允许" });
    } catch (err) {
      console.error("Clips API Error:", err);
      return res.status(500).json({ error: "服务器内部错误" });
    }
  };
}
