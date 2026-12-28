export const ROBOTS_TXT = "User-agent: *\nDisallow: /\n";

export const HTML_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

export const STYLES_CSS = `
:root {
  color-scheme: light dark;
  --bg: #f6f7f9;
  --card: #ffffff;
  --border: #e2e5ea;
  --text: #14181f;
  --muted: #5d6675;
  --accent: #2563eb;
  --accent-hover: #1d4ed8;
  --accent-soft: #eff4ff;
  --warn-bg: #fff7ed;
  --warn-border: #fdba74;
  --warn-text: #9a3412;
  --ok-bg: #ecfdf5;
  --ok-text: #065f46;
  --err-text: #b91c1c;
  --danger-bg: #fef2f2;
  --danger-border: #fecaca;
  --danger-text: #991b1b;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f1217;
    --card: #171c24;
    --border: #27303d;
    --text: #f3f5f8;
    --muted: #98a2b3;
    --accent: #3b82f6;
    --accent-hover: #60a5fa;
    --accent-soft: #172554;
    --warn-bg: #2a1d10;
    --warn-border: #9a3412;
    --warn-text: #fdba74;
    --ok-bg: #0e241b;
    --ok-text: #6ee7b7;
    --err-text: #fca5a5;
    --danger-bg: #2a1414;
    --danger-border: #7f1d1d;
    --danger-text: #fca5a5;
  }
}

* {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  line-height: 1.5;
  min-height: 100vh;
}

body {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 20px 16px;
}

.shell {
  width: 100%;
  max-width: 420px;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
  padding: 0 2px;
}

.brand {
  font-size: 0.95rem;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.nav-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 24px 20px;
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.06);
}

.stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

h1 {
  margin: 0;
  font-size: 1.3rem;
  font-weight: 650;
  letter-spacing: -0.02em;
}

p {
  margin: 0;
}

.muted {
  color: var(--muted);
  font-size: 0.92rem;
}

.small {
  font-size: 0.82rem;
}

.center {
  text-align: center;
}

.label {
  display: block;
  font-size: 0.88rem;
  font-weight: 500;
  margin-bottom: 6px;
}

.input {
  width: 100%;
  min-height: 48px;
  padding: 12px 14px;
  font-size: 1rem;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 10px;
  outline: none;
}

.input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.input-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 1.25rem;
  letter-spacing: 0.14em;
  text-align: center;
}

.btn {
  width: 100%;
  min-height: 48px;
  padding: 12px 16px;
  border-radius: 10px;
  border: 1px solid transparent;
  font-size: 0.96rem;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.12s ease, opacity 0.12s ease;
}

.btn:disabled {
  opacity: 0.58;
  cursor: not-allowed;
}

.btn-primary {
  background: var(--accent);
  color: #ffffff;
}

.btn-primary:hover:not(:disabled) {
  background: var(--accent-hover);
}

.btn-secondary {
  background: var(--bg);
  color: var(--text);
  border-color: var(--border);
}

.btn-danger {
  background: var(--danger-bg);
  color: var(--danger-text);
  border-color: var(--danger-border);
}

.btn-link {
  background: transparent;
  border: none;
  color: var(--muted);
  font-size: 0.85rem;
  font-weight: 500;
  cursor: pointer;
  text-decoration: none;
  padding: 4px 6px;
}

.btn-link:hover {
  color: var(--text);
}

.row {
  display: flex;
  gap: 10px;
}

.row > .btn {
  flex: 1;
}

.code-box {
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 20px 12px;
  text-align: center;
}

.code-digits {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 2.35rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  user-select: all;
}

.badge {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 600;
  background: var(--accent-soft);
  color: var(--accent);
}

.countdown-bar {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  overflow: hidden;
  border: none;
  background: var(--border);
  appearance: none;
}

.countdown-bar::-webkit-progress-bar {
  background: var(--border);
  border-radius: 999px;
}

.countdown-bar::-webkit-progress-value {
  background: var(--accent);
  border-radius: 999px;
}

.countdown-bar::-moz-progress-bar {
  background: var(--accent);
  border-radius: 999px;
}

.banner {
  padding: 12px 14px;
  border-radius: 10px;
  font-size: 0.88rem;
  font-weight: 500;
}

.banner-warn {
  background: var(--warn-bg);
  border: 1px solid var(--warn-border);
  color: var(--warn-text);
}

.banner-ok {
  background: var(--ok-bg);
  color: var(--ok-text);
}

.error {
  color: var(--err-text);
  font-size: 0.86rem;
  min-height: 1.2em;
}

.divider {
  border: none;
  border-top: 1px solid var(--border);
  margin: 4px 0;
}

.footer-status {
  margin-top: 12px;
  text-align: center;
  color: var(--muted);
  font-size: 0.8rem;
}

.hidden {
  display: none;
}

.sr-only {
  position: fixed;
  left: -9999px;
  top: 0;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
`;

export const PARTNER_JS = `
(function () {
  "use strict";

  var lockCard = document.getElementById("lock-card");
  var appCard = document.getElementById("app-card");
  var lockBtn = document.getElementById("lock-btn");
  var loginForm = document.getElementById("login-form");
  var passcodeInput = document.getElementById("passcode-input");
  var loginError = document.getElementById("login-error");
  var waitingState = document.getElementById("waiting-state");
  var codeState = document.getElementById("code-state");
  var codeDigits = document.getElementById("code-digits");
  var codeSource = document.getElementById("code-source");
  var codeTimer = document.getElementById("code-timer");
  var countdownBar = document.getElementById("countdown-bar");
  var copyBtn = document.getElementById("copy-btn");
  var clearBtn = document.getElementById("clear-btn");
  var fetchBtn = document.getElementById("fetch-btn");
  var fetchNewerBtn = document.getElementById("fetch-newer-btn");
  var fetchStatus = document.getElementById("fetch-status");
  var requestBtn = document.getElementById("request-btn");
  var requestStatus = document.getElementById("request-status");
  var actionError = document.getElementById("action-error");

  var activeCode = null;
  var pendingRequest = null;
  var clockOffsetMs = 0;
  var pollTimer = null;
  var tickTimer = null;
  var cooldownUntilMs = 0;
  var checkCooldownUntilMs = 0;
  var isCheckingNow = false;
  var copyResetTimer = null;
  var fetchStatusTimer = null;
  var lastAlertMode = null;

  function serverNow() {
    return Date.now() + clockOffsetMs;
  }

  function formatGrouped(raw) {
    if (raw.length === 6) return raw.slice(0, 3) + " " + raw.slice(3);
    if (raw.length === 8) return raw.slice(0, 4) + " " + raw.slice(4);
    return raw;
  }

  function formatDuration(totalSeconds) {
    var s = Math.max(0, Math.floor(totalSeconds));
    var mins = Math.floor(s / 60);
    var secs = s % 60;
    return String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
  }

  function showLocked() {
    stopLoops();
    activeCode = null;
    pendingRequest = null;
    lastAlertMode = null;
    checkCooldownUntilMs = 0;
    isCheckingNow = false;
    fetchStatus.classList.add("hidden");
    fetchStatus.textContent = "";
    lockCard.classList.remove("hidden");
    appCard.classList.add("hidden");
    lockBtn.classList.add("hidden");
    passcodeInput.value = "";
    loginError.textContent = "";
    actionError.textContent = "";
  }

  function showUnlocked() {
    lockCard.classList.add("hidden");
    appCard.classList.remove("hidden");
    lockBtn.classList.remove("hidden");
    startLoops();
    fetchCode();
  }

  function showFetchMessage(msg, autoHideMs) {
    if (fetchStatusTimer) {
      clearTimeout(fetchStatusTimer);
      fetchStatusTimer = null;
    }
    if (!msg) {
      fetchStatus.classList.add("hidden");
      fetchStatus.textContent = "";
      return;
    }
    fetchStatus.textContent = msg;
    fetchStatus.classList.remove("hidden");
    if (autoHideMs) {
      fetchStatusTimer = setTimeout(function () {
        fetchStatus.classList.add("hidden");
        fetchStatus.textContent = "";
      }, autoHideMs);
    }
  }

  function render() {
    var now = serverNow();
    if (activeCode && now >= activeCode.expiresAt) {
      activeCode = null;
    }

    var checkLeft = Math.max(0, Math.ceil((checkCooldownUntilMs - Date.now()) / 1000));
    if (isCheckingNow) {
      fetchBtn.disabled = true;
      fetchBtn.textContent = "Checking Gmail\u2026";
      fetchNewerBtn.disabled = true;
      fetchNewerBtn.textContent = "Checking Gmail\u2026";
    } else if (checkLeft > 0) {
      fetchBtn.disabled = true;
      fetchBtn.textContent = "Fetch latest code (" + checkLeft + "s)";
      fetchNewerBtn.disabled = true;
      fetchNewerBtn.textContent = "Fetch newer code (" + checkLeft + "s)";
    } else {
      fetchBtn.disabled = false;
      fetchBtn.textContent = "Fetch latest code";
      fetchNewerBtn.disabled = false;
      fetchNewerBtn.textContent = "Fetch newer code";
    }

    if (activeCode) {
      waitingState.classList.add("hidden");
      codeState.classList.remove("hidden");
      codeDigits.textContent = formatGrouped(activeCode.value);
      codeSource.textContent = activeCode.source === "manual" ? "Sent manually" : "From email";
      var totalMs = Math.max(1000, activeCode.expiresAt - activeCode.createdAt);
      var leftMs = Math.max(0, activeCode.expiresAt - now);
      codeTimer.textContent = "Expires in " + formatDuration(Math.ceil(leftMs / 1000));
      countdownBar.value = Math.max(0, Math.min(100, Math.round((leftMs / totalMs) * 100)));
    } else {
      codeState.classList.add("hidden");
      waitingState.classList.remove("hidden");
      var cooldownLeft = Math.max(0, Math.ceil((cooldownUntilMs - Date.now()) / 1000));
      if (cooldownLeft > 0) {
        requestBtn.disabled = true;
        requestBtn.textContent = "Alert sent \u00b7 wait " + cooldownLeft + "s";
      } else {
        requestBtn.disabled = false;
        requestBtn.textContent = "Need a code? (alert owner)";
      }

      if (pendingRequest) {
        requestStatus.classList.remove("hidden");
        if (lastAlertMode === "instant") {
          requestStatus.textContent = pendingRequest.autoChecking
            ? "Alert email sent \u2014 checking Gmail automatically."
            : "Alert email sent \u2014 waiting for a code.";
        } else if (lastAlertMode === "queued") {
          requestStatus.textContent = pendingRequest.autoChecking
            ? "Checking Gmail automatically\u2026 request queued."
            : "Request queued \u2014 waiting for a code.";
        } else {
          requestStatus.textContent = pendingRequest.autoChecking
            ? "Checking Gmail automatically\u2026 alert sent if needed."
            : "Request sent \u2014 waiting for a code.";
        }
      } else {
        lastAlertMode = null;
        requestStatus.classList.add("hidden");
        requestStatus.textContent = "";
      }
    }
  }

  function startLoops() {
    stopLoops();
    tickTimer = setInterval(render, 500);
    pollTimer = setInterval(function () {
      if (!document.hidden) fetchCode();
    }, 3000);
  }

  function stopLoops() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  async function fetchCode() {
    try {
      var res = await fetch("/api/code", { cache: "no-store" });
      if (res.status === 401) {
        showLocked();
        return;
      }
      if (!res.ok) return;
      var data = await res.json();
      if (typeof data.serverTime === "number") {
        clockOffsetMs = data.serverTime - Date.now();
      }
      activeCode = data.code || null;
      pendingRequest = data.pendingRequest || null;
      if (activeCode) {
        lastAlertMode = null;
        actionError.textContent = "";
      }
      render();
    } catch (_err) {
      // Quiet retry on next interval
    }
  }

  async function copyRawCode(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    var helper = document.createElement("textarea");
    helper.value = text;
    helper.setAttribute("readonly", "");
    helper.className = "sr-only";
    document.body.appendChild(helper);
    helper.select();
    try {
      if (!document.execCommand("copy")) {
        throw new Error("Copy failed");
      }
    } finally {
      document.body.removeChild(helper);
    }
  }

  loginForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    loginError.textContent = "";
    var passcode = passcodeInput.value;
    if (!passcode) {
      loginError.textContent = "Enter the passcode.";
      return;
    }
    try {
      var res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "partner", passcode: passcode }),
      });
      var data = await res.json();
      if (!res.ok) {
        loginError.textContent = data.error || "Unable to unlock.";
        return;
      }
      showUnlocked();
    } catch (_err) {
      loginError.textContent = "Connection error. Please try again.";
    }
  });

  lockBtn.addEventListener("click", async function () {
    try {
      await fetch("/api/logout", { method: "POST" });
    } catch (_err) {
      // Ignore network hiccup on logout
    }
    showLocked();
  });

  copyBtn.addEventListener("click", async function () {
    if (!activeCode) return;
    try {
      await copyRawCode(activeCode.value);
      copyBtn.textContent = "Copied!";
      if (copyResetTimer) clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(function () {
        copyBtn.textContent = "Copy";
      }, 1500);
    } catch (_err) {
      actionError.textContent = "Select the digits above to copy manually.";
    }
  });

  clearBtn.addEventListener("click", async function () {
    actionError.textContent = "";
    try {
      var res = await fetch("/api/code", { method: "DELETE" });
      if (res.status === 401) {
        showLocked();
        return;
      }
      if (!res.ok) {
        actionError.textContent = "Could not clear code.";
        return;
      }
      activeCode = null;
      render();
    } catch (_err) {
      actionError.textContent = "Connection error.";
    }
  });

  async function fetchLatestCode() {
    if (isCheckingNow) return;
    actionError.textContent = "";
    isCheckingNow = true;
    showFetchMessage("Checking Gmail for the latest code\u2026");
    render();
    try {
      var res = await fetch("/api/check", { method: "POST" });
      if (res.status === 401) {
        showLocked();
        return;
      }
      var data = await res.json();
      if (res.status === 429) {
        var wait = Number(data.retryAfterSeconds) || 5;
        checkCooldownUntilMs = Date.now() + wait * 1000;
        showFetchMessage("Wait " + wait + "s before checking again.", 3000);
        return;
      }
      if (!res.ok) {
        showFetchMessage("");
        actionError.textContent = data.error || "Could not check Gmail.";
        return;
      }
      if (typeof data.serverTime === "number") {
        clockOffsetMs = data.serverTime - Date.now();
      }
      checkCooldownUntilMs = Date.now() + (Number(data.cooldownSeconds) || 5) * 1000;
      activeCode = data.code || null;
      pendingRequest = data.pendingRequest || null;
      if (data.found && data.code) {
        lastAlertMode = null;
        showFetchMessage("Latest code loaded!", 4000);
      } else if (data.onDemandConfigured === false) {
        showFetchMessage("Auto Gmail check is not configured yet.", 4000);
      } else if (activeCode) {
        showFetchMessage("No newer code yet \u2014 still showing the latest.", 4000);
      } else {
        showFetchMessage("No new code found yet. Try again in a few seconds.", 4500);
      }
    } catch (_err) {
      showFetchMessage("");
      actionError.textContent = "Connection error. Please try again.";
    } finally {
      isCheckingNow = false;
      render();
    }
  }

  fetchBtn.addEventListener("click", fetchLatestCode);
  fetchNewerBtn.addEventListener("click", fetchLatestCode);

  requestBtn.addEventListener("click", async function () {
    actionError.textContent = "";
    requestBtn.disabled = true;
    requestBtn.textContent = "Checking\u2026";
    try {
      var res = await fetch("/api/request", { method: "POST" });
      if (res.status === 401) {
        showLocked();
        return;
      }
      var data = await res.json();
      if (res.status === 429) {
        var wait = Number(data.retryAfterSeconds) || 60;
        cooldownUntilMs = Date.now() + wait * 1000;
        actionError.textContent = "Please wait " + wait + "s before requesting again.";
        render();
        return;
      }
      if (!res.ok) {
        actionError.textContent = data.error || "Request failed.";
        render();
        return;
      }

      if (data.found && data.code) {
        activeCode = data.code;
        pendingRequest = null;
        lastAlertMode = null;
        render();
        return;
      }

      cooldownUntilMs = Date.now() + (Number(data.cooldownSeconds) || 60) * 1000;
      lastAlertMode = data.alertMode === "instant" ? "instant" : "queued";
      pendingRequest = {
        requestedAt: data.requestedAt,
        autoChecking: Boolean(data.autoChecking),
      };
      render();
    } catch (_err) {
      actionError.textContent = "Connection error. Please try again.";
      render();
    }
  });

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && !appCard.classList.contains("hidden")) {
      fetchCode();
    }
  });

  (async function init() {
    try {
      var res = await fetch("/api/me", { cache: "no-store" });
      if (!res.ok) {
        showLocked();
        return;
      }
      var data = await res.json();
      if (data.authenticated) {
        showUnlocked();
      } else {
        showLocked();
      }
    } catch (_err) {
      showLocked();
    }
  })();
})();
`;

export const ADMIN_JS = `
(function () {
  "use strict";

  var lockCard = document.getElementById("lock-card");
  var adminCard = document.getElementById("admin-card");
  var lockBtn = document.getElementById("lock-btn");
  var loginForm = document.getElementById("login-form");
  var passcodeInput = document.getElementById("passcode-input");
  var loginError = document.getElementById("login-error");
  var pendingBanner = document.getElementById("pending-banner");
  var manualForm = document.getElementById("manual-form");
  var manualInput = document.getElementById("manual-input");
  var manualError = document.getElementById("manual-error");
  var manualOk = document.getElementById("manual-ok");
  var activeBox = document.getElementById("active-box");
  var emptyActive = document.getElementById("empty-active");
  var codeDigits = document.getElementById("code-digits");
  var codeSource = document.getElementById("code-source");
  var codeTimer = document.getElementById("code-timer");
  var clearBtn = document.getElementById("clear-btn");
  var configFooter = document.getElementById("config-footer");

  var activeCode = null;
  var pendingRequest = null;
  var clockOffsetMs = 0;
  var pollTimer = null;
  var tickTimer = null;

  function serverNow() {
    return Date.now() + clockOffsetMs;
  }

  function formatGrouped(raw) {
    if (raw.length === 6) return raw.slice(0, 3) + " " + raw.slice(3);
    if (raw.length === 8) return raw.slice(0, 4) + " " + raw.slice(4);
    return raw;
  }

  function formatDuration(totalSeconds) {
    var s = Math.max(0, Math.floor(totalSeconds));
    var mins = Math.floor(s / 60);
    var secs = s % 60;
    return String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
  }

  function formatAgo(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var mins = Math.floor(s / 60);
    var secs = s % 60;
    if (mins > 0) return mins + "m " + secs + "s ago";
    return secs + "s ago";
  }

  function showLocked() {
    stopLoops();
    activeCode = null;
    pendingRequest = null;
    lastAlertMode = null;
    checkCooldownUntilMs = 0;
    isCheckingNow = false;
    fetchStatus.classList.add("hidden");
    fetchStatus.textContent = "";
    lockCard.classList.remove("hidden");
    adminCard.classList.add("hidden");
    lockBtn.classList.add("hidden");
    passcodeInput.value = "";
    loginError.textContent = "";
    manualError.textContent = "";
    manualOk.classList.add("hidden");
  }

  function showUnlocked() {
    lockCard.classList.add("hidden");
    adminCard.classList.remove("hidden");
    lockBtn.classList.remove("hidden");
    startLoops();
    fetchStatus();
  }

  function render() {
    var now = serverNow();
    if (activeCode && now >= activeCode.expiresAt) {
      activeCode = null;
    }

    if (pendingRequest) {
      pendingBanner.classList.remove("hidden");
      pendingBanner.textContent =
        "Code requested " + formatAgo(now - pendingRequest.requestedAt) + ".";
    } else {
      pendingBanner.classList.add("hidden");
      pendingBanner.textContent = "";
    }

    if (activeCode) {
      activeBox.classList.remove("hidden");
      emptyActive.classList.add("hidden");
      codeDigits.textContent = formatGrouped(activeCode.value);
      codeSource.textContent = activeCode.source === "manual" ? "Manual" : "Email";
      var leftSec = Math.ceil(Math.max(0, activeCode.expiresAt - now) / 1000);
      codeTimer.textContent = "Expires in " + formatDuration(leftSec);
    } else {
      activeBox.classList.add("hidden");
      emptyActive.classList.remove("hidden");
    }
  }

  function startLoops() {
    stopLoops();
    tickTimer = setInterval(render, 500);
    pollTimer = setInterval(function () {
      if (!document.hidden) fetchStatus();
    }, 3000);
  }

  function stopLoops() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  async function fetchStatus() {
    try {
      var res = await fetch("/api/admin/status", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        showLocked();
        return;
      }
      if (!res.ok) return;
      var data = await res.json();
      if (typeof data.serverTime === "number") {
        clockOffsetMs = data.serverTime - Date.now();
      }
      activeCode = data.code || null;
      pendingRequest = data.pendingRequest || null;
      var alertsLabel = data.instantAlertsConfigured ? "Resend instant alerts ON" : "Apps Script email fallback";
      var scanLabel = data.onDemandCheckConfigured ? "On-demand Gmail check ON" : "On-demand Gmail check OFF";
      configFooter.textContent = alertsLabel + " \u00b7 " + scanLabel;
      render();
    } catch (_err) {
      // Quiet retry on next interval
    }
  }

  loginForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    loginError.textContent = "";
    var passcode = passcodeInput.value;
    if (!passcode) {
      loginError.textContent = "Enter the admin passcode.";
      return;
    }
    try {
      var res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "admin", passcode: passcode }),
      });
      var data = await res.json();
      if (!res.ok) {
        loginError.textContent = data.error || "Unable to unlock.";
        return;
      }
      showUnlocked();
    } catch (_err) {
      loginError.textContent = "Connection error. Please try again.";
    }
  });

  lockBtn.addEventListener("click", async function () {
    try {
      await fetch("/api/logout", { method: "POST" });
    } catch (_err) {
      // Ignore network hiccup on logout
    }
    showLocked();
  });

  manualForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    manualError.textContent = "";
    manualOk.classList.add("hidden");
    var cleaned = manualInput.value.replace(/[\s-]+/g, "");
    if (!/^\d{4,8}$/.test(cleaned)) {
      manualError.textContent = "Enter 4 to 8 digits.";
      return;
    }
    try {
      var res = await fetch("/api/admin/code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: cleaned }),
      });
      if (res.status === 401 || res.status === 403) {
        showLocked();
        return;
      }
      var data = await res.json();
      if (!res.ok) {
        manualError.textContent = data.error || "Could not send code.";
        return;
      }
      manualInput.value = "";
      activeCode = data.code;
      pendingRequest = null;
      manualOk.textContent = "Code sent!";
      manualOk.classList.remove("hidden");
      render();
    } catch (_err) {
      manualError.textContent = "Connection error.";
    }
  });

  clearBtn.addEventListener("click", async function () {
    manualError.textContent = "";
    manualOk.classList.add("hidden");
    try {
      var res = await fetch("/api/code", { method: "DELETE" });
      if (res.status === 401 || res.status === 403) {
        showLocked();
        return;
      }
      if (!res.ok) {
        manualError.textContent = "Could not clear code.";
        return;
      }
      activeCode = null;
      render();
    } catch (_err) {
      manualError.textContent = "Connection error.";
    }
  });

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && !adminCard.classList.contains("hidden")) {
      fetchStatus();
    }
  });

  (async function init() {
    try {
      var res = await fetch("/api/me", { cache: "no-store" });
      if (!res.ok) {
        showLocked();
        return;
      }
      var data = await res.json();
      if (data.authenticated && data.role === "admin") {
        showUnlocked();
      } else {
        showLocked();
      }
    } catch (_err) {
      showLocked();
    }
  })();
})();
`;

export function renderPartnerHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Login Code</title>
  <link rel="stylesheet" href="/styles.css">
  <script src="/partner.js" defer></script>
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <span class="brand">Login Code</span>
      <div class="nav-actions">
        <button id="lock-btn" class="btn-link hidden" type="button">Lock</button>
      </div>
    </header>

    <section id="lock-card" class="card stack">
      <h1>Enter passcode</h1>
      <p class="muted">Unlock to view the latest login code.</p>
      <form id="login-form" class="stack">
        <div>
          <label class="label" for="passcode-input">Passcode</label>
          <input id="passcode-input" class="input" type="password" autocomplete="current-password" placeholder="Passcode" required>
        </div>
        <button class="btn btn-primary" type="submit">Unlock</button>
        <p id="login-error" class="error" role="alert"></p>
      </form>
    </section>

    <section id="app-card" class="card stack hidden">
      <div id="waiting-state" class="stack center">
        <h1>No active code</h1>
        <p class="muted">Tap fetch right after Instagram emails the code, or alert the owner if it came on WhatsApp.</p>
        <button id="fetch-btn" class="btn btn-primary" type="button">Fetch latest code</button>
        <button id="request-btn" class="btn btn-secondary" type="button">Need a code? (alert owner)</button>
        <p id="request-status" class="banner banner-ok hidden" role="status"></p>
      </div>

      <div id="code-state" class="stack hidden">
        <div class="center">
          <span id="code-source" class="badge">From email</span>
        </div>
        <div class="code-box">
          <div id="code-digits" class="code-digits">------</div>
        </div>
        <progress id="countdown-bar" class="countdown-bar" max="100" value="100"></progress>
        <p id="code-timer" class="muted small center">Expires in 05:00</p>
        <div class="row">
          <button id="copy-btn" class="btn btn-primary" type="button">Copy</button>
          <button id="clear-btn" class="btn btn-secondary" type="button">Got it &middot; Clear</button>
        </div>
        <button id="fetch-newer-btn" class="btn btn-secondary" type="button">Fetch newer code</button>
      </div>

      <p id="fetch-status" class="muted small center hidden" role="status"></p>
      <p id="action-error" class="error center" role="alert"></p>
    </section>
  </main>
</body>
</html>
`;
}

export function renderAdminHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Code Relay &middot; Owner</title>
  <link rel="stylesheet" href="/styles.css">
  <script src="/admin.js" defer></script>
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <span class="brand">Owner Panel</span>
      <div class="nav-actions">
        <a class="btn-link" href="/">Partner view</a>
        <button id="lock-btn" class="btn-link hidden" type="button">Lock</button>
      </div>
    </header>

    <section id="lock-card" class="card stack">
      <h1>Owner unlock</h1>
      <p class="muted">Enter your admin passcode to manage login codes.</p>
      <form id="login-form" class="stack">
        <div>
          <label class="label" for="passcode-input">Admin passcode</label>
          <input id="passcode-input" class="input" type="password" autocomplete="current-password" placeholder="Admin passcode" required>
        </div>
        <button class="btn btn-primary" type="submit">Unlock</button>
        <p id="login-error" class="error" role="alert"></p>
      </form>
    </section>

    <section id="admin-card" class="card stack hidden">
      <p id="pending-banner" class="banner banner-warn hidden" role="status"></p>

      <form id="manual-form" class="stack">
        <div>
          <label class="label" for="manual-input">Send code manually (e.g. from WhatsApp)</label>
          <input id="manual-input" class="input input-code" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="482913">
        </div>
        <button class="btn btn-primary" type="submit">Send Code</button>
        <p id="manual-error" class="error" role="alert"></p>
        <p id="manual-ok" class="banner banner-ok hidden" role="status"></p>
      </form>

      <hr class="divider">

      <div id="active-box" class="stack hidden">
        <div class="center">
          <span id="code-source" class="badge">Email</span>
        </div>
        <div class="code-box">
          <div id="code-digits" class="code-digits">------</div>
        </div>
        <p id="code-timer" class="muted small center">Expires in 05:00</p>
        <button id="clear-btn" class="btn btn-danger" type="button">Clear Now</button>
      </div>

      <p id="empty-active" class="muted center small">No active code right now.</p>
    </section>

    <p id="config-footer" class="footer-status"></p>
  </main>
</body>
</html>
`;
}
