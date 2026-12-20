import { isPasswordConfigured, verifyPassword } from "./auth.js";
import { createRateLimiter, getClientKey } from "./rate-limit.js";
import {
  SESSION_TTL_MS,
  SESSION_SHORT_TTL_MS,
  getSessionToken,
  isSecureRequest,
  isSameOriginRequest,
  buildSessionCookie,
  buildClearSessionCookie
} from "./sessions.js";

export function createAuthHandler({ sessions, env = process.env, limiter = createRateLimiter(), now = Date.now } = {}) {
  if (!sessions) throw new Error("auth handler requires a session store");

  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method === "OPTIONS") return res.status(204).end();

    try {
      if (req.method === "GET") {
        const token = getSessionToken(req);
        const session = token ? await sessions.getSession(token) : null;
        if (!session) return res.status(200).json({ authenticated: false });
        const expiresAt = session.expiresAt instanceof Date ? session.expiresAt : new Date(session.expiresAt);
        return res.status(200).json({ authenticated: true, expiresAt: expiresAt.toISOString() });
      }

      if (req.method !== "POST") return res.status(405).json({ error: "方法不允许" });
      if (!isSameOriginRequest(req)) return res.status(403).json({ error: "请求来源不合法" });

      const action = req.body?.action;
      if (action === "login") {
        if (!isPasswordConfigured(env.BLOG_PASSWORD)) {
          return res.status(503).json({ error: "服务端未配置管理密码" });
        }
        const clientKey = getClientKey(req);
        const retryAfter = limiter.retryAfterSeconds(clientKey);
        if (retryAfter > 0) {
          res.setHeader("Retry-After", String(retryAfter));
          return res.status(429).json({ error: "密码错误次数过多，请稍后再试" });
        }
        if (!verifyPassword(req.body?.password, env.BLOG_PASSWORD)) {
          limiter.recordFailure(clientKey);
          return res.status(401).json({ error: "密码错误" });
        }
        limiter.reset(clientKey);

        const remember = req.body?.remember !== false;
        const ttlMs = remember ? SESSION_TTL_MS : SESSION_SHORT_TTL_MS;
        const { token, expiresAt } = await sessions.createSession(ttlMs);
        res.setHeader("Set-Cookie", buildSessionCookie(token, {
          secure: isSecureRequest(req, env),
          maxAgeSeconds: remember ? Math.floor(ttlMs / 1000) : null
        }));
        return res.status(200).json({ authenticated: true, expiresAt: expiresAt.toISOString(), remember });
      }

      if (action === "logout") {
        const token = getSessionToken(req);
        if (token) await sessions.destroySession(token);
        res.setHeader("Set-Cookie", buildClearSessionCookie({ secure: isSecureRequest(req, env) }));
        return res.status(200).json({ authenticated: false });
      }

      return res.status(400).json({ error: "未知操作" });
    } catch (err) {
      console.error("Auth API Error:", err);
      return res.status(500).json({ error: "服务器内部错误" });
    }
  };
}
