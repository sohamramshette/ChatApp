import {
  MAX_ON_DEMAND_SCANS,
  ON_DEMAND_MIN_INTERVAL_MS,
  getActiveCode,
  getPendingRequest,
  normalizeCode,
  saveCode,
  savePendingRequest,
} from "./store.js";

const APPS_SCRIPT_TIMEOUT_MS = 8_000;
const RESEND_TIMEOUT_MS = 6_000;

export async function callAppsScript(
  config,
  payload,
  fetchFn = globalThis.fetch,
  timeoutMs = APPS_SCRIPT_TIMEOUT_MS,
) {
  if (!config.appsScriptWebhookUrl || !config.ingestSecret || typeof fetchFn !== "function") {
    return { ok: false };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(config.appsScriptWebhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "follow",
      body: JSON.stringify({ ...payload, secret: config.ingestSecret }),
      signal: controller.signal,
    });
    if (!res || !res.ok) {
      return { ok: false };
    }
    const text = await res.text();
    const data = JSON.parse(text);
    if (!data || typeof data !== "object" || data.ok !== true) {
      return { ok: false };
    }
    return { ok: true, data };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function sendResendAlert(
  config,
  adminUrl,
  requestedAt,
  fetchFn = globalThis.fetch,
  timeoutMs = RESEND_TIMEOUT_MS,
) {
  if (!config.resendApiKey || !config.alertToEmail || typeof fetchFn !== "function") {
    return false;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const when = new Date(requestedAt).toUTCString();
    const body =
      "A login code was requested.\n\n" +
      `Requested at: ${when}\n` +
      "Open owner panel to paste a code manually if needed:\n" +
      `${adminUrl}\n\n` +
      "Note: Codes are never sent inside alert emails.";
    const res = await fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: config.resendFromEmail,
        to: [config.alertToEmail],
        subject: "[Code Relay] Login code requested",
        text: body,
      }),
      signal: controller.signal,
    });
    return Boolean(res && res.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function maybeTriggerOnDemandScan(
  kv,
  config,
  pending,
  nowMs,
  fetchFn = globalThis.fetch,
) {
  if (
    !config.appsScriptWebhookUrl ||
    !pending ||
    pending.scanCount >= MAX_ON_DEMAND_SCANS ||
    nowMs - pending.lastScanAt < ON_DEMAND_MIN_INTERVAL_MS
  ) {
    return { code: null, pending };
  }

  // Persist incremented scan counter before awaiting fetch to prevent duplicate concurrent scans.
  const updatedPending = {
    ...pending,
    lastScanAt: nowMs,
    scanCount: pending.scanCount + 1,
  };
  await savePendingRequest(kv, updatedPending, config.requestTtlSeconds);

  const result = await callAppsScript(
    config,
    {
      action: "check_code",
      maxAgeMs: config.codeTtlSeconds * 1000,
      sendAlertIfMissing: !updatedPending.alertSent,
      requestedAt: updatedPending.requestedAt,
    },
    fetchFn,
  );
  if (!result.ok) {
    const [latestCode, latestPending] = await Promise.all([
      getActiveCode(kv, nowMs),
      getPendingRequest(kv),
    ]);
    return { code: latestCode, pending: latestPending };
  }

  if (result.data.found === true) {
    const normalized = normalizeCode(result.data.code);
    const receivedAt =
      typeof result.data.receivedAt === "number" &&
      Number.isFinite(result.data.receivedAt) &&
      result.data.receivedAt > 0
        ? result.data.receivedAt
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
        return { code: saved.code, pending: null };
      }
    }
  }

  const [latestCode, latestPending] = await Promise.all([
    getActiveCode(kv, nowMs),
    getPendingRequest(kv),
  ]);
  if (latestCode || !latestPending) {
    return { code: latestCode, pending: latestCode ? null : latestPending };
  }

  if (result.data.alertSent === true && !latestPending.alertSent) {
    latestPending.alertSent = true;
    latestPending.alertSentAt = nowMs;
    await savePendingRequest(kv, latestPending, config.requestTtlSeconds);
  }

  return { code: null, pending: latestPending };
}
