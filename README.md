# Login Code Relay

A tiny, private, two-person web app that automatically relays Instagram login verification codes from your **Gmail (`@mail.instagram.com`)** to a passphrase-protected page — on demand when your partner taps **"Need a code?"** — and alerts your email so you can paste WhatsApp codes manually in `/admin` whenever needed.

## How it works

1. Your partner opens `/` in any browser, unlocks it with the **partner passcode**, and taps **"Need a code?"** right after Instagram emails your Gmail.
2. The Cloudflare Worker immediately triggers your private **Google Apps Script Web App**:
   - If the email is already in Gmail, the code pops up on her screen in **~2–3 seconds** (no alert email sent).
   - If it hasn't arrived yet, you get an alert email (never containing the code) and the site auto-checks Gmail **every 15 seconds for ~2 minutes** (up to 8 checks).
3. If a code came on WhatsApp instead, open `/admin`, unlock with your **admin passcode**, and paste the code so it appears on her screen immediately.
4. Only the single latest code is stored, auto-expires after **5 minutes** (from when the email arrived), and can be cleared instantly.

---

## 1. Run tests & local dev

Requires Node.js 24+ (zero runtime dependencies):

```powershell
npm test
```

For local Wrangler dev:

```powershell
Copy-Item .dev.vars.example .dev.vars
# Edit .dev.vars with your own test passcodes and random secrets
npm run dev
```

---

## 2. Deploy to Cloudflare Workers + KV (free tier, no credit card)

1. Log in to Cloudflare once:
   ```powershell
   npx wrangler login
   ```
2. Create the KV namespace:
   ```powershell
   npx wrangler kv namespace create RELAY_KV
   ```
3. Open `wrangler.toml`, uncomment the `[[kv_namespaces]]` block, and paste the returned `id`.
4. Generate strong random values for `INGEST_SECRET` and `SESSION_SECRET` (e.g., via `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), then store your secrets on Cloudflare:
   ```powershell
   npx wrangler secret put PARTNER_PASSCODE
   npx wrangler secret put ADMIN_PASSCODE
   npx wrangler secret put INGEST_SECRET
   npx wrangler secret put SESSION_SECRET
   ```
   *(Important: `PARTNER_PASSCODE` and `ADMIN_PASSCODE` **must** be different — admin login refuses to work if they match.)*
5. Deploy:
   ```powershell
   npm run deploy
   ```
   Save the printed URL (e.g., `https://login-code-relay.<your-subdomain>.workers.dev`).

---

## 3. Set up the Gmail Google Apps Script (on-demand + optional passive check)

1. Go to [script.google.com](https://script.google.com) while signed into the Gmail account receiving Instagram emails.
2. Click **New project**, replace the contents of `Code.gs` with [scripts/gmail-code-relay.gs](scripts/gmail-code-relay.gs), and save.
3. Open **Project Settings** (gear icon) → **Script Properties** and add:
   - `RELAY_URL` = your Worker URL (no trailing slash)
   - `INGEST_SECRET` = the exact same `INGEST_SECRET` you set on Cloudflare
   - `ALERT_TO_EMAIL` = *(optional)* where fallback alert emails go (defaults to this Gmail address)
4. Click **Deploy → New deployment**:
   - Type: **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone** *(required for Cloudflare to reach `doPost`; requests without `INGEST_SECRET` are rejected before touching Gmail)*
   - Authorize Gmail / Mail permissions when prompted, then copy the `/exec` URL.
5. Store that Web App URL as a secret on Cloudflare:
   ```powershell
   npx wrangler secret put APPS_SCRIPT_WEBHOOK_URL
   ```
6. *(Optional)* Back in Apps Script:
   - Select `testConnection` and click **Run** to confirm HTTP `200`.
   - Select `setup` and click **Run** if you also want a relaxed **5-minute** background trigger (288 runs/day, well inside Google's 90 min/day consumer quota). Without it, on-demand checks when she taps **"Need a code?"** still work and use **0 min/day** of trigger quota.

---

## 4. Optional: Instant email alerts via Resend

Even without Resend, Apps Script sends alert emails immediately via `MailApp.sendEmail()` when you configure `APPS_SCRIPT_WEBHOOK_URL`. If you'd prefer alerts sent from an external sender (so Gmail always shows a fresh phone notification instead of a self-sent email):

1. Create a free account at [resend.com](https://resend.com) and create an API key.
   - Without a custom domain, Resend's default `onboarding@resend.dev` sender delivers to your own verified Resend account email.
2. Set both secrets on Cloudflare:
   ```powershell
   npx wrangler secret put ALERT_TO_EMAIL
   npx wrangler secret put RESEND_API_KEY
   ```

---

## Security notes

- **Never share `ADMIN_PASSCODE`, `INGEST_SECRET`, or `APPS_SCRIPT_WEBHOOK_URL`.**
- Verification codes are never included in alert emails or logs.
- Password-reset, email-change, phone-change, and account-deletion emails are intentionally ignored by `extractInstagramCode`.
- If you suspect a secret leaked, rotate it with `npx wrangler secret put ...` (and update `INGEST_SECRET` in Apps Script Script Properties if changed).
