# Login Code Relay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a private, two-person Cloudflare Workers + KV web app and companion Gmail Google Apps Script that automatically relays `@mail.instagram.com` login codes on demand (plus optional 5-minute passive trigger) and provides a one-tap "Need a code?" email alert with a manual `/admin` paste fallback.

**Architecture:** Zero-bundler ES module Worker (`src/index.js`, `src/security.js`, `src/store.js`, `src/integrations.js`, `src/ui.js`) deployed to Cloudflare Workers + KV (`RELAY_KV`), tested directly in Node v24 via `node --test` using Web Standards and an in-memory KV double. Companion `scripts/gmail-code-relay.gs` runs in the owner's Gmail account as an authenticated Web App (`doPost`) plus optional 5-minute passive trigger (`syncRelay`).

**Tech Stack:** Cloudflare Workers (ES modules, Web Crypto API, KV), vanilla HTML/CSS/JS (zero inline scripts/styles), Google Apps Script (`GmailApp`, `MailApp`, `UrlFetchApp`, `PropertiesService`, `ContentService`), Node.js v24 built-in test runner (`node:test`, `node:assert/strict`).

**Spec:** [2026-12-29-login-code-relay-design.md](../specs/2026-12-29-login-code-relay-design.md)

## Global Constraints

- Workspace: `c:\Users\lenovo\OneDrive\Desktop\Crazyy\ChatApp` (Node v24.18.0, npm 11.16.0, no build step or runtime npm dependencies).
- Confirmed Instagram email profile: sender domain `@mail.instagram.com`, language English, unspaced 6- or 8-digit codes (`\b(\d{6}|\d{8})\b`).
- Never expose live codes on an unauthenticated or search-indexed URL; never include code values in email alerts or `console.log`; never expose `ALERT_TO_EMAIL`, `APPS_SCRIPT_WEBHOOK_URL`, or upstream error bodies to partner endpoints.
- Secrets (`PARTNER_PASSCODE`, `ADMIN_PASSCODE`, `INGEST_SECRET`, `SESSION_SECRET`, optional `APPS_SCRIPT_WEBHOOK_URL`, `RESEND_API_KEY`, `ALERT_TO_EMAIL`) live only in Cloudflare Worker secrets / gitignored `.dev.vars` and Apps Script `PropertiesService`.
- `PARTNER_PASSCODE` and `ADMIN_PASSCODE` must differ (admin login fails closed if equal).
- KV `expirationTtl` must always be `>= 60` seconds; reads also enforce `now < record.expiresAt`.
- HTML responses enforce `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'` and `<meta name="robots" content="noindex, nofollow">`.
- All responses include `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.
- `GET /robots.txt` returns `User-agent: *\nDisallow: /`.
- Google Apps Script Web App (`doPost`) receives `secret` in the HTTPS JSON POST body (never query string or header, because Apps Script does not expose `Authorization` headers to `doPost`).
- On-demand Apps Script burst limit: max `8` scans per pending request, spaced at least `15_000` ms apart.
- Request alert cooldown: max `1` `POST /api/request` per `60` seconds; login rate limit: max `10` failed attempts per IP per `900` seconds.
- Default TTLs: `CODE_TTL_SECONDS = 300`, `REQUEST_TTL_SECONDS = 600`; `RESEND_FROM_EMAIL = "onboarding@resend.dev"`.

## Review Focus

1. **Tampered, expired, or wrong-role session cookie** (partner cookie hitting `/api/admin/code` or `/api/admin/status`, forged signature, expired `exp`, or `PARTNER_PASSCODE === ADMIN_PASSCODE`) → must return `401`/`403` (or `503` misconfigured) and never leak admin data. *(Pinned in Tasks 1 & 3)*
2. **Stale, future, or malformed `receivedAt` on `POST /api/ingest/code`** (future timestamp beyond `now`, non-finite/negative value, or email older than `CODE_TTL_SECONDS` arriving while a newer code is active) → must return `400` on invalid timestamp, clamp future timestamps to `now`, and return `{ ok: true, ignored: "expired" }` without overwriting the active code. *(Pinned in Tasks 1 & 3)*
3. **Code with `< 60s` remaining lifetime** (e.g., 270s old with 300s TTL → 30s left) → KV `put` must receive `expirationTtl: 60`, yet `GET /api/code` must return `null` once `now >= expiresAt`. *(Pinned in Tasks 1 & 3)*
4. **Legitimate Instagram login email containing *"if this wasn't you, reset your password"* footer disclaimer vs. real password-reset / email-change / account-deletion / marketing email, plus a second login email in the same Gmail thread** → must extract only genuine login codes, reject non-login security emails, and still pick up the follow-up message in the same thread. *(Pinned in Task 2)*
5. **Apps Script or Resend hanging/failing/returning invalid JSON during `POST /api/request` or `GET /api/code`** → Worker must abort cleanly on timeout/error, leak zero upstream error details, fall back to `alertMode: "queued"` (with `alertSent: false`) if alerts fail, and never exceed `8` scans or `< 15_000` ms spacing. *(Pinned in Task 3)*

## File Structure

- `package.json` — `"type": "module"`, scripts `test`, `dev`, `deploy`, zero runtime dependencies.
- `wrangler.toml` — Worker entrypoint `src/index.js`, `RELAY_KV` binding placeholder, default non-secret vars.
- `.dev.vars.example` — Template for local secrets (never committed with real values).
- `.gitignore` — Ignores `node_modules/`, `.dev.vars`, `.wrangler/`.
- `src/security.js` — Config reader, SHA-256 constant-time comparison, HMAC-SHA256 session cookie sign/verify/clear, `Origin` CSRF check, client IP helper.
- `src/store.js` — `normalizeCode`, KV-backed code/request/rate-limit helpers enforcing TTL `>= 60` and exact `expiresAt` reads.
- `src/integrations.js` — `callAppsScript`, `sendResendAlert`, `maybeTriggerOnDemandScan` (with abort timeouts and safe error swallowing).
- `src/ui.js` — `renderPartnerHtml`, `renderAdminHtml`, `STYLES_CSS`, `PARTNER_JS`, `ADMIN_JS`, `ROBOTS_TXT` (zero inline scripts/styles, `textContent`-only DOM updates).
- `src/index.js` — Default export `{ fetch(request, env) }` routing static assets, HTML shells, and all `/api/*` endpoints with security headers.
- `scripts/gmail-code-relay.gs` — Self-contained Google Apps Script with `extractInstagramCode`, `constantTimeEqual`, `doGet`, `doPost`, `syncRelay`, `setup`, `testConnection`, and rolling `PROCESSED_IDS` (max 50).
- `tests/helpers/mock-kv.js` — Shared in-memory Cloudflare KV double recording `put` TTLs and honoring clock/expiry.
- `tests/security.test.js` — Tests for `src/security.js` and `src/store.js`.
- `tests/apps-script.test.js` — VM-based tests for `scripts/gmail-code-relay.gs`.
- `tests/worker.test.js` — End-to-end Worker `fetch()` tests including UI routes, CSP, and static asset syntax checks.
- `README.md` — Step-by-step setup guide for Cloudflare Workers + KV, secrets, optional Resend instant alerts, Apps Script Web App deployment, and optional 5-minute passive trigger.

---

### Task 1: Project Scaffold, Security Primitives, and KV Store

**Files:**
- Create: `package.json`, `wrangler.toml`, `.dev.vars.example`, `.gitignore`
- Create: `src/security.js`, `src/store.js`
- Create: `tests/helpers/mock-kv.js`, `tests/security.test.js`

**Interfaces:**
- Produces (`src/security.js`):
  - `readConfig(env) -> { partnerPasscode, adminPasscode, ingestSecret, sessionSecret, appsScriptWebhookUrl, resendApiKey, alertToEmail, resendFromEmail, codeTtlSeconds, requestTtlSeconds }` (clamps TTLs `>= 60`; defaults `300`, `600`, `"onboarding@resend.dev"`)
  - `constantTimeEqual(a: string, b: string) -> Promise<boolean>` (SHA-256 hashes both strings and XORs all 32 bytes; returns `false` if either is non-string or empty)
  - `createSessionCookie(role: "partner" | "admin", secret: string, isHttps: boolean, nowMs?: number) -> Promise<string>` (`relay_session=<b64url>.<b64url>; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400` + `; Secure` when `isHttps`)
  - `clearSessionCookie(isHttps: boolean) -> string`
  - `verifySession(request: Request, secret: string, nowMs?: number) -> Promise<{ role: "partner" | "admin", iat: number, exp: number } | null>`
  - `isSameOrigin(request: Request) -> boolean` (returns `true` if `Origin` header is absent or strictly matches `new URL(request.url).origin`)
  - `getClientIp(request: Request) -> string` (`CF-Connecting-IP` or first `X-Forwarded-For` entry or `"unknown"`)
  - `hasBearerSecret(request: Request, expectedSecret: string) -> Promise<boolean>`
- Produces (`src/store.js`):
  - `LOGIN_MAX_ATTEMPTS = 10`, `LOGIN_WINDOW_SECONDS = 900`, `REQUEST_COOLDOWN_SECONDS = 60`, `MAX_ON_DEMAND_SCANS = 8`, `ON_DEMAND_MIN_INTERVAL_MS = 15_000`
  - `normalizeCode(raw: unknown) -> string | null` (strips spaces and hyphens; returns string matching `/^\d{4,8}$/` or `null`)
  - `getActiveCode(kv, nowMs) -> Promise<{ value: string, source: "email" | "manual", createdAt: number, expiresAt: number } | null>` (checks `nowMs < record.expiresAt`)
  - `saveCode(kv, { code, source, createdAtMs, ttlSeconds, nowMs }) -> Promise<{ ok: true, code } | { ok: true, ignored: "expired" }>` (clamps `createdAt = Math.min(createdAtMs, nowMs)`, sets `expiresAt = createdAt + ttlSeconds * 1000`, skips write if `expiresAt <= nowMs`, puts with `expirationTtl = Math.max(60, Math.ceil((expiresAt - nowMs) / 1000))`, deletes `request:pending`)
  - `clearCode(kv) -> Promise<void>`
  - `getPendingRequest(kv) -> Promise<{ requestedAt: number, alertSent: boolean, alertSentAt: number | null, lastScanAt: number, scanCount: number } | null>`
  - `savePendingRequest(kv, pending, ttlSeconds) -> Promise<void>`
  - `clearPendingRequest(kv) -> Promise<void>`
  - `isLoginRateLimited(kv, ip) -> Promise<boolean>`
  - `recordLoginFailure(kv, ip) -> Promise<number>`
  - `clearLoginFailures(kv, ip) -> Promise<void>`
  - `getRequestCooldownRemaining(kv, nowMs) -> Promise<number>` (`0` if allowed, else seconds remaining `>= 1`)
  - `setRequestCooldown(kv, nowMs) -> Promise<void>`
- Produces (`tests/helpers/mock-kv.js`):
  - `createMockKV(getNow?: () => number)` returning `{ get, put, delete, _store, _ttls }` mimicking Cloudflare KV `get(key, type?)`, `put(key, value, { expirationTtl })`, `delete(key)`.

- [ ] **Step 1: Write scaffold files (`package.json`, `wrangler.toml`, `.dev.vars.example`, `.gitignore`)**
  - `package.json`: `"name": "login-code-relay"`, `"private": true`, `"type": "module"`, scripts `"test": "node --test tests/*.test.js"`, `"dev": "npx wrangler dev"`, `"deploy": "npx wrangler deploy"`.
  - `wrangler.toml`: `name = "login-code-relay"`, `main = "src/index.js"`, `compatibility_date = "2025-01-01"`, commented placeholder `[[kv_namespaces]]` with `binding = "RELAY_KV"` and `id = "REPLACE_WITH_KV_NAMESPACE_ID"`, `[vars]` setting `CODE_TTL_SECONDS = "300"`, `REQUEST_TTL_SECONDS = "600"`, `RESEND_FROM_EMAIL = "onboarding@resend.dev"`.
  - `.dev.vars.example`: placeholders for `PARTNER_PASSCODE`, `ADMIN_PASSCODE`, `INGEST_SECRET`, `SESSION_SECRET`, `APPS_SCRIPT_WEBHOOK_URL`, `ALERT_TO_EMAIL`, `RESEND_API_KEY`.
  - `.gitignore`: `node_modules/`, `.dev.vars`, `.wrangler/`.

- [ ] **Step 2: Write `tests/helpers/mock-kv.js` and failing `tests/security.test.js`**
  - Cover:
    - `constantTimeEqual` matches identical strings, rejects different length/content, rejects empty strings.
    - `createSessionCookie` / `verifySession` accepts valid `partner` and `admin` cookies, adds `Secure` only for HTTPS, rejects tampered payload, rejects tampered signature, rejects expired `exp`, rejects cookie signed with different secret.
    - `isSameOrigin` accepts missing `Origin` and matching `Origin`, rejects cross-origin `Origin`.
    - `normalizeCode` accepts `"482 913"`, `"4829-1304"`, `"1234"`, rejects `"123"`, `"123456789"`, `"482a13"`, `""`.
    - `saveCode` clamps future `createdAtMs` to `nowMs`, stores `expirationTtl: 60` when `< 60s` remains (while `getActiveCode` returns the code at `nowMs = expiresAt - 1` and returns `null` at `nowMs = expiresAt`), drops already-expired email code (`{ ok: true, ignored: "expired" }`) without overwriting an existing fresh code, and deletes `request:pending` on valid save.
    - `isLoginRateLimited` blocks at 10 failures and resets after `clearLoginFailures`.
    - `getRequestCooldownRemaining` returns `0` before cooldown and `> 0` within 60s.

- [ ] **Step 3: Run tests to verify failure**
  - Run: `node --test tests/security.test.js`
  - Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `src/security.js` / `src/store.js`).

- [ ] **Step 4: Implement `src/security.js` and `src/store.js`**
  - Use Web Crypto (`crypto.subtle.digest("SHA-256", ...)`, `crypto.subtle.importKey`, `crypto.subtle.sign`, `crypto.subtle.verify`) and base64url helpers with no Node-only imports so Cloudflare Workers runs identically.
  - Keep `SESSION_TTL_SECONDS = 86400`, cookie name `relay_session`, and KV keys `code:latest`, `request:pending`, `ratelimit:login:<ip>`, `ratelimit:request`.

- [ ] **Step 5: Run tests to verify pass**
  - Run: `node --test tests/security.test.js`
  - Expected: PASS (all assertions green).

- [ ] **Step 6: Commit (if using git; run `git init` first if not yet a repository)**
  - Stage `package.json wrangler.toml .dev.vars.example .gitignore src/security.js src/store.js tests/helpers/mock-kv.js tests/security.test.js` and commit `"add scaffold, security helpers, and KV store"`.

---

### Task 2: Google Apps Script Relay & On-Demand Web App

**Files:**
- Create: `scripts/gmail-code-relay.gs`
- Create: `tests/apps-script.test.js`

**Interfaces:**
- Produces (`scripts/gmail-code-relay.gs`):
  - `PROCESSED_IDS_MAX = 50`, `DEFAULT_MAX_AGE_MS = 300000`, `MAX_ALLOWED_AGE_MS = 900000`, `ALERT_SUBJECT = "[Code Relay] Login code requested"`
  - `constantTimeEqual(a, b) -> boolean` (pure JS XOR loop checking both length mismatch and char codes without early return)
  - `stripFooterDisclaimers(text) -> string` (removes *"if this wasn't you..."*, *"didn't try to log in..."*, *"ignore this email..."*, *"reset your password"* disclaimer sentences in footer)
  - `extractInstagramCode(subject, body) -> string | null` (English, `@mail.instagram.com`: rejects password-reset / email-change / phone-change / account-deletion emails after footer stripping; requires login/2FA intent keywords; extracts standalone unspaced 6- or 8-digit code while ignoring URL query strings, hex colors, years, and dates)
  - `doGet() -> TextOutput` (JSON `{ ok: false, error: "POST required" }`, never calls `GmailApp`)
  - `doPost(e) -> TextOutput` (parses JSON `{ secret, action, maxAgeMs?, sendAlertIfMissing?, requestedAt? }`, verifies `secret` via `constantTimeEqual` against `INGEST_SECRET`; supports `"check_code"` and `"send_alert"`; returns ONLY `{ ok, found?, code?, receivedAt?, alertSent?, error? }`—never email subjects, bodies, or senders)
  - `syncRelay() -> void` (optional 5-minute trigger: queries `from:mail.instagram.com newer_than:1h`, skips processed message IDs in `PROCESSED_IDS` and messages older than `DEFAULT_MAX_AGE_MS`, sorts ascending by timestamp, POSTs `{ code, receivedAt }` to `/api/ingest/code` with `Bearer INGEST_SECRET`, records ID only after `2xx` or when message had no matching code; then checks `GET /api/ingest/pending-request`, sends alert via `MailApp.sendEmail()` if `pending === true`, and POSTs `/api/ingest/pending-request/ack`)
  - `setup() -> void` (validates `RELAY_URL` and `INGEST_SECRET`, removes duplicate `syncRelay` triggers, installs 5-minute trigger)
  - `testConnection() -> void` (calls `GET /api/ingest/pending-request`, logs HTTP status only—never secrets or codes)

- [ ] **Step 1: Write failing `tests/apps-script.test.js`**
  - Load `scripts/gmail-code-relay.gs` into `node:vm` with mocked `PropertiesService`, `GmailApp`, `MailApp`, `UrlFetchApp`, `ContentService`, `ScriptApp`, `Session`, and `Logger`.
  - Test `extractInstagramCode`:
    - Positive: standard 6-digit login code email, 8-digit two-factor/authentication code email, legitimate login email whose footer says *"If this wasn't you, you can reset your password to secure your account"*, HTML/URL query string noise (`https://instagram.com/n/?uid=12345678&code=999999`) ignored in favor of the actual body code.
    - Negative: password reset email (`"Reset your Instagram password"`), email change (`"Confirm your new email address"`), phone change (`"Change your phone number"`), account deletion (`"Delete your account"`), marketing/newsletter email mentioning `"Instagram"` and a 6-digit promo/order/year string, spaced digits (`"123 456"` rejected per spec's unspaced format), non-6/8 digit numbers.
  - Test `doGet` returns `{ ok: false, error: "POST required" }` and touches `GmailApp` 0 times.
  - Test `doPost`:
    - Rejects missing/wrong `secret` without calling `GmailApp` or `MailApp`.
    - `action: "check_code"` returns `{ ok: true, found: true, code, receivedAt }`, marks message ID in `PROCESSED_IDS`, does NOT send alert even when `sendAlertIfMissing: true`, and exposes no subject/body/sender.
    - `action: "check_code"` picks up a **second login email inside the same Gmail thread** even after the first message ID was already processed.
    - `action: "check_code"` ignores emails older than `maxAgeMs` and sends alert via `MailApp.sendEmail` (without the code in subject/body) when `sendAlertIfMissing: true` and nothing fresh is found.
    - `action: "send_alert"` sends email containing `${RELAY_URL}/admin` and subject `"[Code Relay] Login code requested"`.
  - Test `syncRelay`:
    - Sorts multiple unprocessed messages ascending so freshest code is POSTed last with `receivedAt`.
    - Only records message ID in `PROCESSED_IDS` after `2xx` ingest response (retries on `500`), caps `PROCESSED_IDS` at 50 entries.
    - Calls `pending-request`, sends alert once, and calls `ack`.

- [ ] **Step 2: Run tests to verify failure**
  - Run: `node --test tests/apps-script.test.js`
  - Expected: FAIL (`ENOENT` for `scripts/gmail-code-relay.gs`).

- [ ] **Step 3: Implement `scripts/gmail-code-relay.gs`**
  - Keep pure helpers clean so `extractInstagramCode` works identically in Apps Script V8 and Node `vm`.
  - Strip `<style>`/`<script>` blocks, HTML tags (replacing with spaces), and URLs before matching standalone `\b(\d{6}|\d{8})\b` codes.
  - Strip common footer disclaimer clauses before negative-intent checks so real login alerts with *"if this wasn't you, reset your password"* are never dropped.

- [ ] **Step 4: Run tests to verify pass**
  - Run: `node --test tests/apps-script.test.js`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - Stage `scripts/gmail-code-relay.gs tests/apps-script.test.js` and commit `"add Gmail Apps Script relay and Web App"`.

---

### Task 3: Worker Integrations & HTTP API Router

**Files:**
- Create: `src/integrations.js`
- Create: `src/index.js`
- Create: `tests/worker.test.js`

**Interfaces:**
- Consumes: `src/security.js`, `src/store.js` (and `src/ui.js` routes wired cleanly — stub minimally until Task 4 or create a clean import hook? Better: create `src/integrations.js` and `src/index.js` now with minimal placeholder HTML/asset strings? No, keep clean: Task 4 fills `src/ui.js` and wires it, OR implement `src/integrations.js` + `src/index.js` calling `src/ui.js` only in Task 4 — let's put an optional/minimal `ui` fallback in `src/index.js`? Actually even cleaner: make Task 3 export `handleRequest(request, env)` with `/`, `/admin`, `/styles.css`, `/partner.js`, `/admin.js`, `/robots.txt` delegating to `src/ui.js`, and keep `src/ui.js` created in Task 3 as minimal shell? Wait: cleaner to move static UI asset content & README to Task 4 while keeping minimal clean route hooks or simply implementing `src/ui.js` right in Task 4 and verifying API endpoints in Task 3 — to keep every task independently green with zero broken imports, have Task 3 define minimal `robots.txt` + placeholder HTML/404 for assets, and Task 4 replaces those placeholders with `src/ui.js`!).
- Produces (`src/integrations.js`):
  - `callAppsScript(config, payload, fetchFn?, timeoutMs?) -> Promise<{ ok: true, data: object } | { ok: false }>` (`timeoutMs` default `8000`, `AbortController`, sends `POST` JSON with `secret: config.ingestSecret`, `redirect: "follow"`, never throws or logs secrets/codes)
  - `sendResendAlert(config, adminUrl, requestedAt, fetchFn?) -> Promise<boolean>` (`POST https://api.resend.com/emails`, subject `"[Code Relay] Login code requested"`, plain-text body with timestamp + `adminUrl`, NO code, `timeoutMs` default `6000`)
  - `maybeTriggerOnDemandScan(kv, config, pending, nowMs, fetchFn?) -> Promise<{ code: object | null, pending: object | null }>` (returns immediately unless `config.appsScriptWebhookUrl` is set, `pending.scanCount < 8`, and `nowMs - pending.lastScanAt >= 15_000`; increments `scanCount` and updates `lastScanAt` in KV *before* awaiting `callAppsScript`; stores valid fresh code and clears `request:pending` if found; sets `alertSent = true` if `data.alertSent === true` without code)
- Produces (`src/index.js`):
  - `default { fetch(request, env) }` handling every route from the spec's HTTP API Contract with all security headers (`Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, plus CSP on HTML pages).

- [ ] **Step 1: Write failing `tests/worker.test.js`**
  - Test against `worker.fetch(request, env)` with `createMockKV` and stubbed `globalThis.fetch` (restored after each test):
    - Security headers on API responses and `GET /robots.txt`.
    - `POST /api/login`: valid partner/admin login sets `HttpOnly; SameSite=Strict` cookie (`Secure` on https); wrong passcode returns `401` and blocks with `429` after 10 failures; equal `PARTNER_PASSCODE === ADMIN_PASSCODE` fails closed on admin login (`503`).
    - Role separation: partner cookie gets `403` on `/api/admin/code` and `/api/admin/status`; admin cookie allowed on partner routes (`GET /api/code`, `DELETE /api/code`, `POST /api/request`); unauthenticated gets `401`; tampered/expired cookie gets `401`.
    - CSRF: mutating cookie-authenticated `POST /api/request`, `DELETE /api/code`, `POST /api/admin/code` reject mismatched `Origin` with `403`.
    - `POST /api/ingest/code`: requires valid `Bearer INGEST_SECRET` (`401` otherwise); rejects invalid code (`400`) and non-finite `receivedAt` (`400`); ignores already-expired `receivedAt` without overwriting a newer active code; clamps future `receivedAt`; stores valid code with real remaining expiry (`< 60s` remaining still uses KV TTL `60` and disappears immediately when `now >= expiresAt`); clears `request:pending`.
    - `GET /api/ingest/pending-request` & `POST /api/ingest/pending-request/ack`: require `Bearer INGEST_SECRET`; return `pending: false` once acked.
    - `POST /api/request`: enforces 60s cooldown (`429` with `retryAfterSeconds`); calls Apps Script immediately when configured — if fresh code found, stores it, clears pending, returns `{ ok: true, found: true, code, alertMode: "auto" }`, and calls Resend **0** times; if not found, writes `request:pending`, sends Resend alert (`alertMode: "instant"`, body contains `/admin` link and NO code), or falls back to Apps Script `send_alert` when Resend is unconfigured/failing, or returns `alertMode: "queued"` (`alertSent: false`) when both fail.
    - `GET /api/code` on-demand burst scan: respects `15_000` ms spacing and `8`-scan cap, updates KV before awaiting fetch, stores returned fresh code and deletes `request:pending`, never leaks `ALERT_TO_EMAIL` or `APPS_SCRIPT_WEBHOOK_URL` or upstream error bodies.
    - `POST /api/admin/code` & `DELETE /api/code` (manual code clears `request:pending`; `DELETE` removes `code:latest`).
    - `POST /api/logout` clears session cookie.

- [ ] **Step 2: Run tests to verify failure**
  - Run: `node --test tests/worker.test.js`
  - Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `src/index.js`).

- [ ] **Step 3: Implement `src/integrations.js` and `src/index.js`**
  - Read JSON safely (invalid JSON → `400`).
  - Enforce `Content-Type` JSON response headers and never include `code` values in `console.log` or alert payloads.
  - Keep `POST /api/request` checking Apps Script first, then writing `request:pending` if no fresh code, then trying Resend (if configured), then Apps Script `send_alert` (if Resend not configured or failed).
  - Return clean `alertMode: "auto" | "instant" | "queued"` and `autoChecking: Boolean(config.appsScriptWebhookUrl && pending.scanCount < 8)`.

- [ ] **Step 4: Run tests to verify pass**
  - Run: `node --test tests/worker.test.js`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - Stage `src/integrations.js src/index.js tests/worker.test.js` and commit `"add Worker integrations and API router"`.

---

### Task 4: Zero-Inline-Script Frontend UI & Setup Guide

**Files:**
- Create: `src/ui.js`
- Modify: `src/index.js` (wire `/`, `/admin`, `/styles.css`, `/partner.js`, `/admin.js`, `/robots.txt` to `src/ui.js`)
- Modify: `tests/worker.test.js` (add HTML/CSP/zero-inline/JS-syntax/DOM-safety assertions)
- Create: `README.md`

**Interfaces:**
- Produces (`src/ui.js`):
  - `ROBOTS_TXT: string` (`"User-agent: *\nDisallow: /\n"`)
  - `STYLES_CSS: string` (calm mobile-first dark-friendly CSS, `tabular-nums` monospace digits, progress bar, responsive card layout)
  - `PARTNER_JS: string` (browser ES5/modern JS driving `/` with `textContent` only—zero `innerHTML` with API strings; passcode login, 3s polling paused on `document.hidden` and resumed on `visibilitychange`, digit grouping `482 913` / `4829 1304` while copying raw digits, live countdown + progress bar, **Copy**, **Got it · Clear**, **Need a code?** with 60s cooldown & live status messages, **Lock**)
  - `ADMIN_JS: string` (browser JS driving `/admin` with `textContent` only; admin passcode login, 3s visibility-aware polling, highlighted `pendingRequest` banner with elapsed time, `inputmode="numeric"` manual code form submitting on Enter, active code card + **Clear Now**, alert/on-demand config status footer, **Open Partner View** link, **Lock**)
  - `renderPartnerHtml() -> string` (links `/styles.css` and `/partner.js`, includes `<meta name="robots" content="noindex, nofollow">`, zero inline `<script>` or `<style>`)
  - `renderAdminHtml() -> string` (links `/styles.css` and `/admin.js`, includes `<meta name="robots" content="noindex, nofollow">`, zero inline `<script>` or `<style>`)

- [ ] **Step 1: Add failing UI/CSP assertions to `tests/worker.test.js`**
  - Verify `GET /` and `GET /admin`:
    - Return `200`, `text/html; charset=utf-8`, exact `Content-Security-Policy` (`script-src 'self'; style-src 'self'`, no `'unsafe-inline'`), `<meta name="robots" content="noindex, nofollow">`, zero inline `<script>` bodies (only `<script src="/partner.js" defer></script>` / `<script src="/admin.js" defer></script>`), zero `<style>` tags.
  - Verify `GET /styles.css`, `GET /partner.js`, `GET /admin.js`:
    - Return `200` with proper `Content-Type` and `Cache-Control: no-store`.
    - Parse cleanly via `new Function(jsSource)` (syntax check without browser).
    - Neither `partner.js` nor `admin.js` uses `innerHTML`.

- [ ] **Step 2: Run tests to verify failure**
  - Run: `node --test tests/worker.test.js`
  - Expected: FAIL on new UI/CSP assertions.

- [ ] **Step 3: Implement `src/ui.js`, wire it into `src/index.js`, and write `README.md`**
  - `README.md` covers step-by-step:
    1. Running tests locally (`npm test`) and local dev (`cp .dev.vars.example .dev.vars` + `npm run dev`).
    2. Creating Cloudflare KV namespace (`npx wrangler kv namespace create RELAY_KV`), putting the ID in `wrangler.toml`, setting secrets (`PARTNER_PASSCODE`, `ADMIN_PASSCODE`, `INGEST_SECRET`, `SESSION_SECRET`), deploying (`npm run deploy`).
    3. Creating & deploying `scripts/gmail-code-relay.gs` as a Web App (`Execute as: Me`, `Who has access: Anyone`), setting Script Properties (`RELAY_URL`, `INGEST_SECRET`, optional `ALERT_TO_EMAIL`), running `testConnection()`, setting `APPS_SCRIPT_WEBHOOK_URL` secret on Cloudflare, and optionally running `setup()` for the 5-minute passive trigger.
    4. Optional free Resend setup (`RESEND_API_KEY` + `ALERT_TO_EMAIL`, noting sandbox `onboarding@resend.dev` delivers to your verified Resend email with no custom domain needed).
    5. Security reminders (distinct passcodes, never sharing `/admin` passcode, revoking/rotating `INGEST_SECRET` if needed).

- [ ] **Step 4: Run full test suite and syntax check**
  - Run: `npm test`
  - Expected: PASS across `security.test.js`, `apps-script.test.js`, and `worker.test.js` with 0 failures.
  - Also run: `node --check src/index.js; node --check src/security.js; node --check src/store.js; node --check src/integrations.js; node --check src/ui.js`
  - Expected: Exit code 0, no output errors.

- [ ] **Step 5: Commit**
  - Stage `src/ui.js src/index.js tests/worker.test.js README.md` and commit `"add partner/admin UI and deployment guide"`.

---

## Self-Review Check

- **Spec coverage:**
  - Approach 2 (Gmail → `@mail.instagram.com` → on-demand `doPost` + optional 5-min trigger) → Task 2 & Task 3.
  - Approach 3 (one-tap "Need a code?" email alert via Resend or Apps Script `MailApp` fallback + `/admin` manual paste) → Task 2, Task 3, Task 4.
  - `receivedAt` real expiry + KV `expirationTtl >= 60` + `now < expiresAt` read check → Task 1 & Task 3.
  - Constant-time compare, role separation, same-passcode guard, CSRF Origin check, login rate limit (10/15m), request cooldown (60s), CSP without `'unsafe-inline'`, `robots.txt` → Task 1, Task 3, Task 4.
  - On-demand burst limit (8 scans, 15s spacing) → Task 1 & Task 3.
  - Non-login security code rejection with footer disclaimer stripping & same-thread message-ID dedup → Task 2.
  - UI polling (3s visible-only), digit grouping, copy raw digits, countdown + progress bar, clear buttons, status footer → Task 4.
- **Type/signature consistency:** All helper names and return shapes in `src/security.js`, `src/store.js`, `src/integrations.js`, `src/ui.js`, and `scripts/gmail-code-relay.gs` match across Tasks 1–4.
- **Review Focus:** All 5 uncovered failure modes are explicitly pinned in Tasks 1, 2, and 3.
