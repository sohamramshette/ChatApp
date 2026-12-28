export const LOGIN_MAX_ATTEMPTS = 10;
export const LOGIN_WINDOW_SECONDS = 900;
export const REQUEST_COOLDOWN_SECONDS = 60;
export const CHECK_COOLDOWN_SECONDS = 5;
export const MAX_ON_DEMAND_SCANS = 8;
export const ON_DEMAND_MIN_INTERVAL_MS = 15_000;

const CODE_KEY = "code:latest";
const PENDING_KEY = "request:pending";
const REQUEST_COOLDOWN_KEY = "ratelimit:request";
const CHECK_COOLDOWN_KEY = "ratelimit:check";

function loginRateKey(ip) {
  return `ratelimit:login:${ip}`;
}

export function normalizeCode(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\s-]+/g, "");
  return /^\d{4,8}$/.test(cleaned) ? cleaned : null;
}

export async function getActiveCode(kv, nowMs = Date.now()) {
  const record = await kv.get(CODE_KEY, "json");
  if (!record || typeof record !== "object") return null;
  const value = typeof record.code === "string" ? record.code : record.value;
  if (
    typeof value !== "string" ||
    (record.source !== "email" && record.source !== "manual") ||
    !Number.isFinite(record.createdAt) ||
    !Number.isFinite(record.expiresAt)
  ) {
    return null;
  }
  if (nowMs >= record.expiresAt) return null;
  return {
    value,
    source: record.source,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
  };
}

export async function saveCode(kv, { code, source, createdAtMs, ttlSeconds, nowMs = Date.now() }) {
  const createdAt = Math.min(createdAtMs, nowMs);
  const expiresAt = createdAt + ttlSeconds * 1000;
  if (expiresAt <= nowMs) {
    return { ok: true, ignored: "expired" };
  }
  if (source === "email") {
    const existing = await getActiveCode(kv, nowMs);
    if (existing && existing.createdAt > createdAt) {
      return { ok: true, ignored: "older" };
    }
  }
  const kvTtl = Math.max(60, Math.ceil((expiresAt - nowMs) / 1000));
  const record = { code, source, createdAt, expiresAt };
  await kv.put(CODE_KEY, JSON.stringify(record), { expirationTtl: kvTtl });
  await kv.delete(PENDING_KEY);
  return {
    ok: true,
    code: {
      value: code,
      source,
      createdAt,
      expiresAt,
    },
  };
}

export async function clearCode(kv) {
  await kv.delete(CODE_KEY);
}

export async function getPendingRequest(kv) {
  const record = await kv.get(PENDING_KEY, "json");
  if (!record || typeof record !== "object" || !Number.isFinite(record.requestedAt)) {
    return null;
  }
  return {
    requestedAt: record.requestedAt,
    alertSent: Boolean(record.alertSent),
    alertSentAt: Number.isFinite(record.alertSentAt) ? record.alertSentAt : null,
    lastScanAt: Number.isFinite(record.lastScanAt) ? record.lastScanAt : 0,
    scanCount: Number.isFinite(record.scanCount) ? record.scanCount : 0,
  };
}

export async function savePendingRequest(kv, pending, ttlSeconds) {
  const kvTtl = Math.max(60, ttlSeconds);
  await kv.put(PENDING_KEY, JSON.stringify(pending), { expirationTtl: kvTtl });
}

export async function clearPendingRequest(kv) {
  await kv.delete(PENDING_KEY);
}

export async function isLoginRateLimited(kv, ip) {
  const raw = await kv.get(loginRateKey(ip));
  const count = Number.parseInt(String(raw ?? "0"), 10);
  return Number.isFinite(count) && count >= LOGIN_MAX_ATTEMPTS;
}

export async function recordLoginFailure(kv, ip) {
  const raw = await kv.get(loginRateKey(ip));
  const current = Number.parseInt(String(raw ?? "0"), 10);
  const next = (Number.isFinite(current) ? current : 0) + 1;
  await kv.put(loginRateKey(ip), String(next), { expirationTtl: LOGIN_WINDOW_SECONDS });
  return next;
}

export async function clearLoginFailures(kv, ip) {
  await kv.delete(loginRateKey(ip));
}

async function getCooldownRemaining(kv, key, cooldownSeconds, nowMs) {
  const raw = await kv.get(key);
  const startedAt = Number.parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(startedAt)) return 0;
  const remainingMs = startedAt + cooldownSeconds * 1000 - nowMs;
  if (remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / 1000);
}

async function setCooldown(kv, key, cooldownSeconds, nowMs) {
  await kv.put(key, String(nowMs), {
    expirationTtl: Math.max(60, cooldownSeconds),
  });
}

export async function getRequestCooldownRemaining(kv, nowMs = Date.now()) {
  return getCooldownRemaining(kv, REQUEST_COOLDOWN_KEY, REQUEST_COOLDOWN_SECONDS, nowMs);
}

export async function setRequestCooldown(kv, nowMs = Date.now()) {
  await setCooldown(kv, REQUEST_COOLDOWN_KEY, REQUEST_COOLDOWN_SECONDS, nowMs);
}

export async function getCheckCooldownRemaining(kv, nowMs = Date.now()) {
  return getCooldownRemaining(kv, CHECK_COOLDOWN_KEY, CHECK_COOLDOWN_SECONDS, nowMs);
}

export async function setCheckCooldown(kv, nowMs = Date.now()) {
  await setCooldown(kv, CHECK_COOLDOWN_KEY, CHECK_COOLDOWN_SECONDS, nowMs);
}
