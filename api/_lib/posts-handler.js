import { getSessionToken, isSameOriginRequest } from "./sessions.js";

export function normalizePostPayload(body) {
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const content = typeof body?.content === "string" ? body.content.trim() : "";
  const tags = typeof body?.tags === "string" ? body.tags.trim() : "";
  if (!title || !content) return { error: "请填写标题和内容" };
  return { value: { title: title.slice(0, 200), content, tags: tags.slice(0, 500) } };
}

export function parsePostId(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value);
  if (!/^[0-9]+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function createPostsHandler({ pool, sessions } = {}) {
  if (!pool) throw new Error("posts handler requires a database pool");
  if (!sessions) throw new Error("posts handler requires a session store");

  let schemaReady = null;
  async function setupSchema() {
    const client = await pool.connect();
    try {
      await client.query(
        "CREATE TABLE IF NOT EXISTS posts (id SERIAL PRIMARY KEY, title VARCHAR(200) NOT NULL, content TEXT NOT NULL, tags VARCHAR(500) DEFAULT '', created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(), updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW())"
      );
      await client.query("CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts (created_at DESC)");
      await client.query("ALTER TABLE posts ADD COLUMN IF NOT EXISTS tags VARCHAR(500) DEFAULT ''");
    } finally { client.release(); }
  }
  function ensureSchema() {
    if (!schemaReady) {
      schemaReady = setupSchema().catch((err) => { schemaReady = null; throw err; });
    }
    return schemaReady;
  }

  return async function handler(req, res) {
    if (req.method === "OPTIONS") return res.status(204).end();
    try {
      // 写操作只认管理会话 Cookie，并且必须是同源浏览器请求。
      if (req.method !== "GET") {
        if (!isSameOriginRequest(req)) return res.status(403).json({ error: "请求来源不合法" });
        const token = getSessionToken(req);
        const session = token ? await sessions.getSession(token) : null;
        if (!session) return res.status(401).json({ error: "请先登录" });
      }

      await ensureSchema();

      // GET：无需密码
      if (req.method === "GET") {
        const rawId = req.query?.id;
        const hasId = rawId !== undefined && rawId !== "";
        const id = hasId ? parsePostId(rawId) : null;
        if (hasId && !id) return res.status(400).json({ error: "文章 id 不合法" });
        const client = await pool.connect();
        try {
          if (id) {
            const r = await client.query("SELECT id, title, content, tags, created_at, updated_at FROM posts WHERE id = $1", [id]);
            if (r.rows.length === 0) return res.status(404).json({ error: "文章不存在" });
            return res.status(200).json({ post: r.rows[0] });
          }
          const r = await client.query("SELECT id, title, LEFT(content, 200) AS excerpt, tags, created_at FROM posts ORDER BY created_at DESC LIMIT 50");
          return res.status(200).json({ posts: r.rows });
        } finally { client.release(); }
      }

      // POST：创建文章
      if (req.method === "POST") {
        const payload = normalizePostPayload(req.body);
        if (payload.error) return res.status(400).json({ error: payload.error });
        const { title, content, tags } = payload.value;
        const client = await pool.connect();
        try {
          const r = await client.query(
            "INSERT INTO posts (title, content, tags) VALUES ($1, $2, $3) RETURNING id, title, content, tags, created_at",
            [title, content, tags]
          );
          return res.status(201).json({ post: r.rows[0] });
        } finally { client.release(); }
      }

      // PUT：更新文章
      if (req.method === "PUT") {
        const id = parsePostId(req.body?.id);
        if (!id) return res.status(400).json({ error: "缺少文章 id" });
        const payload = normalizePostPayload(req.body);
        if (payload.error) return res.status(400).json({ error: payload.error });
        const { title, content, tags } = payload.value;
        const client = await pool.connect();
        try {
          const r = await client.query(
            "UPDATE posts SET title = $1, content = $2, tags = $3, updated_at = NOW() WHERE id = $4 RETURNING id, title, content, tags, created_at, updated_at",
            [title, content, tags, id]
          );
          if (r.rows.length === 0) return res.status(404).json({ error: "文章不存在" });
          return res.status(200).json({ post: r.rows[0] });
        } finally { client.release(); }
      }

      // DELETE：删除文章
      if (req.method === "DELETE") {
        const id = parsePostId(req.body?.id ?? req.query?.id);
        if (!id) return res.status(400).json({ error: "缺少文章 id" });
        const client = await pool.connect();
        try {
          const r = await client.query("DELETE FROM posts WHERE id = $1 RETURNING id", [id]);
          if (r.rows.length === 0) return res.status(404).json({ error: "文章不存在" });
          return res.status(200).json({ deleted: true });
        } finally { client.release(); }
      }

      return res.status(405).json({ error: "方法不允许" });
    } catch (err) {
      console.error("Posts API Error:", err);
      return res.status(500).json({ error: "服务器内部错误" });
    }
  };
}
