const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const SESSION_COOKIE_NAME = "relay_session";
export const SESSION_TTL_SECONDS = 86_400;

function parseTtl(raw, fallback) {
  const parsed = Number.parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(60, parsed);
}

export function readConfig(env = {}) {
  return {
    partnerPasscode: typeof env.PARTNER_PASSCODE === "string" ? env.PARTNER_PASSCODE : "",
    adminPasscode: typeof env.ADMIN_PASSCODE === "string" ? env.ADMIN_PASSCODE : "",
    ingestSecret: typeof env.INGEST_SECRET === "string" ? env.INGEST_SECRET : "",
    sessionSecret: typeof env.SESSION_SECRET === "string" ? env.SESSION_SECRET : "",
    appsScriptWebhookUrl:
      typeof env.APPS_SCRIPT_WEBHOOK_URL === "string" ? env.APPS_SCRIPT_WEBHOOK_URL.trim() : "",
    resendApiKey: typeof env.RESEND_API_KEY === "string" ? env.RESEND_API_KEY.trim() : "",
    alertToEmail: typeof env.ALERT_TO_EMAIL === "string" ? env.ALERT_TO_EMAIL.trim() : "",
    resendFromEmail:
      typeof env.RESEND_FROM_EMAIL === "string" && env.RESEND_FROM_EMAIL.trim()
        ? env.RESEND_FROM_EMAIL.trim()
        : "onboarding@resend.dev",
    codeTtlSeconds: parseTtl(env.CODE_TTL_SECONDS, 300),
    requestTtlSeconds: parseTtl(env.REQUEST_TTL_SECONDS, 600),
  };
}

export async function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length === 0 || b.length === 0) {
    return false;
  }
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(input) {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + "=".repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function createSessionCookie(role, secret, isHttps, nowMs = Date.now()) {
  if (role !== "partner" && role !== "admin") {
    throw new Error(`Invalid session role: ${role}`);
  }
  if (!secret) {
    throw new Error("SESSION_SECRET is required");
  }
  const payload = {
    role,
    iat: nowMs,
    exp: nowMs + SESSION_TTL_SECONDS * 1000,
  };
  const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadB64));
  const sigB64 = bytesToBase64Url(new Uint8Array(sig));

  const attrs = [
    `${SESSION_COOKIE_NAME}=${payloadB64}.${sigB64}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) attrs.push("Secure");
  return attrs.join("; ");
}

export function clearSessionCookie(isHttps) {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    "Max-Age=0",
  ];
  if (isHttps) attrs.push("Secure");
  return attrs.join("; ");
}

function getCookieValue(request, name) {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  const parts = header.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return part.slice(idx + 1).trim();
    }
  }
  return null;
}

export async function verifySession(request, secret, nowMs = Date.now()) {
  if (!secret) return null;
  const raw = getCookieValue(request, SESSION_COOKIE_NAME);
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const key = await importHmacKey(secret);
    const sigBytes = base64UrlToBytes(sigB64);
    const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(payloadB64));
    if (!valid) return null;

    const payload = JSON.parse(decoder.decode(base64UrlToBytes(payloadB64)));
    if (
      !payload ||
      typeof payload !== "object" ||
      (payload.role !== "partner" && payload.role !== "admin") ||
      !Number.isFinite(payload.iat) ||
      !Number.isFinite(payload.exp)
    ) {
      return null;
    }
    if (nowMs >= payload.exp) return null;
    return { role: payload.role, iat: payload.iat, exp: payload.exp };
  } catch {
    return null;
  }
}

export function isSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try {
    return origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export function getClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const forwarded = request.headers.get("X-Forwarded-For");
  if (forwarded && forwarded.trim()) {
    const first = forwarded.split(",")[0].trim();
    if (first) return first;
  }
  return "unknown";
}

export async function hasBearerSecret(request, expectedSecret) {
  if (!expectedSecret) return false;
  const auth = request.headers.get("Authorization");
  if (!auth || !auth.startsWith("Bearer ")) return false;
  const provided = auth.slice("Bearer ".length).trim();
  return constantTimeEqual(provided, expectedSecret);
}
