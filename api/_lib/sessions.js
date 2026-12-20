import crypto from "node:crypto";

export const SESSION_COOKIE = "nx_admin_session";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 记住设备：7 天
export const SESSION_SHORT_TTL_MS = 12 * 60 * 60 * 1000; // 不记住：12 小时（浏览器会话 Cookie）

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export function generateSessionToken() {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashSessionToken(token) {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

export function getCookie(req, name = SESSION_COOKIE) {
  const header = req.headers?.cookie;
  if (typeof header !== "string" || !header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    if (!value) return null;
    try { return decodeURIComponent(value); } catch { return null; }
  }
  return null;
}

export function getSessionToken(req) {
  return getCookie(req, SESSION_COOKIE);
}

export function isSecureRequest(req, env = process.env) {
  const forwarded = req.headers?.["x-forwarded-proto"];
  if (typeof forwarded === "string" && forwarded.split(",")[0].trim().toLowerCase() === "https") return true;
  if (req.socket?.encrypted) return true;
  return env.VERCEL_ENV === "production";
}

export function buildSessionCookie(token, { secure = true, maxAgeSeconds = null } = {}) {
  const parts = [`${SESSION_COOKIE}=${token}`, "Path=/", "HttpOnly", "SameSite=Strict"];
  if (secure) parts.push("Secure");
  if (maxAgeSeconds !== null && maxAgeSeconds !== undefined) parts.push(`Max-Age=${Math.floor(maxAgeSeconds)}`);
  return parts.join("; ");
}

export function buildClearSessionCookie({ secure = true } = {}) {
  const parts = [`${SESSION_COOKIE}=`, "Path=/", "HttpOnly", "SameSite=Strict", "Max-Age=0", "Expires=Thu, 01 Jan 1970 00:00:00 GMT"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

// 浏览器发起的写请求会带 Origin；必须与当前站点（反代后的 Host / Proto）一致。
export function isSameOriginRequest(req) {
  const origin = req.headers?.origin;
  if (typeof origin !== "string" || !origin || origin === "null") return false;
  let parsed;
  try { parsed = new URL(origin); } catch { return false; }
  const rawHost = req.headers?.["x-forwarded-host"] ?? req.headers?.host;
  if (typeof rawHost !== "string" || !rawHost.trim()) return false;
  const host = rawHost.split(",")[0].trim();
  const rawProto = req.headers?.["x-forwarded-proto"];
  const proto = typeof rawProto === "string" && rawProto.trim()
    ? rawProto.split(",")[0].trim().toLowerCase()
    : (req.socket?.encrypted ? "https" : parsed.protocol.replace(":", "").toLowerCase());
  let expected;
  try { expected = new URL(proto + "://" + host); } catch { return false; }
  return parsed.protocol === expected.protocol && parsed.host === expected.host;
}

export function createSessionStore({ pool, now = Date.now } = {}) {
  if (!pool) throw new Error("session store requires a database pool");

  let schemaReady = null;
  async function setupSchema() {
    const client = await pool.connect();
    try {
      await client.query(
        "CREATE TABLE IF NOT EXISTS admin_sessions (token_hash CHAR(64) PRIMARY KEY, created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(), expires_at TIMESTAMP WITH TIME ZONE NOT NULL)"
      );
      await client.query("CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires_at ON admin_sessions (expires_at)");
    } finally { client.release(); }
  }
  function ensureSchema() {
    if (!schemaReady) {
      schemaReady = setupSchema().catch((err) => { schemaReady = null; throw err; });
    }
    return schemaReady;
  }

  return {
    async createSession(ttlMs) {
      if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error("invalid session ttl");
      await ensureSchema();
      const token = generateSessionToken();
      const expiresAt = new Date(now() + ttlMs);
      const client = await pool.connect();
      try {
        await client.query("DELETE FROM admin_sessions WHERE expires_at <= $1", [new Date(now()).toISOString()]);
        await client.query(
          "INSERT INTO admin_sessions (token_hash, expires_at) VALUES ($1, $2)",
          [hashSessionToken(token), expiresAt.toISOString()]
        );
      } finally { client.release(); }
      return { token, expiresAt };
    },

    async getSession(token) {
      if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return null;
      await ensureSchema();
      const tokenHash = hashSessionToken(token);
      const client = await pool.connect();
      try {
        const r = await client.query("SELECT expires_at FROM admin_sessions WHERE token_hash = $1", [tokenHash]);
        if (r.rows.length === 0) return null;
        const expiresAt = new Date(r.rows[0].expires_at);
        if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now()) {
          await client.query("DELETE FROM admin_sessions WHERE token_hash = $1", [tokenHash]);
          return null;
        }
        return { expiresAt };
      } finally { client.release(); }
    },

    async destroySession(token) {
      if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return;
      await ensureSchema();
      const client = await pool.connect();
      try {
        await client.query("DELETE FROM admin_sessions WHERE token_hash = $1", [hashSessionToken(token)]);
      } finally { client.release(); }
    }
  };
}
