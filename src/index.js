import {
  clearSessionCookie,
  constantTimeEqual,
  createSessionCookie,
  getClientIp,
  hasBearerSecret,
  isSameOrigin,
  readConfig,
  verifySession,
} from "./security.js";
import {
  CHECK_COOLDOWN_SECONDS,
  MAX_ON_DEMAND_SCANS,
  REQUEST_COOLDOWN_SECONDS,
  clearCode,
  clearLoginFailures,
  getActiveCode,
  getCheckCooldownRemaining,
  getPendingRequest,
  getRequestCooldownRemaining,
  isLoginRateLimited,
  normalizeCode,
  recordLoginFailure,
  saveCode,
  savePendingRequest,
  setCheckCooldown,
  setRequestCooldown,
} from "./store.js";
import { callAppsScript, maybeTriggerOnDemandScan, sendResendAlert } from "./integrations.js";
import {
  ADMIN_JS,
  HTML_CSP,
  PARTNER_JS,
  ROBOTS_TXT,
  STYLES_CSS,
  renderAdminHtml,
  renderPartnerHtml,
} from "./ui.js";

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

function withHeaders(body, { status = 200, contentType = "text/plain; charset=utf-8", extra = {} } = {}) {
  return new Response(body, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": contentType,
      ...extra,
    },
  });
}

function json(data, status = 200, extra = {}) {
  return withHeaders(JSON.stringify(data), {
    status,
    contentType: "application/json; charset=utf-8",
    extra,
  });
}

async function readJsonBody(request) {
  try {
    const parsed = await request.json();
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

async function requireRole(request, config, allowedRoles) {
  const session = await verifySession(request, config.sessionSecret);
  if (!session) {
    return { error: json({ error: "Authentication required" }, 401) };
  }
  if (!allowedRoles.includes(session.role)) {
    return { error: json({ error: "Forbidden" }, 403) };
  }
  return { session };
}

function formatPendingSummary(pending, config) {
  if (!pending) return null;
  return {
    requestedAt: pending.requestedAt,
    autoChecking: Boolean(config.appsScriptWebhookUrl && pending.scanCount < MAX_ON_DEMAND_SCANS),
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();
    const isHttps = url.protocol === "https:";
    const config = readConfig(env);
    const kv = env.RELAY_KV;
    const nowMs = Date.now();

    if (pathname === "/robots.txt" && method === "GET") {
      return withHeaders(ROBOTS_TXT);
    }

    if (pathname === "/" && method === "GET") {
      return withHeaders(renderPartnerHtml(), {
        contentType: "text/html; charset=utf-8",
        extra: { "Content-Security-Policy": HTML_CSP },
      });
    }

    if (pathname === "/admin" && method === "GET") {
      return withHeaders(renderAdminHtml(), {
        contentType: "text/html; charset=utf-8",
        extra: { "Content-Security-Policy": HTML_CSP },
      });
    }

    if (pathname === "/styles.css" && method === "GET") {
      return withHeaders(STYLES_CSS, { contentType: "text/css; charset=utf-8" });
    }

    if (pathname === "/partner.js" && method === "GET") {
      return withHeaders(PARTNER_JS, { contentType: "application/javascript; charset=utf-8" });
    }

    if (pathname === "/admin.js" && method === "GET") {
      return withHeaders(ADMIN_JS, { contentType: "application/javascript; charset=utf-8" });
    }

    if (pathname === "/api/me" && method === "GET") {
      const session = await verifySession(request, config.sessionSecret, nowMs);
      return json({
        authenticated: Boolean(session),
        role: session ? session.role : null,
      });
    }

    if (pathname === "/api/login" && method === "POST") {
      if (!isSameOrigin(request)) {
        return json({ error: "Invalid origin" }, 403);
      }
      const ip = getClientIp(request);
      if (await isLoginRateLimited(kv, ip)) {
        return json({ error: "Too many attempts. Try again later." }, 429);
      }
      const body = await readJsonBody(request);
      if (!body) {
        return json({ error: "Invalid JSON body" }, 400);
      }
      const role = body.role === "admin" ? "admin" : body.role === "partner" ? "partner" : null;
      const passcode = typeof body.passcode === "string" ? body.passcode : "";
      if (!role || !passcode) {
        return json({ error: "Role and passcode are required" }, 400);
      }

      if (!config.sessionSecret || !config.partnerPasscode || !config.adminPasscode) {
        return json({ error: "Server auth is not configured" }, 503);
      }
      if (role === "admin" && (await constantTimeEqual(config.partnerPasscode, config.adminPasscode))) {
        return json({ error: "Admin passcode must differ from partner passcode" }, 503);
      }

      const expected = role === "admin" ? config.adminPasscode : config.partnerPasscode;
      const matched = await constantTimeEqual(passcode, expected);
      if (!matched) {
        await recordLoginFailure(kv, ip);
        return json({ error: "Invalid passcode" }, 401);
      }

      await clearLoginFailures(kv, ip);
      const cookie = await createSessionCookie(role, config.sessionSecret, isHttps, nowMs);
      return json({ ok: true, role }, 200, { "Set-Cookie": cookie });
    }

    if (pathname === "/api/logout" && method === "POST") {
      if (!isSameOrigin(request)) {
        return json({ error: "Invalid origin" }, 403);
      }
      return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie(isHttps) });
    }

    if (pathname === "/api/code" && method === "GET") {
      const auth = await requireRole(request, config, ["partner", "admin"]);
      if (auth.error) return auth.error;

      let code = await getActiveCode(kv, nowMs);
      let pending = await getPendingRequest(kv);

      if (!code && pending) {
        const scanned = await maybeTriggerOnDemandScan(kv, config, pending, nowMs);
        code = scanned.code;
        pending = scanned.pending;
      }

      return json({
        code,
        pendingRequest: formatPendingSummary(pending, config),
        serverTime: nowMs,
      });
    }

    if (pathname === "/api/code" && method === "DELETE") {
      const auth = await requireRole(request, config, ["partner", "admin"]);
      if (auth.error) return auth.error;
      if (!isSameOrigin(request)) {
        return json({ error: "Invalid origin" }, 403);
      }
      await clearCode(kv);
      return json({ ok: true });
    }

    if (pathname === "/api/check" && method === "POST") {
      const auth = await requireRole(request, config, ["partner", "admin"]);
      if (auth.error) return auth.error;
      if (!isSameOrigin(request)) {
        return json({ error: "Invalid origin" }, 403);
      }

      const retryAfterSeconds = await getCheckCooldownRemaining(kv, nowMs);
      if (retryAfterSeconds > 0) {
        return json({ error: "Please wait a moment before checking again", retryAfterSeconds }, 429);
      }
      await setCheckCooldown(kv, nowMs);

      if (config.appsScriptWebhookUrl) {
        const result = await callAppsScript(config, {
          action: "check_code",
          maxAgeMs: config.codeTtlSeconds * 1000,
          sendAlertIfMissing: false,
          includeProcessed: true,
          requestedAt: nowMs,
        });
        const checkNow = Date.now();
        if (result.ok && result.data.found === true) {
          const normalized = normalizeCode(result.data.code);
          const receivedAt =
            typeof result.data.receivedAt === "number" &&
            Number.isFinite(result.data.receivedAt) &&
            result.data.receivedAt > 0
              ? result.data.receivedAt
              : checkNow;
          if (normalized) {
            const saved = await saveCode(kv, {
              code: normalized,
              source: "email",
              createdAtMs: receivedAt,
              ttlSeconds: config.codeTtlSeconds,
              nowMs: checkNow,
            });
            if (saved.code) {
              return json({
                ok: true,
                found: true,
                code: saved.code,
                pendingRequest: null,
                onDemandConfigured: true,
                cooldownSeconds: CHECK_COOLDOWN_SECONDS,
                serverTime: checkNow,
              });
            }
          }
        }
      }

      const finalNow = Date.now();
      const [currentCode, currentPending] = await Promise.all([
        getActiveCode(kv, finalNow),
        getPendingRequest(kv),
      ]);
      return json({
        ok: true,
        found: false,
        code: currentCode,
        pendingRequest: formatPendingSummary(currentPending, config),
        onDemandConfigured: Boolean(config.appsScriptWebhookUrl),
        cooldownSeconds: CHECK_COOLDOWN_SECONDS,
        serverTime: finalNow,
      });
    }

    if (pathname === "/api/request" && method === "POST") {
      const auth = await requireRole(request, config, ["partner", "admin"]);
      if (auth.error) return auth.error;
      if (!isSameOrigin(request)) {
        return json({ error: "Invalid origin" }, 403);
      }

      const retryAfterSeconds = await getRequestCooldownRemaining(kv, nowMs);
      if (retryAfterSeconds > 0) {
        return json({ error: "Please wait before requesting again", retryAfterSeconds }, 429);
      }
      await setRequestCooldown(kv, nowMs);

      let appsScriptCalled = false;
      if (config.appsScriptWebhookUrl) {
        appsScriptCalled = true;
        const immediate = await callAppsScript(config, {
          action: "check_code",
          maxAgeMs: config.codeTtlSeconds * 1000,
          sendAlertIfMissing: false,
          requestedAt: nowMs,
        });
        if (immediate.ok && immediate.data.found === true) {
          const normalized = normalizeCode(immediate.data.code);
          const receivedAt =
            typeof immediate.data.receivedAt === "number" &&
            Number.isFinite(immediate.data.receivedAt) &&
            immediate.data.receivedAt > 0
              ? immediate.data.receivedAt
              : nowMs;
          if (normalized) {
            const saved = await saveCode(kv, {
              code: normalized,
              source: "email",
              createdAtMs: receivedAt,
              ttlSeconds: config.codeTtlSeconds,
              nowMs,
            });
            if (saved.code) {
              return json({
                ok: true,
                found: true,
                code: saved.code,
                alertMode: "auto",
              });
            }
          }
        }
      }

      const pending = {
        requestedAt: nowMs,
        alertSent: false,
        alertSentAt: null,
        lastScanAt: nowMs,
        scanCount: appsScriptCalled ? 1 : 0,
      };
      await savePendingRequest(kv, pending, config.requestTtlSeconds);

      let alertMode = "queued";
      const adminUrl = `${url.origin}/admin`;
      const resendOk = await sendResendAlert(config, adminUrl, nowMs);
      if (resendOk) {
        pending.alertSent = true;
        pending.alertSentAt = nowMs;
        await savePendingRequest(kv, pending, config.requestTtlSeconds);
        alertMode = "instant";
      } else if (config.appsScriptWebhookUrl) {
        const fallbackAlert = await callAppsScript(config, {
          action: "send_alert",
          requestedAt: nowMs,
        });
        if (fallbackAlert.ok && fallbackAlert.data.alertSent === true) {
          pending.alertSent = true;
          pending.alertSentAt = nowMs;
          await savePendingRequest(kv, pending, config.requestTtlSeconds);
          alertMode = "instant";
        }
      }

      return json({
        ok: true,
        found: false,
        alertMode,
        requestedAt: nowMs,
        autoChecking: Boolean(config.appsScriptWebhookUrl && pending.scanCount < MAX_ON_DEMAND_SCANS),
        cooldownSeconds: REQUEST_COOLDOWN_SECONDS,
      });
    }

    if (pathname === "/api/admin/code" && method === "POST") {
      const auth = await requireRole(request, config, ["admin"]);
      if (auth.error) return auth.error;
      if (!isSameOrigin(request)) {
        return json({ error: "Invalid origin" }, 403);
      }
      const body = await readJsonBody(request);
      const code = body ? normalizeCode(body.code) : null;
      if (!code) {
        return json({ error: "Enter a 4 to 8 digit numeric code" }, 400);
      }
      const saved = await saveCode(kv, {
        code,
        source: "manual",
        createdAtMs: nowMs,
        ttlSeconds: config.codeTtlSeconds,
        nowMs,
      });
      return json({ ok: true, code: saved.code });
    }

    if (pathname === "/api/admin/status" && method === "GET") {
      const auth = await requireRole(request, config, ["admin"]);
      if (auth.error) return auth.error;
      const [code, pending] = await Promise.all([getActiveCode(kv, nowMs), getPendingRequest(kv)]);
      return json({
        code,
        pendingRequest: pending
          ? { requestedAt: pending.requestedAt, alertSent: pending.alertSent }
          : null,
        instantAlertsConfigured: Boolean(config.resendApiKey && config.alertToEmail),
        onDemandCheckConfigured: Boolean(config.appsScriptWebhookUrl),
        serverTime: nowMs,
      });
    }

    if (pathname === "/api/ingest/code" && method === "POST") {
      if (!(await hasBearerSecret(request, config.ingestSecret))) {
        return json({ error: "Unauthorized" }, 401);
      }
      const body = await readJsonBody(request);
      const code = body ? normalizeCode(body.code) : null;
      if (!code) {
        return json({ error: "Invalid code" }, 400);
      }

      let createdAtMs = nowMs;
      if (body.receivedAt !== undefined) {
        if (
          typeof body.receivedAt !== "number" ||
          !Number.isFinite(body.receivedAt) ||
          body.receivedAt <= 0
        ) {
          return json({ error: "Invalid receivedAt timestamp" }, 400);
        }
        createdAtMs = body.receivedAt;
      }

      const saved = await saveCode(kv, {
        code,
        source: "email",
        createdAtMs,
        ttlSeconds: config.codeTtlSeconds,
        nowMs,
      });
      if (saved.ignored) {
        return json({ ok: true, ignored: saved.ignored });
      }
      return json({ ok: true, expiresAt: saved.code.expiresAt });
    }

    if (pathname === "/api/ingest/pending-request" && method === "GET") {
      if (!(await hasBearerSecret(request, config.ingestSecret))) {
        return json({ error: "Unauthorized" }, 401);
      }
      const pending = await getPendingRequest(kv);
      if (!pending || pending.alertSent) {
        return json({ pending: false });
      }
      return json({ pending: true, requestedAt: pending.requestedAt });
    }

    if (pathname === "/api/ingest/pending-request/ack" && method === "POST") {
      if (!(await hasBearerSecret(request, config.ingestSecret))) {
        return json({ error: "Unauthorized" }, 401);
      }
      const pending = await getPendingRequest(kv);
      if (pending && !pending.alertSent) {
        pending.alertSent = true;
        pending.alertSentAt = nowMs;
        await savePendingRequest(kv, pending, config.requestTtlSeconds);
      }
      return json({ ok: true });
    }

    return json({ error: "Not found" }, 404);
  },
};
