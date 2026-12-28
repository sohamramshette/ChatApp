# Login Code Relay — Design Spec

## Intent & Why

The user's partner does not have her own Instagram account and logs into the user's account instead. When Instagram prompts for a login verification code, she currently has no way to see the code or ask the user for it.

This project builds a tiny, private, two-person web app (`ChatApp`) that:
1. Automatically relays Instagram login verification codes from the user's **Gmail** inbox to a private web page she can open from any browser.
2. Gives her a one-tap **"Need a code?"** button that immediately triggers an on-demand Gmail check (and retries every 15 seconds while waiting) and sends an **email alert** to the user if no code is ready yet, plus a quick **`/admin`** page where the user can paste a code manually (e.g., if a code arrived on WhatsApp instead of email).

## Goals, Non-Goals, and Anti-Goals

### Goals
- Private, mobile-first web app accessible 24/7 over HTTPS without keeping the user's PC running.
- Zero email passwords or Gmail OAuth tokens stored on any server (Gmail code reading runs inside the user's own Google account via Google Apps Script).
- Fast on-demand automation: when the partner clicks **"Need a code?"** on the site, the Worker triggers the Apps Script Web App immediately (and retries every 15 seconds while waiting, up to 8 checks / ~2 minutes) so codes land in seconds instead of waiting for a slow timer.
- Optional relaxed 5-minute passive Gmail trigger (well inside Google's 90 min/day consumer quota) for codes that arrive before she taps the button.
- Fast manual fallback: email alert to the user + manual code submission in `/admin` (for WhatsApp-only codes or if email delivery stalls).
- Minimal data retention: store only the single latest code, auto-expire after 5 minutes (computed from the email's received timestamp for email codes), and allow immediate manual clearing.
- Free-tier deployment with no credit card required (Cloudflare Workers + KV; optional free Resend tier for instant email alerts).

### Non-Goals
- Multi-user accounts, sign-up flows, chat history, or Instagram password storage.
- Reading WhatsApp messages directly or automating personal WhatsApp Web sessions.
- Storing a history/audit log of past login codes.

### Anti-Goals (Would make this a failure even if it works)
- Exposing live verification codes on an unauthenticated or search-indexed URL.
- Including actual verification codes in email alert notifications or server logs.
- Forwarding non-login security codes (password reset, email/phone change, account deletion) or marketing emails, or missing a new code because Gmail grouped it into an existing thread.
- Showing a stale/already-expired email code with a fresh fake `5:00` countdown.

## Constraints
- Workspace: `c:\Users\lenovo\OneDrive\Desktop\Crazyy\ChatApp` (currently empty; Node v24.18.0, npm 11.16.0, git 2.55.0, Python 3.14.6 available).
- Personal Gmail inbox (no custom domain assumed).
- Confirmed Instagram email profile: sender domain **`@mail.instagram.com`**, language **English**, code format **unspaced digits together** (`6` or `8` digits, e.g., `482913`).
- Consumer `@gmail.com` Apps Script accounts cap total **time-driven trigger runtime at 90 min/day** across all scripts on the account. Using an on-demand Web App (`doPost`) avoids trigger quota during active logins, and a 5-minute passive trigger uses only 288 runs/day (~1/5 of a 1-minute trigger).
- Google Apps Script Web Apps do not expose incoming HTTP `Authorization` headers to `doPost(e)`, so the shared secret must be sent inside the HTTPS JSON POST body (never in the URL query string).
- Cloudflare KV has a minimum `expirationTtl` of `60` seconds and is eventually consistent (acceptable for a 2-person private app).

## Approaches Considered

| Approach | Summary | Trade-offs | Decision |
| --- | --- | --- | --- |
| Unofficial WhatsApp Web bot (`whatsapp-web.js` / `Baileys`) | Run a headless linked device listening to WhatsApp | Violates WhatsApp ToS (ban risk), exposes all personal chats to a server | Rejected |
| Approach 1: Android notification forwarder (MacroDroid/Tasker) | Watch WhatsApp notifications on Android and POST code | Android-only, depends on phone being online and previews enabled | Not chosen |
| **Approach 2: Gmail → Google Apps Script (on-demand Web App + optional 5-min trigger) → Worker API** | Partner clicking "Need a code?" immediately triggers the Apps Script Web App (`doPost`) to check `@mail.instagram.com` (and retries every 15s while waiting); optional 5-min trigger handles passive background checks | Works on any phone OS (even when phone is off), zero password storage, ~5–20s latency when active, minimal Apps Script quota usage | **Chosen (primary)** |
| **Approach 3: One-tap "Need code" email alert + manual paste** | If no fresh code is already in Gmail, partner's tap sends user an email alert → user pastes code into `/admin` | Works for WhatsApp-only codes or delayed emails | **Chosen (fallback)** |

## Architecture

```text
[Instagram Email (@mail.instagram.com)] ──► [Gmail Inbox]
                                                   │
                 On-demand doPost (when she taps)  │  (Optional 5-min passive trigger)
                       ◄───────────────────────────┤
                       │                           ▼
                       │                [scripts/gmail-code-relay.gs]
                       │                   │  POST /api/ingest/code (Bearer INGEST_SECRET)
                       │                   │  GET/POST /api/ingest/pending-request (fallback alert)
                       ▼                   ▼
                   [Cloudflare Worker + KV]
                    ├── /          (Partner view: locked → live code + "Need code")
                    ├── /admin     (Owner view: locked → pending alert + manual paste)
                    └── /api/*     (Auth, code, request, admin, ingest endpoints)
                          │
                          ▼ (Instant if RESEND_API_KEY set; else Apps Script MailApp fallback)
                   [User's Email Alert]
```

### Runtime & Hosting
- **Cloudflare Workers + KV** (`RELAY_KV` binding) deployed via Wrangler.
- Zero-bundler frontend assets served from Worker routes (`/`, `/admin`, `/styles.css`, `/partner.js`, `/admin.js`, `/robots.txt`) so CSP can enforce `script-src 'self'; style-src 'self'` with no `'unsafe-inline'`.
- All configuration secrets are set via `wrangler secret put` (and `.dev.vars` locally, gitignored), never hardcoded in source.

### Environment Variables & Secrets
| Name | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PARTNER_PASSCODE` | Yes | — | Unlocks partner view (`/`) |
| `ADMIN_PASSCODE` | Yes | — | Unlocks owner view (`/admin`); must differ from `PARTNER_PASSCODE` |
| `INGEST_SECRET` | Yes | — | Shared secret: Bearer token for `/api/ingest/*` AND JSON-body secret for Worker → Apps Script `doPost` calls |
| `SESSION_SECRET` | Yes | — | Random secret used for HMAC-SHA256 session cookies |
| `APPS_SCRIPT_WEBHOOK_URL` | No (recommended) | — | Deployed Apps Script Web App `/exec` URL (kept secret on Worker; enables instant on-demand Gmail checks) |
| `CODE_TTL_SECONDS` | No | `300` | Code lifetime in seconds from `receivedAt` (email) or submission (manual), clamped `>= 60` |
| `REQUEST_TTL_SECONDS` | No | `600` | Auto-expiry lifetime for pending request markers (`>= 60`) |
| `ALERT_TO_EMAIL` | No | — | Recipient email for instant Resend alerts |
| `RESEND_API_KEY` | No | — | Enables instant email alerts via `https://api.resend.com/emails` |
| `RESEND_FROM_EMAIL` | No | `onboarding@resend.dev` | Sender address for Resend API |

## Data Model (Cloudflare KV: `RELAY_KV`)

- `code:latest` (TTL: `Math.max(60, Math.ceil((expiresAt - now) / 1000))`):
  ```json
  { "code": "482913", "source": "email", "createdAt": 1798496400000, "expiresAt": 1798496700000 }
  ```
  - `source` is `"email"` or `"manual"`.
  - For email codes, `createdAt = receivedAt` (clamped `<= now`) and `expiresAt = createdAt + CODE_TTL_SECONDS * 1000`. If `expiresAt <= now` at ingest time, the code is dropped (HTTP `200 { ok: true, ignored: "expired" }`). Reads also enforce `now < record.expiresAt` so a code with `< 60s` remaining still disappears at exact expiry even though KV minimum TTL is `60s`.
- `request:pending` (TTL: `REQUEST_TTL_SECONDS`):
  ```json
  {
    "requestedAt": 1798496350000,
    "alertSent": false,
    "alertSentAt": null,
    "lastScanAt": 1798496350000,
    "scanCount": 1
  }
  ```
  - Deleted automatically whenever a fresh code is stored via `/api/ingest/code`, `/api/admin/code`, or an on-demand Apps Script scan.
  - On-demand burst limits while `request:pending` is active and `code:latest` is absent: at most `8` scans per request, spaced at least `15` seconds apart (`lastScanAt`).
- `ratelimit:login:<ip>` (TTL: `900` seconds):
  - Plain integer string counting failed login attempts from `<ip>`. Blocks further login attempts with HTTP `429` once count reaches `10`. Cleared on successful login for that IP.
- `ratelimit:request` (TTL: `60` seconds):
  - Timestamp string enforcing a 1-per-60-seconds cooldown on `POST /api/request`.

## Auth, Security & Headers

- **Passcode & token comparison:** Hash both expected and provided strings with SHA-256 via Web Crypto and XOR all 32 bytes for constant-time comparison (prevents timing and length leaks). Missing/empty configured secrets fail closed (`503` or `401`).
- **Role separation:**
  - If `PARTNER_PASSCODE === ADMIN_PASSCODE`, refuse admin login (fail closed with clear configuration error) so both passcodes cannot accidentally collapse into one.
  - Session cookie `relay_session`: `<base64url(payload)>.<base64url(hmacSha256)>`, where `payload` is `{ role: "partner" | "admin", iat, exp }` (24h lifetime).
  - Cookie attributes: `HttpOnly; SameSite=Strict; Path=/` plus `Secure` when request protocol is `https:`.
  - An `admin` session is also allowed on partner routes (`/`, `GET /api/code`, `DELETE /api/code`, `POST /api/request`) so the owner can test the partner screen seamlessly.
- **CSRF defense:** For cookie-authenticated mutating requests (`POST`, `DELETE`), verify `Origin` matches the request URL origin whenever `Origin` is present, and require `SameSite=Strict` cookies.
- **Input validation:** Codes accept numeric digits only after stripping spaces/hyphens (`^\d{4,8}$`). Reject anything else with `400`.
- **Security headers on all responses:**
  - `Cache-Control: no-store`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: no-referrer`
  - On HTML pages: `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'` and `<meta name="robots" content="noindex, nofollow">`.
- **`GET /robots.txt`:** `User-agent: *\nDisallow: /`.
- **No code leaks:** Never include the code value in email alerts or `console.log`. Never expose `ALERT_TO_EMAIL`, `APPS_SCRIPT_WEBHOOK_URL`, or upstream Resend/Apps Script error bodies to partner endpoints.

## HTTP API Contract

| Route | Auth | Request | Response |
| --- | --- | --- | --- |
| `GET /` | Public shell | — | Partner HTML UI |
| `GET /admin` | Public shell | — | Admin HTML UI |
| `GET /styles.css`, `/partner.js`, `/admin.js`, `/robots.txt` | Public | — | Static assets |
| `GET /api/me` | Public | — | `{ authenticated, role }` |
| `POST /api/login` | Public (rate-limited) | `{ role: "partner" \| "admin", passcode }` | `{ ok: true, role }` + `Set-Cookie`; `401` on bad passcode; `429` after 10 failures / 15m |
| `POST /api/logout` | Public | — | `{ ok: true }` + cleared cookie |
| `GET /api/code` | `partner` or `admin` | — | `{ code: { value, source, createdAt, expiresAt } \| null, pendingRequest: { requestedAt, autoChecking } \| null, serverTime }`. If no active code, `pendingRequest` exists, `APPS_SCRIPT_WEBHOOK_URL` is set, `scanCount < 8`, and `now - lastScanAt >= 15_000`, triggers an on-demand scan against Apps Script first and returns the fresh code immediately if found. |
| `DELETE /api/code` | `partner` or `admin` | — | `{ ok: true }` (deletes `code:latest`) |
| `POST /api/request` | `partner` or `admin` | — | Enforces 60s cooldown (`429` with `{ error, retryAfterSeconds }`). Checks Apps Script immediately first if configured; if a fresh code is found, stores it and returns `{ ok: true, found: true, code, alertMode: "auto" }` without sending an alert email. Otherwise writes `request:pending` and attempts Resend/fallback alert, returning `{ ok: true, found: false, alertMode: "instant" \| "queued", requestedAt, autoChecking, cooldownSeconds: 60 }`. |
| `POST /api/admin/code` | `admin` | `{ code }` | `{ ok: true, code: { value, source: "manual", createdAt, expiresAt } }` (clears `request:pending`) |
| `GET /api/admin/status` | `admin` | — | `{ code, pendingRequest, instantAlertsConfigured, onDemandCheckConfigured, serverTime }` |
| `POST /api/ingest/code` | `Bearer INGEST_SECRET` | `{ code, receivedAt? }` | Validates `^\d{4,8}$` (and optional finite epoch ms `receivedAt`). If `receivedAt` is provided and `receivedAt + CODE_TTL_SECONDS*1000 <= now`, returns `{ ok: true, ignored: "expired" }` without overwriting a newer code. Otherwise stores `code:latest` (`source: "email"`, `createdAt`, `expiresAt`) and clears `request:pending`; returns `{ ok: true, expiresAt }`. |
| `GET /api/ingest/pending-request` | `Bearer INGEST_SECRET` | — | `{ pending: false }` or `{ pending: true, requestedAt }` (only `true` when `alertSent === false`) |
| `POST /api/ingest/pending-request/ack` | `Bearer INGEST_SECRET` | — | `{ ok: true }` (sets `alertSent: true, alertSentAt: now` if `request:pending` exists) |

### On-Demand Scan + Alert Email Delivery Logic
1. On `POST /api/request`:
   - Enforce `ratelimit:request` (60s cooldown).
   - If `APPS_SCRIPT_WEBHOOK_URL` is configured, call it immediately (`POST` JSON `{ secret: INGEST_SECRET, action: "check_code", maxAgeMs: CODE_TTL_SECONDS * 1000, sendAlertIfMissing: false }` — timeout ~8s).
     - If it returns `{ ok: true, found: true, code, receivedAt }` and the code is valid and unexpired (`receivedAt + CODE_TTL_SECONDS * 1000 > now`), store `code:latest`, clear `request:pending`, and return `{ ok: true, found: true, code, alertMode: "auto" }` (no need to bother the owner with an alert email).
   - Otherwise, write `request:pending` with `{ requestedAt: now, alertSent: false, alertSentAt: null, lastScanAt: now, scanCount: appsScriptCalled ? 1 : 0 }`.
   - If `RESEND_API_KEY` and `ALERT_TO_EMAIL` are set, call Resend `POST https://api.resend.com/emails` (sender: `RESEND_FROM_EMAIL`, to: `ALERT_TO_EMAIL`, subject: `"[Code Relay] Login code requested"`, plain-text body: request time + `<origin>/admin` link, NO code).
   - If Resend returns `2xx`, update `request:pending` to `alertSent: true, alertSentAt: now` and respond `alertMode: "instant"`.
   - If Resend is not configured or fails, and `APPS_SCRIPT_WEBHOOK_URL` is configured, call Apps Script with `{ secret: INGEST_SECRET, action: "send_alert", requestedAt: now }` so the owner gets the fallback email immediately instead of waiting for a passive trigger; on success mark `alertSent: true, alertSentAt: now` and respond `alertMode: "instant"`, else leave `alertSent: false` and respond `alertMode: "queued"`.
2. While `request:pending` is active and `code:latest` is empty:
   - Each `GET /api/code` poll checks whether `APPS_SCRIPT_WEBHOOK_URL` is configured, `scanCount < 8`, and `now - lastScanAt >= 15_000`.
   - If so, increment `scanCount` and update `lastScanAt = now` in `request:pending` *before* awaiting the fetch (prevents duplicate concurrent scans), call Apps Script `{ secret: INGEST_SECRET, action: "check_code", maxAgeMs: CODE_TTL_SECONDS * 1000, sendAlertIfMissing: !pending.alertSent }`, and if a fresh code is returned, store `code:latest` and delete `request:pending`. If `alertSent === true` is returned without a code, mark `request:pending.alertSent = true`.
   - Once `scanCount >= 8` (~2 min after click), stop auto-polling Apps Script; manual `/admin` paste and the optional 5-minute passive trigger remain active.
   - Note: `POST /api/request` sets `ratelimit:request` after checking it; minor concurrent duplicate clicks are harmless for a 2-person app.

## Google Apps Script (`scripts/gmail-code-relay.gs`)

- Stored in the repo as a copy-paste script with clear setup instructions in `README.md`.
- Deployed as a **Web App** (`Execute as: Me`, `Who has access: Anyone`) for instant on-demand checks from the Worker, **plus** an optional **5-minute** passive background trigger (`288 runs/day`, comfortable margin inside Google's 90 min/day consumer quota).
- Reads configuration from `PropertiesService.getScriptProperties()`:
  - `RELAY_URL` (e.g., `https://login-code-relay.<subdomain>.workers.dev`, no trailing slash)
  - `INGEST_SECRET` (matches Worker's `INGEST_SECRET`)
  - `ALERT_TO_EMAIL` (optional; falls back to `Session.getActiveUser().getEmail()`)
  - `PROCESSED_IDS` (internal JSON array of the last 50 processed Gmail message IDs)
- **Web App entrypoints (`doPost(e)` / `doGet()`):**
  - `doGet()` always returns JSON `{ ok: false, error: "POST required" }` without touching Gmail.
  - `doPost(e)` parses JSON body `{ secret, action, maxAgeMs?, sendAlertIfMissing?, requestedAt? }`:
    - Verifies `secret` against `INGEST_SECRET` using a constant-time string comparison (rejects missing/invalid secret immediately without reading Gmail).
    - `action === "check_code"`: scans `from:mail.instagram.com newer_than:1h` for an unprocessed login code received within `maxAgeMs` (default `300_000` ms, capped `<= 900_000` ms). If found, marks its message ID in `PROCESSED_IDS` and returns `{ ok: true, found: true, code, receivedAt }`. If not found and `sendAlertIfMissing === true`, sends the alert email via `MailApp.sendEmail()` and returns `{ ok: true, found: false, alertSent: true }`. Otherwise returns `{ ok: true, found: false, alertSent: false }`.
    - `action === "send_alert"`: sends the alert email via `MailApp.sendEmail()` (`"[Code Relay] Login code requested"` + `${RELAY_URL}/admin`, NO code) and returns `{ ok: true, alertSent: true }`.
    - Never returns email subjects, bodies, senders, or other messages.
- **Passive trigger `syncRelay()` (optional, every 5 minutes via `setup()`):**
  1. **Check Gmail for Instagram login codes:**
     - Query: `from:mail.instagram.com newer_than:1h`.
     - Collect individual messages across matching threads whose `id` is not in `PROCESSED_IDS` and whose timestamp is within the last `CODE_TTL_SECONDS` window (default `5` min, capped `<= 10` min; never forwards stale emails on first run).
     - Sort unprocessed messages ascending by date so the freshest matching code is POSTed last.
     - Match code strictly using a pure helper `extractInstagramCode(subject, body)` (English, `@mail.instagram.com`):
       - Strips common footer disclaimers (e.g., *"if this wasn't you, you can reset your password"* / *"ignore this email"*) before running negative-intent checks.
       - Rejects non-login security emails whose subject/main body indicate password reset, email/phone change, or account deletion (e.g., `reset your password`, `change your email`, `change your phone`, `new email address`, `delete your account`, `deactivate`).
       - Requires explicit login/2FA intent keywords (e.g., `log in`, `login code`, `logging in`, `two-factor`, `authentication code`, `verification code`, `security code`, `confirmation code`, `verify your login`).
       - Extracts a standalone unspaced 6- or 8-digit code (`\b(\d{6}|\d{8})\b`), avoiding years, dates, and URL query strings.
     - For each message with an extracted code, POST `{ code, receivedAt }` to `/api/ingest/code` with `Authorization: Bearer <INGEST_SECRET>`; only append message ID to `PROCESSED_IDS` after a `2xx` response (messages without a matching code are also marked processed so they aren't re-parsed every run).
  2. **Send fallback alert email if needed:**
     - `GET /api/ingest/pending-request` with `Authorization: Bearer <INGEST_SECRET>`.
     - If `pending === true`, send email via `MailApp.sendEmail()` to `ALERT_TO_EMAIL` (defaulting to `Session.getActiveUser().getEmail()`) with subject `"[Code Relay] Login code requested"` and body with the request time + `${RELAY_URL}/admin` link, then `POST /api/ingest/pending-request/ack`.
- **`setup()`:** Validates required properties (`RELAY_URL`, `INGEST_SECRET`), removes any existing `syncRelay` triggers to avoid duplicates, and registers a **5-minute** time-driven trigger (optional—on-demand Web App works even without it).
- **`testConnection()`:** Calls `GET /api/ingest/pending-request` and logs HTTP status so setup errors surface immediately.

## UI Behavior

### Partner View (`/`)
- Clean, calm, mobile-first dark-friendly design with large `tabular-nums` monospace digits grouped for readability (e.g., `482 913` for 6 digits, `4829 1304` for 8 digits; copies raw digits without spaces).
- **Locked state:** Centered passcode form.
- **Unlocked — waiting:** Shows "No active code right now", subtle hint ("Tap below right after Instagram emails the code — we'll check automatically"), and **"Need a code?"** button. Shows inline confirmation once tapped + cooldown timer (`60s`) and live status ("Checking Gmail automatically…", "Alert email sent", or "Code found!").
- **Unlocked — active code:** Displays large code, source label (`From email` or `Sent manually`), live countdown timer + progress bar until `expiresAt`, **Copy** button (brief "Copied" feedback), and **Got it · Clear** button (calls `DELETE /api/code`).
- Polls `GET /api/code` every `3` seconds while the tab is visible; pauses when hidden and refreshes immediately when tab becomes visible again.
- Includes a small **Lock** link/button (`POST /api/logout`).

### Owner View (`/admin`)
- **Locked state:** Centered admin passcode form.
- **Unlocked:**
  - Highlighted banner when `pendingRequest` is active ("Code requested Xm Ys ago").
  - Quick manual code form (`inputmode="numeric"`, Enter submits, strips spaces/hyphens) with **Send Code** button.
  - Current active code card (value, source, countdown) + **Clear Now** button.
  - Small status footer indicating whether instant email alerts (Resend) and on-demand Gmail checks (`APPS_SCRIPT_WEBHOOK_URL`) are configured.
  - Polls `GET /api/admin/status` every `3` seconds while visible.
  - Includes **Open Partner View** link and **Lock** button.

## Verification Plan
- Unit/integration tests (Node built-in `node --test`, zero extra heavy test frameworks) exercising:
  - Worker handler directly with an in-memory KV double and mocked `fetch`: login/logout, role separation, same-passcode guard, constant-time compare, IP login rate limiting, `POST /api/request` cooldown, on-demand Apps Script check (found immediately without emailing, not found → alerts + burst retry capped at 8 checks / 15s spacing), Resend instant alert success & failure fallback, `/api/ingest/*` Bearer auth & `receivedAt` expiry handling (including dropping expired emails and `<60s` remaining TTL), manual code clearing pending requests, `DELETE /api/code`, code regex validation, CSRF `Origin` checks, and security headers/CSP.
  - Apps Script `extractInstagramCode`, `doPost` secret check / actions, and message-ID dedup logic tested via Node on realistic positive and negative `@mail.instagram.com` English email samples (6-digit, 8-digit, HTML/URL noise, password-reset/email-change/account-deletion rejections, legitimate login emails with *"reset your password"* footer disclaimer, marketing emails, same-thread follow-up emails).
- Smoke check local syntax and Wrangler config validity (`wrangler.toml` / dry-run build if installed).
- Clear `README.md` with step-by-step setup for: Cloudflare Workers + KV deploy, setting secrets, optional Resend instant alerts, deploying `scripts/gmail-code-relay.gs` as a Web App, and optional 5-minute passive trigger setup.

## Left to the Builder
- Exact file organization under `src/` and TypeScript vs plain ES modules (prefer clean TypeScript with Wrangler's built-in bundling, or minimal JS with JSDoc if zero build step is cleaner).
- Exact visual styling (palette, spacing, typography) matching the mobile-first calm aesthetic.
- Exact wording of minor UI labels and README instructions.
- Extracting pure shared helpers (e.g., code parsing/formatting) so Worker and tests stay concise and maintainable.
