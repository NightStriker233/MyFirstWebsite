export function normalizeStatsPath(value) {
  if (typeof value !== "string") return null;
  const path = value.trim().slice(0, 200);
  return path || null;
}

export function createStatsHandler({ pool } = {}) {
  if (!pool) throw new Error("stats handler requires a database pool");

  let schemaReady = null;
  async function setupSchema() {
    const client = await pool.connect();
    try {
      await client.query(
        "CREATE TABLE IF NOT EXISTS site_stats (id SERIAL PRIMARY KEY, path VARCHAR(200) NOT NULL, created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW())"
      );
    } finally { client.release(); }
  }
  function ensureSchema() {
    if (!schemaReady) {
      schemaReady = setupSchema().catch((err) => { schemaReady = null; throw err; });
    }
    return schemaReady;
  }

  async function readStats(client, path) {
    const r = await client.query(
      "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE path = $1)::int AS path_total FROM site_stats",
      [path]
    );
    const row = r.rows[0] || {};
    return { total: row.total || 0, pathTotal: row.path_total || 0 };
  }

  return async function handler(req, res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") return res.status(200).end();
    try {
      await ensureSchema();
      if (req.method === "GET") {
        const path = normalizeStatsPath(req.query?.path);
        const client = await pool.connect();
        try {
          const stats = await readStats(client, path);
          return res.status(200).json(path ? stats : { total: stats.total });
        } finally { client.release(); }
      }
      if (req.method === "POST") {
        const path = normalizeStatsPath(req.body?.path) || "/";
        const client = await pool.connect();
        try {
          await client.query("INSERT INTO site_stats (path) VALUES ($1)", [path]);
          const stats = await readStats(client, path);
          return res.status(201).json(stats);
        } finally { client.release(); }
      }
      return res.status(405).json({ error: "方法不允许" });
    } catch (err) {
      console.error("Stats API Error:", err);
      return res.status(500).json({ error: "服务器内部错误" });
    }
  };
}
