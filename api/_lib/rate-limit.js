// 进程内的失败登录限流：实现简单，不依赖额外存储。
// 注意：Serverless 冷启动 / 多实例会重置计数，它只能减缓暴力尝试，
// 不能替代强密码；需要严格限流时应换成共享存储（如 Redis / Postgres）。
export function createRateLimiter({ maxFailures = 5, windowMs = 15 * 60 * 1000, now = Date.now, maxKeys = 2000 } = {}) {
  const failures = new Map();

  function recent(key, ts) {
    const list = (failures.get(key) || []).filter((t) => t > ts - windowMs);
    if (list.length) failures.set(key, list);
    else failures.delete(key);
    return list;
  }

  return {
    retryAfterSeconds(key) {
      const ts = now();
      const list = recent(key, ts);
      if (list.length < maxFailures) return 0;
      return Math.max(1, Math.ceil((list[0] + windowMs - ts) / 1000));
    },
    recordFailure(key) {
      const ts = now();
      const list = recent(key, ts);
      list.push(ts);
      failures.set(key, list);
      if (failures.size > maxKeys) {
        const oldest = failures.keys().next().value;
        if (oldest !== undefined) failures.delete(oldest);
      }
      return list.length;
    },
    reset(key) { failures.delete(key); }
  };
}

export function getClientKey(req) {
  const forwarded = req.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) return forwarded.split(",")[0].trim();
  return req.socket?.remoteAddress || req.connection?.remoteAddress || "unknown";
}
