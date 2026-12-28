/**
 * Login Code Relay — Google Apps Script (Gmail -> Cloudflare Worker)
 *
 * Setup (see README.md for full steps):
 * 1. Open script.google.com, create a new project, paste this entire file.
 * 2. Project Settings -> Script Properties:
 *    - RELAY_URL: https://login-code-relay.<your-subdomain>.workers.dev
 *    - INGEST_SECRET: (exact same secret as Cloudflare Worker INGEST_SECRET)
 *    - ALERT_TO_EMAIL: (optional; defaults to your Gmail address)
 * 3. Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone
 *    Copy the /exec URL and save it on Cloudflare as APPS_SCRIPT_WEBHOOK_URL.
 * 4. Optional: run testConnection() to verify, then run setup() once if you
 *    also want a relaxed 5-minute passive background trigger.
 */

var GMAIL_QUERY = "from:mail.instagram.com newer_than:1h";
var PROCESSED_IDS_KEY = "PROCESSED_IDS";
var PROCESSED_IDS_MAX = 50;
var DEFAULT_MAX_AGE_MS = 300000;
var MAX_ALLOWED_AGE_MS = 900000;
var ALERT_SUBJECT = "[Code Relay] Login code requested";

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a.length || !b.length) {
    return false;
  }
  var maxLen = Math.max(a.length, b.length);
  var diff = a.length ^ b.length;
  for (var i = 0; i < maxLen; i++) {
    var ca = i < a.length ? a.charCodeAt(i) : 0;
    var cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function stripHtmlAndUrls(input) {
  if (!input) return "";
  return String(input)
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/https?:\/\/[^\s"'<>]+/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#x?[0-9a-f]+;/gi, " ")
    .replace(/#[0-9a-f]{6,8}\b/gi, " ")
    .replace(/[ \t]+/g, " ");
}

function stripFooterDisclaimers(text) {
  if (!text) return "";
  return String(text)
    .replace(/if this wasn['’]?t you[\s\S]{0,260}?(\.|$)/gi, " ")
    .replace(/if you didn['’]?t (try to log ?in|log ?in|do this|request this|ask for this)[\s\S]{0,260}?(\.|$)/gi, " ")
    .replace(/didn['’]?t request this\?[\s\S]{0,200}?(\.|$)/gi, " ")
    .replace(/not you\?[\s\S]{0,200}?(\.|$)/gi, " ")
    .replace(/you can ignore this (email|message)[\s\S]{0,160}?(\.|$)/gi, " ");
}

function extractInstagramCode(subject, body) {
  var cleanSubject = stripHtmlAndUrls(subject);
  var cleanBody = stripHtmlAndUrls(body);
  var combined = stripFooterDisclaimers(cleanSubject + "\n" + cleanBody);

  var nonLoginPattern =
    /\b(reset your (?:instagram )?password|password reset|forgot your password|change your (?:instagram )?password|change your email|update your email|confirm your new email|new email address|verify your email|change your phone|add a phone number|verify your phone|delete your (?:instagram )?account|deactivate your (?:instagram )?account)\b/i;
  if (nonLoginPattern.test(combined)) {
    return null;
  }

  var loginIntentPattern =
    /\b(log ?in|logging in|login code|two-factor|authentication code|verification code|security code|confirmation code|verify your login|verify your account|confirm your identity|confirm it['’]?s you|verify it['’]?s you|one-time)\b/i;
  if (!loginIntentPattern.test(combined)) {
    return null;
  }

  var contextualMatch = combined.match(
    /(?:code|login|verification|authentication|security|confirmation)[^0-9]{0,60}(?<!\d)(\d{8}|\d{6})(?!\d)/i,
  );
  if (contextualMatch) {
    return contextualMatch[1];
  }

  var leadingMatch = combined.match(
    /(?<!\d)(\d{8}|\d{6})(?!\d)[^0-9]{0,24}\b(?:is your|code|to log ?in)\b/i,
  );
  return leadingMatch ? leadingMatch[1] : null;
}

function isInstagramMailSender(fromHeader) {
  if (!fromHeader) return false;
  var text = String(fromHeader).trim();
  var angleMatch = text.match(/<([^>]+)>/);
  var address = (angleMatch ? angleMatch[1] : text).trim().toLowerCase();
  return address.endsWith("@mail.instagram.com");
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function getRelayProps() {
  var props = PropertiesService.getScriptProperties();
  var relayUrl = (props.getProperty("RELAY_URL") || "").trim().replace(/\/+$/, "");
  var ingestSecret = (props.getProperty("INGEST_SECRET") || "").trim();
  var alertToEmail = (props.getProperty("ALERT_TO_EMAIL") || "").trim();
  return {
    props: props,
    relayUrl: relayUrl,
    ingestSecret: ingestSecret,
    alertToEmail: alertToEmail,
  };
}

function loadProcessedIds(props) {
  var raw = props.getProperty(PROCESSED_IDS_KEY);
  if (!raw) return [];
  try {
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-PROCESSED_IDS_MAX) : [];
  } catch (err) {
    return [];
  }
}

function saveProcessedIds(props, ids) {
  var trimmed = ids.slice(-PROCESSED_IDS_MAX);
  props.setProperty(PROCESSED_IDS_KEY, JSON.stringify(trimmed));
}

function sendAlertEmail(cfg, requestedAt) {
  var to =
    cfg.alertToEmail ||
    Session.getEffectiveUser().getEmail() ||
    Session.getActiveUser().getEmail();
  if (!to) {
    return false;
  }
  var when = requestedAt ? new Date(requestedAt).toUTCString() : new Date().toUTCString();
  var adminUrl = cfg.relayUrl ? cfg.relayUrl + "/admin" : "/admin";
  var body =
    "A login code was requested.\n\n" +
    "Requested at: " +
    when +
    "\n" +
    "Open owner panel to paste a code manually if needed:\n" +
    adminUrl +
    "\n\n" +
    "Note: Codes are never sent inside alert emails.";
  MailApp.sendEmail(to, ALERT_SUBJECT, body);
  return true;
}

function collectUnprocessedMessages(processedIds, maxAgeMs, includeProcessed) {
  var nowMs = Date.now();
  var cutoffMs = nowMs - maxAgeMs;
  var seen = {};
  if (!includeProcessed) {
    for (var i = 0; i < processedIds.length; i++) {
      seen[processedIds[i]] = true;
    }
  }

  var threads = GmailApp.search(GMAIL_QUERY, 0, 20);
  var messages = [];
  for (var t = 0; t < threads.length; t++) {
    var threadMsgs = threads[t].getMessages();
    for (var m = 0; m < threadMsgs.length; m++) {
      var msg = threadMsgs[m];
      var id = msg.getId();
      if (seen[id]) continue;
      if (!isInstagramMailSender(msg.getFrom())) continue;
      seen[id] = true;
      var receivedAt = msg.getDate().getTime();
      if (receivedAt < cutoffMs || receivedAt > nowMs + 60000) continue;
      messages.push({
        id: id,
        receivedAt: receivedAt,
        subject: msg.getSubject() || "",
        body: msg.getPlainBody() || msg.getBody() || "",
      });
    }
  }

  messages.sort(function (a, b) {
    return a.receivedAt - b.receivedAt;
  });
  return messages;
}

function doGet() {
  return jsonResponse({ ok: false, error: "POST required" });
}

function doPost(e) {
  var cfg = getRelayProps();
  if (!cfg.ingestSecret) {
    return jsonResponse({ ok: false, error: "Script not configured" });
  }

  var payload;
  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : "";
    payload = JSON.parse(raw);
  } catch (err) {
    return jsonResponse({ ok: false, error: "Invalid JSON" });
  }

  if (!payload || !constantTimeEqual(payload.secret, cfg.ingestSecret)) {
    return jsonResponse({ ok: false, error: "Unauthorized" });
  }

  if (payload.action === "send_alert") {
    var alertOk = sendAlertEmail(cfg, payload.requestedAt);
    return jsonResponse({ ok: true, alertSent: alertOk });
  }

  if (payload.action === "diagnose") {
    var dProcessed = loadProcessedIds(cfg.props);
    var dSeen = {};
    for (var di = 0; di < dProcessed.length; di++) dSeen[dProcessed[di]] = true;
    var dThreads = GmailApp.search(GMAIL_QUERY, 0, 10);
    var dSenderMatches = 0;
    var dNewest = null;
    for (var dt = 0; dt < dThreads.length; dt++) {
      var dMsgs = dThreads[dt].getMessages();
      for (var dm = 0; dm < dMsgs.length; dm++) {
        var dMsg = dMsgs[dm];
        if (!isInstagramMailSender(dMsg.getFrom())) continue;
        dSenderMatches += 1;
        var dTime = dMsg.getDate().getTime();
        if (!dNewest || dTime > dNewest.time) {
          dNewest = {
            time: dTime,
            ageSec: Math.round((Date.now() - dTime) / 1000),
            alreadyProcessed: Boolean(dSeen[dMsg.getId()]),
            codeMatched: Boolean(
              extractInstagramCode(dMsg.getSubject() || "", dMsg.getPlainBody() || dMsg.getBody() || ""),
            ),
          };
        }
      }
    }
    return jsonResponse({
      ok: true,
      threadCount: dThreads.length,
      senderMatches: dSenderMatches,
      newest: dNewest
        ? {
            ageSec: dNewest.ageSec,
            alreadyProcessed: dNewest.alreadyProcessed,
            codeMatched: dNewest.codeMatched,
          }
        : null,
    });
  }

  if (payload.action === "check_code") {
    var requestedMaxAge = Number(payload.maxAgeMs);
    var maxAgeMs =
      isFinite(requestedMaxAge) && requestedMaxAge > 0
        ? Math.min(requestedMaxAge, MAX_ALLOWED_AGE_MS)
        : DEFAULT_MAX_AGE_MS;
    var includeProcessed = payload.includeProcessed === true;

    var lock = LockService.getScriptLock();
    var hasLock = lock.tryLock(5000);
    if (!hasLock) {
      return jsonResponse({ ok: true, found: false, alertSent: false });
    }

    var latestMatch = null;
    try {
      var processedIds = loadProcessedIds(cfg.props);
      var existingSet = {};
      for (var ei = 0; ei < processedIds.length; ei++) existingSet[processedIds[ei]] = true;
      var messages = collectUnprocessedMessages(processedIds, maxAgeMs, includeProcessed);
      var updatedIds = processedIds.slice();
      var added = false;

      for (var i = 0; i < messages.length; i++) {
        var msg = messages[i];
        var code = extractInstagramCode(msg.subject, msg.body);
        if (!existingSet[msg.id]) {
          updatedIds.push(msg.id);
          existingSet[msg.id] = true;
          added = true;
        }
        if (code) {
          latestMatch = { code: code, receivedAt: msg.receivedAt };
        }
      }

      if (added) {
        saveProcessedIds(cfg.props, updatedIds);
      }
    } finally {
      lock.releaseLock();
    }

    if (latestMatch) {
      return jsonResponse({
        ok: true,
        found: true,
        code: latestMatch.code,
        receivedAt: latestMatch.receivedAt,
      });
    }

    var sent = false;
    if (payload.sendAlertIfMissing === true) {
      sent = sendAlertEmail(cfg, payload.requestedAt);
    }
    return jsonResponse({ ok: true, found: false, alertSent: sent });
  }

  return jsonResponse({ ok: false, error: "Unknown action" });
}

function syncRelay() {
  var cfg = getRelayProps();
  if (!cfg.relayUrl || !cfg.ingestSecret) {
    Logger.log("Missing RELAY_URL or INGEST_SECRET in Script Properties.");
    return;
  }

  var authHeaders = { Authorization: "Bearer " + cfg.ingestSecret };
  var lock = LockService.getScriptLock();
  if (lock.tryLock(5000)) {
    try {
      var processedIds = loadProcessedIds(cfg.props);
      var messages = collectUnprocessedMessages(processedIds, DEFAULT_MAX_AGE_MS);
      var updatedIds = processedIds.slice();
      var dirty = false;

      for (var i = 0; i < messages.length; i++) {
        var msg = messages[i];
        var code = extractInstagramCode(msg.subject, msg.body);
        if (!code) {
          updatedIds.push(msg.id);
          dirty = true;
          continue;
        }

        var res = UrlFetchApp.fetch(cfg.relayUrl + "/api/ingest/code", {
          method: "post",
          contentType: "application/json",
          headers: authHeaders,
          payload: JSON.stringify({ code: code, receivedAt: msg.receivedAt }),
          muteHttpExceptions: true,
        });
        var status = res.getResponseCode();
        if (status >= 200 && status < 300) {
          updatedIds.push(msg.id);
          dirty = true;
        } else {
          Logger.log("Ingest HTTP status: " + status);
        }
      }

      if (dirty) {
        saveProcessedIds(cfg.props, updatedIds);
      }
    } finally {
      lock.releaseLock();
    }
  }

  var pendingRes = UrlFetchApp.fetch(cfg.relayUrl + "/api/ingest/pending-request", {
    method: "get",
    headers: authHeaders,
    muteHttpExceptions: true,
  });
  if (pendingRes.getResponseCode() < 200 || pendingRes.getResponseCode() >= 300) {
    Logger.log("Pending-request HTTP status: " + pendingRes.getResponseCode());
    return;
  }

  var pendingData;
  try {
    pendingData = JSON.parse(pendingRes.getContentText());
  } catch (err) {
    return;
  }

  if (pendingData && pendingData.pending === true) {
    var sent = sendAlertEmail(cfg, pendingData.requestedAt);
    if (sent) {
      UrlFetchApp.fetch(cfg.relayUrl + "/api/ingest/pending-request/ack", {
        method: "post",
        contentType: "application/json",
        headers: authHeaders,
        payload: "{}",
        muteHttpExceptions: true,
      });
    }
  }
}

function setup() {
  var cfg = getRelayProps();
  if (!cfg.relayUrl || !cfg.ingestSecret) {
    throw new Error("Set RELAY_URL and INGEST_SECRET in Project Settings -> Script Properties first.");
  }

  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === "syncRelay") {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  ScriptApp.newTrigger("syncRelay").timeBased().everyMinutes(5).create();
  Logger.log("Installed 5-minute passive syncRelay trigger.");
}

function testConnection() {
  var cfg = getRelayProps();
  if (!cfg.relayUrl || !cfg.ingestSecret) {
    throw new Error("Set RELAY_URL and INGEST_SECRET in Script Properties first.");
  }
  var res = UrlFetchApp.fetch(cfg.relayUrl + "/api/ingest/pending-request", {
    method: "get",
    headers: { Authorization: "Bearer " + cfg.ingestSecret },
    muteHttpExceptions: true,
  });
  Logger.log("Relay connection HTTP status: " + res.getResponseCode());
}
