import test from "node:test";
import assert from "node:assert/strict";
import {
  readConfig,
  constantTimeEqual,
  createSessionCookie,
  clearSessionCookie,
  verifySession,
  isSameOrigin,
  getClientIp,
  hasBearerSecret,
} from "../src/security.js";
import {
  LOGIN_MAX_ATTEMPTS,
  normalizeCode,
  getActiveCode,
  saveCode,
  clearCode,
  getPendingRequest,
  savePendingRequest,
  clearPendingRequest,
  isLoginRateLimited,
  recordLoginFailure,
  clearLoginFailures,
  getRequestCooldownRemaining,
  setRequestCooldown,
  CHECK_COOLDOWN_SECONDS,
  getCheckCooldownRemaining,
  setCheckCooldown,
} from "../src/store.js";
import { createMockKV } from "./helpers/mock-kv.js";

test("readConfig applies defaults and clamps TTLs to >= 60", () => {
  const cfg = readConfig({
    PARTNER_PASSCODE: "p",
    ADMIN_PASSCODE: "a",
    INGEST_SECRET: "i",
    SESSION_SECRET: "s",
    CODE_TTL_SECONDS: "10",
    REQUEST_TTL_SECONDS: "0",
  });
  assert.equal(cfg.codeTtlSeconds, 60);
  assert.equal(cfg.requestTtlSeconds, 60);
  assert.equal(cfg.resendFromEmail, "onboarding@resend.dev");
  assert.equal(cfg.appsScriptWebhookUrl, "");

  const defaults = readConfig({});
  assert.equal(defaults.codeTtlSeconds, 300);
  assert.equal(defaults.requestTtlSeconds, 600);
});

test("constantTimeEqual handles match, mismatch, length difference, and empties", async () => {
  assert.equal(await constantTimeEqual("secret-123", "secret-123"), true);
  assert.equal(await constantTimeEqual("secret-123", "secret-124"), false);
  assert.equal(await constantTimeEqual("short", "much-longer-secret"), false);
  assert.equal(await constantTimeEqual("", ""), false);
  assert.equal(await constantTimeEqual("secret", ""), false);
  assert.equal(await constantTimeEqual(null, "secret"), false);
});

test("session cookies sign, include Secure only on HTTPS, and verify strictly", async () => {
  const now = 1_700_000_000_000;
  const secret = "test-session-secret-xyz";

  const httpsCookie = await createSessionCookie("partner", secret, true, now);
  assert.match(httpsCookie, /^relay_session=/);
  assert.match(httpsCookie, /HttpOnly/);
  assert.match(httpsCookie, /SameSite=Strict/);
  assert.match(httpsCookie, /Path=\//);
  assert.match(httpsCookie, /Secure/);

  const httpCookie = await createSessionCookie("admin", secret, false, now);
  assert.doesNotMatch(httpCookie, /Secure/);

  const pair = httpsCookie.split(";")[0];
  const req = new Request("https://relay.example/api/code", {
    headers: { Cookie: pair },
  });
  const session = await verifySession(req, secret, now + 1000);
  assert.equal(session.role, "partner");
  assert.equal(session.iat, now);
  assert.equal(session.exp, now + 86_400_000);

  // Expired
  assert.equal(await verifySession(req, secret, now + 86_400_000), null);
  // Wrong secret
  assert.equal(await verifySession(req, "other-secret", now + 1000), null);

  // Tampered payload
  const token = pair.slice("relay_session=".length);
  const [payloadB64, sigB64] = token.split(".");
  const tamperedPayload = Buffer.from(
    JSON.stringify({ role: "admin", iat: now, exp: now + 86_400_000 }),
  ).toString("base64url");
  const tamperedReq = new Request("https://relay.example/api/admin/status", {
    headers: { Cookie: `relay_session=${tamperedPayload}.${sigB64}` },
  });
  assert.equal(await verifySession(tamperedReq, secret, now + 1000), null);

  // Tampered signature
  const flippedChar = sigB64[0] === "A" ? "B" : "A";
  const badSigReq = new Request("https://relay.example/api/code", {
    headers: { Cookie: `relay_session=${payloadB64}.${flippedChar}${sigB64.slice(1)}` },
  });
  assert.equal(await verifySession(badSigReq, secret, now + 1000), null);

  const cleared = clearSessionCookie(true);
  assert.match(cleared, /Max-Age=0/);
  assert.match(cleared, /Secure/);
});

test("isSameOrigin, getClientIp, and hasBearerSecret", async () => {
  assert.equal(isSameOrigin(new Request("https://relay.example/api/request", { method: "POST" })), true);
  assert.equal(
    isSameOrigin(
      new Request("https://relay.example/api/request", {
        method: "POST",
        headers: { Origin: "https://relay.example" },
      }),
    ),
    true,
  );
  assert.equal(
    isSameOrigin(
      new Request("https://relay.example/api/request", {
        method: "POST",
        headers: { Origin: "https://evil.example" },
      }),
    ),
    false,
  );

  assert.equal(
    getClientIp(
      new Request("https://relay.example", {
        headers: { "CF-Connecting-IP": "1.2.3.4", "X-Forwarded-For": "5.6.7.8" },
      }),
    ),
    "1.2.3.4",
  );
  assert.equal(
    getClientIp(
      new Request("https://relay.example", {
        headers: { "X-Forwarded-For": "5.6.7.8, 9.10.11.12" },
      }),
    ),
    "5.6.7.8",
  );
  assert.equal(getClientIp(new Request("https://relay.example")), "unknown");

  const bearerReq = new Request("https://relay.example/api/ingest/code", {
    headers: { Authorization: "Bearer my-ingest-secret" },
  });
  assert.equal(await hasBearerSecret(bearerReq, "my-ingest-secret"), true);
  assert.equal(await hasBearerSecret(bearerReq, "wrong-secret"), false);
  assert.equal(await hasBearerSecret(new Request("https://relay.example"), "my-ingest-secret"), false);
});

test("normalizeCode accepts 4-8 digits with spaces or hyphens and rejects junk", () => {
  assert.equal(normalizeCode("482 913"), "482913");
  assert.equal(normalizeCode("4829-1304"), "48291304");
  assert.equal(normalizeCode(" 1234 "), "1234");
  assert.equal(normalizeCode("123"), null);
  assert.equal(normalizeCode("123456789"), null);
  assert.equal(normalizeCode("482a13"), null);
  assert.equal(normalizeCode(""), null);
  assert.equal(normalizeCode(123456), null);
});

test("saveCode clamps future timestamp, enforces KV TTL >= 60, enforces exact expiry, ignores stale emails, and clears pending request", async () => {
  let now = 1_700_000_000_000;
  const kv = createMockKV(() => now);

  await savePendingRequest(
    kv,
    { requestedAt: now - 10_000, alertSent: false, alertSentAt: null, lastScanAt: now - 10_000, scanCount: 1 },
    600,
  );
  assert.ok(await getPendingRequest(kv));

  // Future timestamp clamped to now
  const clamped = await saveCode(kv, {
    code: "112233",
    source: "email",
    createdAtMs: now + 120_000,
    ttlSeconds: 300,
    nowMs: now,
  });
  assert.equal(clamped.code.createdAt, now);
  assert.equal(clamped.code.expiresAt, now + 300_000);
  // Pending request cleared on save
  assert.equal(await getPendingRequest(kv), null);

  // Stale email older than TTL is dropped without overwriting active code
  const stale = await saveCode(kv, {
    code: "999999",
    source: "email",
    createdAtMs: now - 301_000,
    ttlSeconds: 300,
    nowMs: now,
  });
  assert.deepEqual(stale, { ok: true, ignored: "expired" });
  assert.equal((await getActiveCode(kv, now)).value, "112233");

  // Clear active code before testing < 60s remaining TTL on a standalone email
  await clearCode(kv);
  // < 60s remaining still writes expirationTtl: 60 and expires accurately at expiresAt
  const almostExpired = await saveCode(kv, {
    code: "445566",
    source: "email",
    createdAtMs: now - 270_000,
    ttlSeconds: 300,
    nowMs: now,
  });
  assert.equal(kv._ttls.get("code:latest"), 60);
  assert.equal(almostExpired.code.expiresAt, now + 30_000);
  assert.equal((await getActiveCode(kv, now + 29_999)).value, "445566");
  assert.equal(await getActiveCode(kv, now + 30_000), null);

  await saveCode(kv, { code: "778899", source: "manual", createdAtMs: now, ttlSeconds: 300, nowMs: now });
  // Still-unexpired older email must NOT overwrite a newer active code
  const older = await saveCode(kv, {
    code: "123123",
    source: "email",
    createdAtMs: now - 60_000,
    ttlSeconds: 300,
    nowMs: now,
  });
  assert.deepEqual(older, { ok: true, ignored: "older" });
  assert.equal((await getActiveCode(kv, now)).value, "778899");

  await clearCode(kv);
  assert.equal(await getActiveCode(kv, now), null);
  await clearPendingRequest(kv);
});

test("login rate limiter blocks at 10 failures and clears on success", async () => {
  const now = 1_700_000_000_000;
  const kv = createMockKV(() => now);
  const ip = "203.0.113.7";

  for (let i = 1; i < LOGIN_MAX_ATTEMPTS; i++) {
    await recordLoginFailure(kv, ip);
    assert.equal(await isLoginRateLimited(kv, ip), false);
  }
  await recordLoginFailure(kv, ip);
  assert.equal(await isLoginRateLimited(kv, ip), true);

  await clearLoginFailures(kv, ip);
  assert.equal(await isLoginRateLimited(kv, ip), false);
});

test("request cooldown reports remaining seconds and expires after 60s", async () => {
  let now = 1_700_000_000_000;
  const kv = createMockKV(() => now);

  assert.equal(await getRequestCooldownRemaining(kv, now), 0);
  await setRequestCooldown(kv, now);
  assert.equal(await getRequestCooldownRemaining(kv, now + 15_000), 45);
  assert.equal(await getRequestCooldownRemaining(kv, now + 60_000), 0);
});

test("check cooldown stores KV TTL >= 60 and expires accurately after 5s", async () => {
  const now = 1_700_000_000_000;
  const kv = createMockKV(() => now);

  assert.equal(CHECK_COOLDOWN_SECONDS, 5);
  assert.equal(await getCheckCooldownRemaining(kv, now), 0);
  await setCheckCooldown(kv, now);
  assert.equal(kv._ttls.get("ratelimit:check"), 60);
  assert.equal(await getCheckCooldownRemaining(kv, now + 2_000), 3);
  assert.equal(await getCheckCooldownRemaining(kv, now + 5_000), 0);
});
