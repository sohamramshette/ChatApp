import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const SCRIPT_PATH = path.resolve("scripts/gmail-code-relay.gs");

function loadAppsScript({
  props = {},
  threads = [],
  fetchHandler = () => ({ status: 200, body: "{}" }),
  nowMs = 1_700_000_000_000,
  activeUserEmail = "owner@gmail.com",
  effectiveUserEmail = "owner@gmail.com",
} = {}) {
  const scriptSource = fs.readFileSync(SCRIPT_PATH, "utf8");
  const propMap = new Map(Object.entries(props));
  const sentEmails = [];
  const fetchCalls = [];
  const triggers = [];
  let gmailSearchCalls = 0;
  let lockAcquireCalls = 0;
  let lockReleaseCalls = 0;

  class MockDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(nowMs);
      else super(...args);
    }
    static now() {
      return nowMs;
    }
  }

  const sandbox = {
    Date: MockDate,
    console,
    Logger: { log: () => {} },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propMap.has(k) ? propMap.get(k) : null),
        setProperty: (k, v) => propMap.set(k, String(v)),
      }),
    },
    Session: {
      getActiveUser: () => ({
        getEmail: () => activeUserEmail,
      }),
      getEffectiveUser: () => ({
        getEmail: () => effectiveUserEmail,
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => {
          lockAcquireCalls += 1;
          return true;
        },
        releaseLock: () => {
          lockReleaseCalls += 1;
        },
      }),
    },
    GmailApp: {
      search: (query) => {
        gmailSearchCalls += 1;
        return threads.map((messages) => ({
          getMessages: () =>
            messages.map((m) => ({
              getId: () => m.id,
              getDate: () => new MockDate(m.receivedAt),
              getSubject: () => m.subject || "",
              getPlainBody: () => m.plainBody || "",
              getBody: () => m.htmlBody || "",
              getFrom: () => m.from || "security@mail.instagram.com",
            })),
        }));
      },
    },
    MailApp: {
      sendEmail: (toOrObj, subject, body) => {
        if (typeof toOrObj === "object") {
          sentEmails.push(toOrObj);
        } else {
          sentEmails.push({ to: toOrObj, subject, body });
        }
      },
    },
    UrlFetchApp: {
      fetch: (url, options = {}) => {
        fetchCalls.push({ url, options });
        const res = fetchHandler(url, options);
        return {
          getResponseCode: () => res.status,
          getContentText: () =>
            typeof res.body === "string" ? res.body : JSON.stringify(res.body),
        };
      },
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (text) => ({
        _text: text,
        _mimeType: null,
        setMimeType(m) {
          this._mimeType = m;
          return this;
        },
        getContent() {
          return this._text;
        },
      }),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => {
        const idx = triggers.indexOf(t);
        if (idx !== -1) triggers.splice(idx, 1);
      },
      newTrigger: (fnName) => ({
        timeBased: () => ({
          everyMinutes: (mins) => ({
            create: () => {
              const t = { getHandlerFunction: () => fnName, mins };
              triggers.push(t);
              return t;
            },
          }),
        }),
      }),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(scriptSource, sandbox, { filename: SCRIPT_PATH });

  return {
    sandbox,
    propMap,
    sentEmails,
    fetchCalls,
    triggers,
    getGmailSearchCalls: () => gmailSearchCalls,
    getLockCounts: () => ({ acquired: lockAcquireCalls, released: lockReleaseCalls }),
  };
}

function parseOutput(output) {
  return JSON.parse(output.getContent());
}

test("extractInstagramCode extracts legitimate 6- and 8-digit English login codes", () => {
  const { sandbox } = loadAppsScript();

  assert.equal(
    sandbox.extractInstagramCode(
      "Instagram verification code",
      "Hi, someone tried to log in to your account. Use verification code 482913 to finish logging in.",
    ),
    "482913",
  );

  assert.equal(
    sandbox.extractInstagramCode(
      "84920173 is your Instagram authentication code",
      "Enter this two-factor authentication code to log in: 84920173",
    ),
    "84920173",
  );

  // Legitimate login email containing footer reset-password disclaimer
  assert.equal(
    sandbox.extractInstagramCode(
      "New login to Instagram",
      "Use security code 519284 to log in.\n\nIf this wasn't you, you can reset your password to secure your account.",
    ),
    "519284",
  );

  // Ignores URL query string numeric IDs and hex colors in HTML
  assert.equal(
    sandbox.extractInstagramCode(
      "Log in to Instagram",
      '<div style="color:#123456"><a href="https://instagram.com/n/?uid=99887766&code=777777">link</a><p>Your login code is 604129.</p></div>',
    ),
    "604129",
  );
});

test("extractInstagramCode rejects non-login security codes, marketing, and spaced digits", () => {
  const { sandbox } = loadAppsScript();

  assert.equal(
    sandbox.extractInstagramCode(
      "Reset your Instagram password",
      "Use verification code 123456 to reset your password.",
    ),
    null,
  );
  assert.equal(
    sandbox.extractInstagramCode(
      "Confirm your new email address",
      "Enter confirmation code 234567 to change your email address.",
    ),
    null,
  );
  assert.equal(
    sandbox.extractInstagramCode(
      "Change your phone number on Instagram",
      "Your verification code is 345678.",
    ),
    null,
  );
  assert.equal(
    sandbox.extractInstagramCode(
      "Delete your Instagram account",
      "Enter security code 456789 to delete your account.",
    ),
    null,
  );
  assert.equal(
    sandbox.extractInstagramCode(
      "See what you missed on Instagram",
      "Promo order #554433 expires in 2026!",
    ),
    null,
  );
  assert.equal(
    sandbox.extractInstagramCode(
      "Instagram verification code",
      "Your login code is 123 456.",
    ),
    null,
  );
  assert.equal(
    sandbox.extractInstagramCode(
      "Instagram verification code",
      "Your login code is 12345.",
    ),
    null,
  );
  // Broader non-login security phrasing
  for (const [subj, body] of [
    ["Forgot your password?", "Use code 123456 to regain access."],
    ["Change your password", "Verification code 234567."],
    ["Update your email address", "Confirmation code 345678."],
    ["Verify your email on Instagram", "Enter code 456789 to verify your email."],
    ["Add a phone number", "Security code 567890."],
    ["Verify your phone number", "Verification code 678901."],
    ["Receipt for order 889900", "Thanks for reading. Log in to manage preferences."],
  ]) {
    assert.equal(sandbox.extractInstagramCode(subj, body), null, `should reject: ${subj}`);
  }
});

test("extractInstagramCode allows real login emails with varied footer disclaimers", () => {
  const { sandbox } = loadAppsScript();
  assert.equal(
    sandbox.extractInstagramCode(
      "New login to Instagram",
      "Use login code 612345.\n\nDidn't request this? Reset your password.",
    ),
    "612345",
  );
  assert.equal(
    sandbox.extractInstagramCode(
      "Instagram login code",
      "Your verification code is 723456. If you didn't log in, reset your password.",
    ),
    "723456",
  );
  assert.equal(
    sandbox.extractInstagramCode(
      "Log in to Instagram",
      "Use 834567 to log in. Not you? Change your password.",
    ),
    "834567",
  );
  // Real Instagram templates with >24 chars between keyword and digits
  assert.equal(
    sandbox.extractInstagramCode(
      "Verify your account",
      "Someone tried to log in to your Instagram account. Please use the following code to confirm your identity: 418273\nIf you didn't do this, change your password.",
    ),
    "418273",
  );
  assert.equal(
    sandbox.extractInstagramCode(
      "Instagram",
      "Please enter the following code to log in to your account:\n\n529384",
    ),
    "529384",
  );
  assert.equal(
    sandbox.extractInstagramCode(
      "Confirm it's you",
      "Use this verification code to confirm it's you on Instagram:\n630495",
    ),
    "630495",
  );
});

test("doPost check_code supports includeProcessed for manual Fetch latest code button", () => {
  const now = 1_700_000_000_000;
  const env = loadAppsScript({
    nowMs: now,
    props: {
      RELAY_URL: "https://relay.example",
      INGEST_SECRET: "top-secret",
      PROCESSED_IDS: JSON.stringify(["msg-already-seen"]),
    },
    threads: [
      [
        {
          id: "msg-already-seen",
          receivedAt: now - 30_000,
          subject: "Verify your account",
          plainBody: "Please use the following code to confirm your identity: 418273",
        },
      ],
    ],
  });

  // Default skips already-processed message
  const normal = parseOutput(
    env.sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          secret: "top-secret",
          action: "check_code",
          maxAgeMs: 300_000,
        }),
      },
    }),
  );
  assert.equal(normal.found, false);

  // includeProcessed: true re-fetches the latest matching code inside maxAgeMs
  const refetch = parseOutput(
    env.sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          secret: "top-secret",
          action: "check_code",
          maxAgeMs: 300_000,
          includeProcessed: true,
        }),
      },
    }),
  );
  assert.deepEqual(refetch, { ok: true, found: true, code: "418273", receivedAt: now - 30_000 });
});

test("collectUnprocessedMessages rejects spoofed sender display names and domain prefixes", () => {
  const now = 1_700_000_000_000;
  const env = loadAppsScript({
    nowMs: now,
    props: { RELAY_URL: "https://relay.example", INGEST_SECRET: "top-secret" },
    threads: [
      [
        {
          id: "spoof-1",
          receivedAt: now - 10_000,
          from: '"mail.instagram.com" <attacker@evil.com>',
          subject: "Instagram login code",
          plainBody: "Your login code is 111111.",
        },
        {
          id: "spoof-2",
          receivedAt: now - 9_000,
          from: "security@mail.instagram.com.evil.com",
          subject: "Instagram login code",
          plainBody: "Your login code is 222222.",
        },
        {
          id: "real-1",
          receivedAt: now - 5_000,
          from: "Instagram <security@MAIL.INSTAGRAM.COM>",
          subject: "Instagram login code",
          plainBody: "Your login code is 333333.",
        },
      ],
    ],
  });

  const res = parseOutput(
    env.sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          secret: "top-secret",
          action: "check_code",
          maxAgeMs: 300_000,
        }),
      },
    }),
  );
  assert.deepEqual(res, { ok: true, found: true, code: "333333", receivedAt: now - 5_000 });
  assert.equal(env.getLockCounts().acquired, 1);
  assert.equal(env.getLockCounts().released, 1);
});

test("doGet always rejects without touching Gmail", () => {
  const env = loadAppsScript({
    props: { RELAY_URL: "https://relay.example", INGEST_SECRET: "top-secret" },
  });
  const body = parseOutput(env.sandbox.doGet());
  assert.deepEqual(body, { ok: false, error: "POST required" });
  assert.equal(env.getGmailSearchCalls(), 0);
});

test("doPost rejects bad or missing secret without touching Gmail or MailApp", () => {
  const env = loadAppsScript({
    props: { RELAY_URL: "https://relay.example", INGEST_SECRET: "top-secret" },
  });

  const missing = parseOutput(
    env.sandbox.doPost({ postData: { contents: JSON.stringify({ action: "check_code" }) } }),
  );
  assert.equal(missing.ok, false);

  const wrong = parseOutput(
    env.sandbox.doPost({
      postData: { contents: JSON.stringify({ secret: "wrong", action: "check_code" }) },
    }),
  );
  assert.equal(wrong.ok, false);
  assert.equal(env.getGmailSearchCalls(), 0);
  assert.equal(env.sentEmails.length, 0);
});

test("doPost check_code returns fresh code, skips alert when found, handles same-thread follow-up, and leaks no email metadata", () => {
  const now = 1_700_000_000_000;
  const env = loadAppsScript({
    nowMs: now,
    props: { RELAY_URL: "https://relay.example", INGEST_SECRET: "top-secret" },
    threads: [
      [
        {
          id: "msg-1",
          receivedAt: now - 30_000,
          subject: "Login code 111222",
          plainBody: "Your Instagram login code is 111222.",
        },
      ],
    ],
  });

  const first = parseOutput(
    env.sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          secret: "top-secret",
          action: "check_code",
          maxAgeMs: 300_000,
          sendAlertIfMissing: true,
        }),
      },
    }),
  );
  assert.deepEqual(first, { ok: true, found: true, code: "111222", receivedAt: now - 30_000 });
  assert.equal(env.sentEmails.length, 0);

  // Follow-up email lands in the SAME thread with a new message ID
  const env2 = loadAppsScript({
    nowMs: now + 10_000,
    props: {
      RELAY_URL: "https://relay.example",
      INGEST_SECRET: "top-secret",
      PROCESSED_IDS: env.propMap.get("PROCESSED_IDS"),
    },
    threads: [
      [
        {
          id: "msg-1",
          receivedAt: now - 30_000,
          subject: "Login code 111222",
          plainBody: "Your Instagram login code is 111222.",
        },
        {
          id: "msg-2",
          receivedAt: now + 5_000,
          subject: "Login code 333444",
          plainBody: "Use verification code 333444 to log in to Instagram.",
        },
      ],
    ],
  });

  const second = parseOutput(
    env2.sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          secret: "top-secret",
          action: "check_code",
          maxAgeMs: 300_000,
        }),
      },
    }),
  );
  assert.deepEqual(second, { ok: true, found: true, code: "333444", receivedAt: now + 5_000 });
});

test("doPost check_code ignores stale emails and sends alert email when sendAlertIfMissing is true", () => {
  const now = 1_700_000_000_000;
  const env = loadAppsScript({
    nowMs: now,
    props: {
      RELAY_URL: "https://relay.example",
      INGEST_SECRET: "top-secret",
      ALERT_TO_EMAIL: "alerts@example.com",
    },
    threads: [
      [
        {
          id: "old-1",
          receivedAt: now - 400_000,
          subject: "Login code 987654",
          plainBody: "Your Instagram login code is 987654.",
        },
      ],
    ],
  });

  const res = parseOutput(
    env.sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          secret: "top-secret",
          action: "check_code",
          maxAgeMs: 300_000,
          sendAlertIfMissing: true,
        }),
      },
    }),
  );
  assert.deepEqual(res, { ok: true, found: false, alertSent: true });
  assert.equal(env.sentEmails.length, 1);
  assert.equal(env.sentEmails[0].to, "alerts@example.com");
  assert.equal(env.sentEmails[0].subject, "[Code Relay] Login code requested");
  assert.match(env.sentEmails[0].body, /https:\/\/relay\.example\/admin/);
  assert.doesNotMatch(env.sentEmails[0].body, /987654/);
});

test("doPost send_alert uses effectiveUser email when activeUser is empty in anonymous Web App", () => {
  const env = loadAppsScript({
    activeUserEmail: "",
    effectiveUserEmail: "owner@gmail.com",
    props: { RELAY_URL: "https://relay.example", INGEST_SECRET: "top-secret" },
  });
  const res = parseOutput(
    env.sandbox.doPost({
      postData: {
        contents: JSON.stringify({
          secret: "top-secret",
          action: "send_alert",
          requestedAt: 1_700_000_000_000,
        }),
      },
    }),
  );
  assert.deepEqual(res, { ok: true, alertSent: true });
  assert.equal(env.sentEmails[0].to, "owner@gmail.com");
  assert.match(env.sentEmails[0].body, /https:\/\/relay\.example\/admin/);
});

test("syncRelay sorts messages ascending, retries failed ingest, caps PROCESSED_IDS at 50, and acks pending alerts", () => {
  const now = 1_700_000_000_000;
  const preexistingIds = Array.from({ length: 49 }, (_, i) => `prev-${i}`);
  let failSecondIngest = true;

  const env = loadAppsScript({
    nowMs: now,
    props: {
      RELAY_URL: "https://relay.example/",
      INGEST_SECRET: "top-secret",
      PROCESSED_IDS: JSON.stringify(preexistingIds),
    },
    threads: [
      [
        {
          id: "newer-msg",
          receivedAt: now - 10_000,
          subject: "Instagram login code",
          plainBody: "Your login code is 222333.",
        },
        {
          id: "older-msg",
          receivedAt: now - 60_000,
          subject: "Instagram login code",
          plainBody: "Your login code is 111000.",
        },
      ],
    ],
    fetchHandler: (url, options) => {
      if (url.endsWith("/api/ingest/code")) {
        const payload = JSON.parse(options.payload);
        if (payload.code === "222333" && failSecondIngest) {
          failSecondIngest = false;
          return { status: 500, body: { error: "temp" } };
        }
        return { status: 200, body: { ok: true } };
      }
      if (url.endsWith("/api/ingest/pending-request")) {
        return { status: 200, body: { pending: true, requestedAt: now - 5000 } };
      }
      if (url.endsWith("/api/ingest/pending-request/ack")) {
        return { status: 200, body: { ok: true } };
      }
      return { status: 404, body: {} };
    },
  });

  env.sandbox.syncRelay();

  const ingestPayloads = env.fetchCalls
    .filter((c) => c.url.endsWith("/api/ingest/code"))
    .map((c) => JSON.parse(c.options.payload));
  assert.deepEqual(
    ingestPayloads.map((p) => p.code),
    ["111000", "222333"],
  );
  assert.equal(ingestPayloads[0].receivedAt, now - 60_000);
  assert.equal(ingestPayloads[1].receivedAt, now - 10_000);

  // older-msg succeeded and was recorded; newer-msg returned 500 so it must NOT be marked processed
  const savedIds = JSON.parse(env.propMap.get("PROCESSED_IDS"));
  assert.equal(savedIds.length, 50);
  assert.equal(savedIds.includes("older-msg"), true);
  assert.equal(savedIds.includes("newer-msg"), false);

  // Pending alert sent and acked
  assert.equal(env.sentEmails.length, 1);
  assert.equal(
    env.fetchCalls.some((c) => c.url.endsWith("/api/ingest/pending-request/ack")),
    true,
  );
});

test("setup registers a single 5-minute trigger for syncRelay", () => {
  const env = loadAppsScript({
    props: { RELAY_URL: "https://relay.example", INGEST_SECRET: "top-secret" },
  });
  env.sandbox.setup();
  env.sandbox.setup();
  assert.equal(env.triggers.length, 1);
  assert.equal(env.triggers[0].getHandlerFunction(), "syncRelay");
  assert.equal(env.triggers[0].mins, 5);
});
