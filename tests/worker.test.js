import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { createMockKV } from "./helpers/mock-kv.js";

function makeEnv(overrides = {}) {
  return {
    RELAY_KV: createMockKV(),
    PARTNER_PASSCODE: "partner-pass-123",
    ADMIN_PASSCODE: "admin-pass-456",
    INGEST_SECRET: "ingest-secret-789",
    SESSION_SECRET: "session-secret-abc-def-0123456789",
    CODE_TTL_SECONDS: "300",
    REQUEST_TTL_SECONDS: "600",
    ...overrides,
  };
}

async function login(env, role, passcode, { ip = "198.51.100.1", origin = "https://relay.example" } = {}) {
  const res = await worker.fetch(
    new Request(`${origin}/api/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": ip,
        Origin: origin,
      },
      body: JSON.stringify({ role, passcode }),
    }),
    env,
  );
  const setCookie = res.headers.get("Set-Cookie") || "";
  const cookiePair = setCookie.split(";")[0];
  return { res, cookiePair, setCookie };
}

function withMockFetch(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.fetch = original;
    });
}

test("security headers and robots.txt are set strictly", async () => {
  const env = makeEnv();
  const robots = await worker.fetch(new Request("https://relay.example/robots.txt"), env);
  assert.equal(robots.status, 200);
  assert.equal(await robots.text(), "User-agent: *\nDisallow: /\n");
  assert.equal(robots.headers.get("Cache-Control"), "no-store");
  assert.equal(robots.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(robots.headers.get("X-Frame-Options"), "DENY");
  assert.equal(robots.headers.get("Referrer-Policy"), "no-referrer");

  const me = await worker.fetch(new Request("https://relay.example/api/me"), env);
  assert.equal(me.status, 200);
  assert.deepEqual(await me.json(), { authenticated: false, role: null });
  assert.equal(me.headers.get("Cache-Control"), "no-store");
});

test("login enforces role separation, equal-passcode guard, rate limits, and logout", async () => {
  const env = makeEnv();

  // Bad login counts toward rate limit
  for (let i = 0; i < 10; i++) {
    const attempt = await login(env, "partner", "wrong-pass", { ip: "198.51.100.9" });
    assert.equal(attempt.res.status, 401);
  }
  const blocked = await login(env, "partner", "partner-pass-123", { ip: "198.51.100.9" });
  assert.equal(blocked.res.status, 429);

  // Valid partner login from a different IP
  const partner = await login(env, "partner", "partner-pass-123", { ip: "198.51.100.2" });
  assert.equal(partner.res.status, 200);
  assert.match(partner.setCookie, /HttpOnly/);
  assert.match(partner.setCookie, /SameSite=Strict/);
  assert.match(partner.setCookie, /Secure/);

  // Partner cannot access admin routes
  assert.equal(
    (
      await worker.fetch(
        new Request("https://relay.example/api/admin/status", {
          headers: { Cookie: partner.cookiePair },
        }),
        env,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await worker.fetch(
        new Request("https://relay.example/api/admin/code", {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: partner.cookiePair },
          body: JSON.stringify({ code: "123456" }),
        }),
        env,
      )
    ).status,
    403,
  );

  // Admin cookie allowed on both admin and partner routes
  const admin = await login(env, "admin", "admin-pass-456", { ip: "198.51.100.3" });
  assert.equal(admin.res.status, 200);
  assert.equal(
    (
      await worker.fetch(
        new Request("https://relay.example/api/code", { headers: { Cookie: admin.cookiePair } }),
        env,
      )
    ).status,
    200,
  );

  // Equal passcodes fail closed for admin login
  const badEnv = makeEnv({ ADMIN_PASSCODE: "partner-pass-123" });
  const samePass = await login(badEnv, "admin", "partner-pass-123");
  assert.equal(samePass.res.status, 503);

  // Unauthenticated and tampered cookies get 401
  assert.equal(
    (await worker.fetch(new Request("https://relay.example/api/code"), env)).status,
    401,
  );
  assert.equal(
    (
      await worker.fetch(
        new Request("https://relay.example/api/code", {
          headers: { Cookie: "relay_session=bad.token" },
        }),
        env,
      )
    ).status,
    401,
  );

  // Logout clears cookie
  const logoutRes = await worker.fetch(
    new Request("https://relay.example/api/logout", {
      method: "POST",
      headers: { Cookie: partner.cookiePair, Origin: "https://relay.example" },
    }),
    env,
  );
  assert.equal(logoutRes.status, 200);
  assert.match(logoutRes.headers.get("Set-Cookie"), /Max-Age=0/);
});

test("mutating cookie routes reject cross-origin CSRF requests", async () => {
  const env = makeEnv();
  const { cookiePair } = await login(env, "admin", "admin-pass-456");

  const crossReq = await worker.fetch(
    new Request("https://relay.example/api/request", {
      method: "POST",
      headers: { Cookie: cookiePair, Origin: "https://attacker.example" },
    }),
    env,
  );
  assert.equal(crossReq.status, 403);

  const crossDel = await worker.fetch(
    new Request("https://relay.example/api/code", {
      method: "DELETE",
      headers: { Cookie: cookiePair, Origin: "https://attacker.example" },
    }),
    env,
  );
  assert.equal(crossDel.status, 403);

  const crossAdmin = await worker.fetch(
    new Request("https://relay.example/api/admin/code", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookiePair,
        Origin: "https://attacker.example",
      },
      body: JSON.stringify({ code: "123456" }),
    }),
    env,
  );
  assert.equal(crossAdmin.status, 403);
});

test("ingest routes enforce Bearer auth, validate receivedAt, keep KV TTL >= 60, and clear pending requests", async () => {
  const now = Date.now();
  const env = makeEnv();
  const { cookiePair: partnerCookie } = await login(env, "partner", "partner-pass-123");

  // Missing / invalid Bearer token
  assert.equal(
    (
      await worker.fetch(
        new Request("https://relay.example/api/ingest/code", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: "123456" }),
        }),
        env,
      )
    ).status,
    401,
  );

  // Invalid code and malformed receivedAt
  const badCode = await worker.fetch(
    new Request("https://relay.example/api/ingest/code", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer ingest-secret-789",
      },
      body: JSON.stringify({ code: "abc" }),
    }),
    env,
  );
  assert.equal(badCode.status, 400);

  const badTs = await worker.fetch(
    new Request("https://relay.example/api/ingest/code", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer ingest-secret-789",
      },
      body: JSON.stringify({ code: "123456", receivedAt: "not-a-number" }),
    }),
    env,
  );
  assert.equal(badTs.status, 400);

  // Valid near-expiry email code (270s old -> 30s remaining, KV TTL clamped to 60)
  const freshIngest = await worker.fetch(
    new Request("https://relay.example/api/ingest/code", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer ingest-secret-789",
      },
      body: JSON.stringify({ code: "482913", receivedAt: now - 270_000 }),
    }),
    env,
  );
  assert.equal(freshIngest.status, 200);
  assert.equal(env.RELAY_KV._ttls.get("code:latest"), 60);

  // Stale email code is ignored without overwriting active code
  const staleIngest = await worker.fetch(
    new Request("https://relay.example/api/ingest/code", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer ingest-secret-789",
      },
      body: JSON.stringify({ code: "999999", receivedAt: now - 400_000 }),
    }),
    env,
  );
  assert.deepEqual(await staleIngest.json(), { ok: true, ignored: "expired" });

  const codeView = await (
    await worker.fetch(
      new Request("https://relay.example/api/code", { headers: { Cookie: partnerCookie } }),
      env,
    )
  ).json();
  assert.equal(codeView.code.value, "482913");
  assert.equal(codeView.code.source, "email");

  // Pending request + ack flow
  await env.RELAY_KV.put(
    "request:pending",
    JSON.stringify({ requestedAt: now, alertSent: false, alertSentAt: null, lastScanAt: now, scanCount: 0 }),
    { expirationTtl: 600 },
  );
  const pending1 = await (
    await worker.fetch(
      new Request("https://relay.example/api/ingest/pending-request", {
        headers: { Authorization: "Bearer ingest-secret-789" },
      }),
      env,
    )
  ).json();
  assert.equal(pending1.pending, true);

  await worker.fetch(
    new Request("https://relay.example/api/ingest/pending-request/ack", {
      method: "POST",
      headers: { Authorization: "Bearer ingest-secret-789" },
    }),
    env,
  );
  const pending2 = await (
    await worker.fetch(
      new Request("https://relay.example/api/ingest/pending-request", {
        headers: { Authorization: "Bearer ingest-secret-789" },
      }),
      env,
    )
  ).json();
  assert.equal(pending2.pending, false);
});

test("POST /api/request returns fresh code immediately from Apps Script without sending alert email", async () => {
  const env = makeEnv({
    APPS_SCRIPT_WEBHOOK_URL: "https://script.google.com/macros/s/demo/exec",
    RESEND_API_KEY: "re_test_key",
    ALERT_TO_EMAIL: "owner@gmail.com",
  });
  const { cookiePair } = await login(env, "partner", "partner-pass-123");
  const calledUrls = [];

  await withMockFetch(
    async (url, init) => {
      calledUrls.push(String(url));
      assert.equal(String(url), env.APPS_SCRIPT_WEBHOOK_URL);
      const body = JSON.parse(init.body);
      assert.equal(body.secret, env.INGEST_SECRET);
      assert.equal(body.action, "check_code");
      return new Response(
        JSON.stringify({ ok: true, found: true, code: "654321", receivedAt: Date.now() - 5_000 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
    async () => {
      const res = await worker.fetch(
        new Request("https://relay.example/api/request", {
          method: "POST",
          headers: { Cookie: cookiePair, Origin: "https://relay.example" },
        }),
        env,
      );
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.found, true);
      assert.equal(data.alertMode, "auto");
      assert.equal(data.code.value, "654321");
    },
  );

  // Resend was never called because the code was already ready
  assert.deepEqual(calledUrls, [env.APPS_SCRIPT_WEBHOOK_URL]);
});

test("POST /api/request sends Resend alert (no code in body) when Apps Script finds nothing, and enforces 60s cooldown", async () => {
  const env = makeEnv({
    APPS_SCRIPT_WEBHOOK_URL: "https://script.google.com/macros/s/demo/exec",
    RESEND_API_KEY: "re_test_key",
    ALERT_TO_EMAIL: "owner@gmail.com",
  });
  const { cookiePair } = await login(env, "partner", "partner-pass-123");
  let resendBody = null;

  await withMockFetch(
    async (url, init) => {
      if (String(url) === env.APPS_SCRIPT_WEBHOOK_URL) {
        return new Response(JSON.stringify({ ok: true, found: false, alertSent: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (String(url) === "https://api.resend.com/emails") {
        resendBody = JSON.parse(init.body);
        return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
    async () => {
      const res = await worker.fetch(
        new Request("https://relay.example/api/request", {
          method: "POST",
          headers: { Cookie: cookiePair, Origin: "https://relay.example" },
        }),
        env,
      );
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.found, false);
      assert.equal(data.alertMode, "instant");
      assert.equal(data.autoChecking, true);
      assert.equal("ALERT_TO_EMAIL" in data, false);
      assert.match(resendBody.text, /https:\/\/relay\.example\/admin/);

      // Immediate second request hits 60s cooldown
      const second = await worker.fetch(
        new Request("https://relay.example/api/request", {
          method: "POST",
          headers: { Cookie: cookiePair, Origin: "https://relay.example" },
        }),
        env,
      );
      assert.equal(second.status, 429);
      const errData = await second.json();
      assert.ok(errData.retryAfterSeconds > 0);
    },
  );
});

test("POST /api/request falls back to Apps Script send_alert or queued mode when upstream fails without leaking details", async () => {
  const env = makeEnv({
    APPS_SCRIPT_WEBHOOK_URL: "https://script.google.com/macros/s/demo/exec",
    RESEND_API_KEY: "re_test_key",
    ALERT_TO_EMAIL: "owner@gmail.com",
  });
  const { cookiePair } = await login(env, "partner", "partner-pass-123");
  const actions = [];

  await withMockFetch(
    async (url, init) => {
      if (String(url) === "https://api.resend.com/emails") {
        return new Response("secret-resend-error-body", { status: 500 });
      }
      const parsed = JSON.parse(init.body);
      actions.push(parsed.action);
      if (parsed.action === "check_code") {
        return new Response(JSON.stringify({ ok: true, found: false }), { status: 200 });
      }
      return new Response("internal-google-error", { status: 502 });
    },
    async () => {
      const res = await worker.fetch(
        new Request("https://relay.example/api/request", {
          method: "POST",
          headers: { Cookie: cookiePair, Origin: "https://relay.example" },
        }),
        env,
      );
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.doesNotMatch(text, /secret-resend-error-body/);
      assert.doesNotMatch(text, /internal-google-error/);
      assert.doesNotMatch(text, /owner@gmail\.com/);
      assert.doesNotMatch(text, /script\.google\.com/);
      const data = JSON.parse(text);
      assert.equal(data.alertMode, "queued");
    },
  );

  assert.deepEqual(actions, ["check_code", "send_alert"]);
  const pending = await env.RELAY_KV.get("request:pending", "json");
  assert.equal(pending.alertSent, false);
});

test("GET /api/code enforces 15s spacing and 8-scan cap on on-demand Apps Script burst checks", async () => {
  const env = makeEnv({
    APPS_SCRIPT_WEBHOOK_URL: "https://script.google.com/macros/s/demo/exec",
  });
  const { cookiePair } = await login(env, "partner", "partner-pass-123");
  const now = Date.now();
  let scanCalls = 0;

  await env.RELAY_KV.put(
    "request:pending",
    JSON.stringify({
      requestedAt: now - 30_000,
      alertSent: true,
      alertSentAt: now - 30_000,
      lastScanAt: now - 20_000,
      scanCount: 7,
    }),
    { expirationTtl: 600 },
  );

  await withMockFetch(
    async () => {
      scanCalls += 1;
      return new Response(JSON.stringify({ ok: true, found: false }), { status: 200 });
    },
    async () => {
      // 8th scan runs (>= 15s elapsed and scanCount was 7)
      await worker.fetch(
        new Request("https://relay.example/api/code", { headers: { Cookie: cookiePair } }),
        env,
      );
      // Wait 0ms: scanCount is now 8 -> must NOT scan again
      await worker.fetch(
        new Request("https://relay.example/api/code", { headers: { Cookie: cookiePair } }),
        env,
      );
    },
  );

  assert.equal(scanCalls, 1);

  // Also check 15s spacing guard when scanCount < 8
  await env.RELAY_KV.put(
    "request:pending",
    JSON.stringify({
      requestedAt: now - 10_000,
      alertSent: true,
      alertSentAt: now - 10_000,
      lastScanAt: now - 5_000,
      scanCount: 1,
    }),
    { expirationTtl: 600 },
  );
  await withMockFetch(
    async () => {
      scanCalls += 1;
      return new Response(JSON.stringify({ ok: true, found: false }), { status: 200 });
    },
    async () => {
      await worker.fetch(
        new Request("https://relay.example/api/code", { headers: { Cookie: cookiePair } }),
        env,
      );
    },
  );
  assert.equal(scanCalls, 1);
});

test("manual admin code submission and DELETE /api/code work cleanly", async () => {
  const env = makeEnv();
  const { cookiePair: adminCookie } = await login(env, "admin", "admin-pass-456");

  await env.RELAY_KV.put(
    "request:pending",
    JSON.stringify({
      requestedAt: Date.now(),
      alertSent: true,
      alertSentAt: Date.now(),
      lastScanAt: Date.now(),
      scanCount: 1,
    }),
    { expirationTtl: 600 },
  );

  const setRes = await worker.fetch(
    new Request("https://relay.example/api/admin/code", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminCookie,
        Origin: "https://relay.example",
      },
      body: JSON.stringify({ code: "482 913" }),
    }),
    env,
  );
  assert.equal(setRes.status, 200);
  const setData = await setRes.json();
  assert.equal(setData.code.value, "482913");
  assert.equal(setData.code.source, "manual");

  const status = await (
    await worker.fetch(
      new Request("https://relay.example/api/admin/status", {
        headers: { Cookie: adminCookie },
      }),
      env,
    )
  ).json();
  assert.equal(status.pendingRequest, null);
  assert.equal(status.code.value, "482913");
  assert.equal(status.instantAlertsConfigured, false);
  assert.equal(status.onDemandCheckConfigured, false);

  const delRes = await worker.fetch(
    new Request("https://relay.example/api/code", {
      method: "DELETE",
      headers: { Cookie: adminCookie, Origin: "https://relay.example" },
    }),
    env,
  );
  assert.equal(delRes.status, 200);

  const afterDel = await (
    await worker.fetch(
      new Request("https://relay.example/api/code", { headers: { Cookie: adminCookie } }),
      env,
    )
  ).json();
  assert.equal(afterDel.code, null);
});

test("UI pages enforce strict zero-inline CSP, noindex, valid static JS, and no innerHTML", async () => {
  const env = makeEnv();
  const expectedCsp =
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

  for (const [route, scriptSrc] of [
    ["/", "/partner.js"],
    ["/admin", "/admin.js"],
  ]) {
    const res = await worker.fetch(new Request(`https://relay.example${route}`), env);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Type"), "text/html; charset=utf-8");
    assert.equal(res.headers.get("Content-Security-Policy"), expectedCsp);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const html = await res.text();
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
    assert.match(html, /<link rel="stylesheet" href="\/styles\.css">/);
    assert.match(html, new RegExp(`<script src="${scriptSrc.replace(/\./g, "\\.")}" defer></script>`));
    assert.doesNotMatch(html, /<style\b/i);
    // Ensure no inline script body exists
    const inlineScripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].filter(
      (m) => m[1].trim().length > 0,
    );
    assert.equal(inlineScripts.length, 0);
  }

  const cssRes = await worker.fetch(new Request("https://relay.example/styles.css"), env);
  assert.equal(cssRes.status, 200);
  assert.equal(cssRes.headers.get("Content-Type"), "text/css; charset=utf-8");
  assert.equal(cssRes.headers.get("Cache-Control"), "no-store");

  for (const jsRoute of ["/partner.js", "/admin.js"]) {
    const jsRes = await worker.fetch(new Request(`https://relay.example${jsRoute}`), env);
    assert.equal(jsRes.status, 200);
    assert.equal(jsRes.headers.get("Content-Type"), "application/javascript; charset=utf-8");
    assert.equal(jsRes.headers.get("Cache-Control"), "no-store");
    const jsSource = await jsRes.text();
    assert.doesNotThrow(() => new Function(jsSource));
    assert.doesNotMatch(jsSource, /innerHTML/);
  }

  // Partner clipboard fallback must not use display:none (.hidden) and must check execCommand return value
  const partnerJs = await (await worker.fetch(new Request("https://relay.example/partner.js"), env)).text();
  const cssText = await cssRes.text();
  assert.match(cssText, /\.sr-only\s*\{/);
  assert.doesNotMatch(partnerJs, /helper\.className\s*=\s*"hidden"/);
  assert.match(partnerJs, /document\.execCommand\("copy"\)/);
  assert.match(partnerJs, /if\s*\(!document\.execCommand\("copy"\)\)/);
  // Sticky alertMode must survive render() instead of being overwritten by generic copy
  assert.match(partnerJs, /lastAlertMode/);
  // Partner page includes dedicated "Fetch latest code" button wired to /api/check
  const homeHtml = await (await worker.fetch(new Request("https://relay.example/"), env)).text();
  assert.match(homeHtml, /id="fetch-btn"/);
  assert.match(homeHtml, /id="fetch-newer-btn"/);
  assert.match(partnerJs, /\/api\/check/);
});

test("POST /api/check fetches latest Gmail code on demand without emailing, respects 5s cooldown, and blocks CSRF/unauth", async () => {
  const env = makeEnv({
    APPS_SCRIPT_WEBHOOK_URL: "https://script.google.com/macros/s/demo/exec",
    RESEND_API_KEY: "re_test_key",
    ALERT_TO_EMAIL: "owner@gmail.com",
  });

  // Unauthenticated -> 401
  assert.equal(
    (
      await worker.fetch(
        new Request("https://relay.example/api/check", { method: "POST" }),
        env,
      )
    ).status,
    401,
  );

  const { cookiePair } = await login(env, "partner", "partner-pass-123");

  // Cross-origin CSRF -> 403
  assert.equal(
    (
      await worker.fetch(
        new Request("https://relay.example/api/check", {
          method: "POST",
          headers: { Cookie: cookiePair, Origin: "https://evil.example" },
        }),
        env,
      )
    ).status,
    403,
  );

  // Calls Apps Script with sendAlertIfMissing: false and never calls Resend
  const seen = [];
  await withMockFetch(
    async (url, init) => {
      seen.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(
        JSON.stringify({ ok: true, found: true, code: "741852", receivedAt: Date.now() - 4_000 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
    async () => {
      const res = await worker.fetch(
        new Request("https://relay.example/api/check", {
          method: "POST",
          headers: { Cookie: cookiePair, Origin: "https://relay.example" },
        }),
        env,
      );
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.equal(data.found, true);
      assert.equal(data.code.value, "741852");
      assert.equal(data.cooldownSeconds, 5);

      // Immediate second click hits 5s cooldown
      const second = await worker.fetch(
        new Request("https://relay.example/api/check", {
          method: "POST",
          headers: { Cookie: cookiePair, Origin: "https://relay.example" },
        }),
        env,
      );
      assert.equal(second.status, 429);
      const err = await second.json();
      assert.ok(err.retryAfterSeconds >= 1 && err.retryAfterSeconds <= 5);
    },
  );

  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, env.APPS_SCRIPT_WEBHOOK_URL);
  assert.equal(seen[0].body.action, "check_code");
  assert.equal(seen[0].body.sendAlertIfMissing, false);
  assert.equal(seen[0].body.includeProcessed, true);

  // Clear cooldown and verify found:false preserves existing active code and does not create request:pending
  await env.RELAY_KV.delete("ratelimit:check");
  await withMockFetch(
    async () =>
      new Response(JSON.stringify({ ok: true, found: false, alertSent: false }), { status: 200 }),
    async () => {
      const res = await worker.fetch(
        new Request("https://relay.example/api/check", {
          method: "POST",
          headers: { Cookie: cookiePair, Origin: "https://relay.example" },
        }),
        env,
      );
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.found, false);
      assert.equal(data.code.value, "741852");
      assert.equal(data.pendingRequest, null);
    },
  );
});

test("on-demand scan does not overwrite manual code or resurrect cleared pending request", async () => {
  const env = makeEnv({
    APPS_SCRIPT_WEBHOOK_URL: "https://script.google.com/macros/s/demo/exec",
  });
  const { cookiePair: partnerCookie } = await login(env, "partner", "partner-pass-123");
  const { cookiePair: adminCookie } = await login(env, "admin", "admin-pass-456");
  const now = Date.now();

  await env.RELAY_KV.put(
    "request:pending",
    JSON.stringify({
      requestedAt: now - 30_000,
      alertSent: false,
      alertSentAt: null,
      lastScanAt: now - 20_000,
      scanCount: 1,
    }),
    { expirationTtl: 600 },
  );

  // While Apps Script scan is in flight, owner manually submits a code (which deletes request:pending)
  await withMockFetch(
    async () => {
      await worker.fetch(
        new Request("https://relay.example/api/admin/code", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: adminCookie,
            Origin: "https://relay.example",
          },
          body: JSON.stringify({ code: "888888" }),
        }),
        env,
      );
      return new Response(JSON.stringify({ ok: true, found: false, alertSent: true }), { status: 200 });
    },
    async () => {
      const res = await worker.fetch(
        new Request("https://relay.example/api/code", { headers: { Cookie: partnerCookie } }),
        env,
      );
      const data = await res.json();
      assert.equal(data.code.value, "888888");
      assert.equal(data.pendingRequest, null);
    },
  );

  // request:pending must NOT have been resurrected by the stale scan response
  assert.equal(await env.RELAY_KV.get("request:pending"), null);

  // Also test stale email code returned during in-flight scan does NOT overwrite newer manual code
  await env.RELAY_KV.delete("code:latest");
  await env.RELAY_KV.put(
    "request:pending",
    JSON.stringify({
      requestedAt: now - 30_000,
      alertSent: true,
      alertSentAt: now - 30_000,
      lastScanAt: now - 20_000,
      scanCount: 1,
    }),
    { expirationTtl: 600 },
  );
  await withMockFetch(
    async () => {
      await worker.fetch(
        new Request("https://relay.example/api/admin/code", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: adminCookie,
            Origin: "https://relay.example",
          },
          body: JSON.stringify({ code: "999111" }),
        }),
        env,
      );
      return new Response(
        JSON.stringify({ ok: true, found: true, code: "111222", receivedAt: now - 60_000 }),
        { status: 200 },
      );
    },
    async () => {
      const res = await worker.fetch(
        new Request("https://relay.example/api/code", { headers: { Cookie: partnerCookie } }),
        env,
      );
      const data = await res.json();
      assert.equal(data.code.value, "999111");
      assert.equal(data.pendingRequest, null);
    },
  );
});
