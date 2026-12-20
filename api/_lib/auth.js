import crypto from "node:crypto";

export function isPasswordConfigured(expected) {
  return typeof expected === "string" && expected.trim().length > 0;
}

// 比较定长摘要，避免明文比较带来的长度 / 前缀时序差异。
export function verifyPassword(candidate, expected) {
  if (!isPasswordConfigured(expected) || typeof candidate !== "string" || candidate.length === 0) {
    return false;
  }
  const a = crypto.createHash("sha256").update(candidate, "utf8").digest();
  const b = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}
