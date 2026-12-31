# EVO email

Connect one or more mailboxes — Gmail, Hotmail/Outlook, Proton (via Bridge) or
any generic IMAP/SMTP host — and give the agent per-account control over what
it may read, send and react to.

## What it is

Every mailbox is a record in the central config `email.accounts` block, keyed by
a stable local name. Each record carries the agent's **capabilities** for that
account, **allowances** on outbound mail and an optional **trigger**. The `email`
tool (`accounts`, `read`, `send`, `watch`) is the agent's only door
into mail, and it enforces all of that server-side: an agent cannot be talked
past a capability, an allowlist or a quota, and it can never change capabilities
itself — those live in the config and only the user edits them there. The model
never handles a credential: app passwords and OAuth tokens are entered by the
user in `/email` (input masked) and read from the credential store by the
transport; no tool action takes a password.

## Connecting accounts

Accounts live in `~/.config/evo/opencode.json` (the central config; the
normalize whitelist keeps the block). Example:

```json
{
  "email": {
    "accounts": {
      "work": {
        "provider": "gmail",
        "capabilities": { "read": true, "write": false, "trigger": false }
      },
      "alerts": {
        "provider": "generic",
        "host": "mail.example.com",
        "port": 993,
        "username": "alerts@example.com",
        "capabilities": { "read": false, "write": true, "trigger": true },
        "allowances": { "sendAllowlist": ["boss@example.com"], "maxPerDay": 5 },
        "trigger": { "target": { "sessionID": "ses_…" }, "folders": ["INBOX", "Alerts"], "pollMs": 30000 }
      }
    }
  }
}
```

- `provider` picks the IMAP/SMTP preset: `gmail`, `hotmail`, `proton` (expects
  Proton Mail Bridge on loopback) or `generic` (set `host`/`port` yourself).
- `capabilities` default safely: **read yes, write no, trigger no**. Set them
  explicitly per account — that is the control surface.
- `allowances.sendAllowlist` restricts recipients; `allowances.maxPerDay` caps
  outbound mail per account per day (counted in KV, reset by date).
- `trigger.target.sessionID` is the session a new-mail trigger feeds;
  `trigger.folders` narrows the watched folders (default INBOX); `trigger.pollMs`
  sets the poll interval (default 60 s).

Secrets never live in the config. App passwords are stored in the EVO
credential store under the integration id `email:<account key>`; the `/email`
manager stores or replaces them through the `evo.email` RPC, which writes the
credential store — never the config file. The manager masks the input as dots
while you type it; it lands only in the private credential database.

## Managing accounts

`/email` (and the palette) opens the manager: one row per account with its
provider, user, capability chips (`[R]` read, `[W]` send, `[T]` trigger — click
or the keys to toggle), trigger summary, secret dot and last connection test.
Keys: `a` add (provider pick → address → host for generic), `enter`/`t` test
the selected account's IMAP+SMTP auth, `s` store its app password, `x` remove
(confirm-gated), `↑↓` select, `esc` back. Account records are central config —
the manager writes them in place (comments survive, malformed files are never
wiped) and the running server picks them up through its config watcher, so
toggles and additions apply without a restart. The test action probes both
sides per account and reports failures verbatim; it is capability-independent
(a diagnostic, not an agent action).

## OAuth: Gmail, Hotmail, and why Proton has none

Proton has no OAuth for mailboxes at all — Proton authenticates with its own
SRP scheme, and the official integration path **is** Proton Mail Bridge: log in
once in Bridge, and EVO connects to the bridge's local IMAP/SMTP relay
(`127.0.0.1:1143`/`1025`). Bridge relays speak plaintext on loopback, so bridge
accounts default to `secure: false`; no client id, no device flow, nothing to
register. The `proton` provider preset is exactly that.

Gmail and Hotmail both speak OAuth, with different flows because the providers
differ:

- **Gmail** uses Google's installed-app flow: authorization code + **PKCE (S256)**
  + a loopback redirect (`http://127.0.0.1:<port>`). Google's token endpoint
  does not accept a device grant (verified: `unsupported_grant_type`), so there
  is no device flow here. Register a **Desktop app** OAuth client at
  console.cloud.google.com/apis/credentials and put its client id on the account
  (`auth: "oauth"`); the manager's add flow asks for it, and `o` opens the
  browser consent. The default scope is `https://mail.google.com/` (override with
  the account's `scope` field).
- **Hotmail** uses Microsoft's **device code flow** against `/common` (works for
  personal and work accounts): register a free app at portal.azure.com, set the
  client id, press `o`, enter the code. The default scope is the IMAP one
  (`https://outlook.office.com/IMAP.AccessAsUser.All offline_access`); Microsoft's
  personal-account scope matrix varies, so if SMTP XOAUTH2 is refused, widen
  `scope` and retry — the test action (`enter`/`t`) reports the provider's error
  verbatim.

Tokens from either flow land in the credential store as an `oauth` value and
refresh through the store's flock'd refresh, so concurrent readers never exchange
twice. `generic` accounts with `auth: "oauth"` use the Microsoft flow; steer them
with the provider/scope fields. Without a `clientId` the sign-in refuses with
provider-specific guidance instead of guessing.

## Triggers

Trigger-enabled accounts are watched by one polling loop per process. Freshness
is **uid-based, not seen-flag-based**: every watched folder keeps its own UID
watermark (and UIDVALIDITY — a mailbox rebuild resets it and re-delivers the
window once), so an INBOX watermark can never mask new mail in another folder,
and mail you already read in another client still triggers. Each poll searches
a rolling 48-hour window (cheap on large mailboxes, bounded after downtime) and
delivers **one summary steer per account per poll**, aggregating every folder:
folder, sender, subject and UID per message (capped at 50 lines, remainder
summarised), with the bodies one `email read` call away. Watermarks live in KV
and resume across restarts; if delivery fails (e.g. the target session vanished)
the watermarks roll back, so mail is never marked seen without reaching a
session. `trigger.target.sessionID` feeds that session directly;
`trigger.target.agent` resolves to the newest session running that agent (among
the newest 200) and is skipped with a visible note when none exists.
`trigger.folders` narrows the watched folders (default INBOX; blank entries are
ignored); `trigger.pollMs` sets the poll interval (default 60 s, effective floor
one loop tick = 15 s). A burst beyond 200 messages per folder per poll drains
on later polls as the watermark advances. The `watch` action reports per-folder
poll state.

The tool and the watcher stay out of confined workspace environments (the same
gate automations use): email is a machine-level integration tied to the server
Location, so a confined session never runs its own duplicate watcher.

## Files

- Schema: `packages/schema/src/email.ts` (records, presets), central config
  `email` block, normalize whitelist.
- Core: `packages/core/src/email.ts` (resolution + send enforcement),
  `email/service.ts` (service, watcher, quotas), `email/transport.ts`
  (IMAP/SMTP), `tool/plugin/email.ts` (the agent tool).
- Deps: `imapflow`, `mailparser`, `nodemailer` (packages/core).