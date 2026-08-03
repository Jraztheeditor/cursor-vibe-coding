# Cash App Spending Tracker

> **This is a standalone app, unrelated to the rest of this repository.**
> `cursor-vibe-coding` is a generic Cursor project template; this folder is a
> separate macOS desktop app that happened to be built here because there
> was nowhere more convenient to put it. Everything it needs lives under
> this directory (`cashapp-spending-tracker/`) — its own `package.json`,
> its own dependencies, its own git history going forward.

A local Electron app for macOS that tracks your daily Cash App spending
against a budget, with a rolling "budget pool": money you don't spend on a
given day carries forward and cushions days you go over.

## Why this reads Gmail instead of calling a Cash App API

Cash App does not offer a public API for reading your own personal
transaction history — the only developer API Cash App publishes
(`developers.cash.app`) is Cash App Pay, for merchants accepting payments,
not for consumers reading their own spend. There's also no way to pull this
through Plaid: Plaid only connects to Cash App to link a bank account for
funding transfers, not to read Cash App's own transaction feed.

That leaves a few realistic options for get-your-own-data automation:

1. **Gmail parsing (what this app does)** — Cash App emails a receipt for
   most transactions. This app connects to your Gmail over IMAP, finds those
   emails, and parses amounts/counterparties out of them.
2. **CSV import** — Cash App lets you export official statements as CSV.
   More reliable, but manual/periodic rather than automatic. Not built yet;
   easy to add later if the email approach isn't cutting it.
3. **Unofficial/reverse-engineered Cash App API** — would give live data,
   but relies on scraping with your login credentials, violates Cash App's
   Terms of Service, and risks account restriction. Deliberately not
   implemented here.

## How it works

- Electron app, no bundler — plain HTML/CSS/JS in `src/`, a Node.js main
  process in `electron/`.
- `lib/gmailSync.js` connects to `imap.gmail.com` with your address and a
  Gmail **App Password**, searches for emails from Cash App's sending
  domains, and hands each one to `lib/parser.js`.
- `lib/parser.js` is a set of regexes that recognize common Cash App email
  wording ("You spent $X at Y", "You paid $X to Y", "Y sent you $X", "You
  added $X to your Cash App balance", "You cashed out $X", refunds, etc.)
  and turns them into `{ type, amount, counterparty, date }` records.
- `lib/store.js` keeps everything in a local JSON file (in Electron's
  per-user app-data directory — nothing leaves your machine, nothing is
  synced to any server) and computes the daily rollup and budget pool.
- Your Gmail App Password is encrypted at rest via Electron's `safeStorage`
  API, which on macOS is backed by the system Keychain. It is never written
  to disk in plain text and never leaves your machine.

### The budget pool

You set a daily budget (default **$25**). Each day:

- If you spend **less** than the budget, the leftover is added to a running
  pool.
- If you spend **more**, the overage is drawn from that same pool.

The pool balance is cumulative and carries forward indefinitely — it's the
"Budget pool" number on the dashboard. A day with zero Cash App activity
still banks a full day's budget into the pool, so it stays accurate even
between sync runs.

## Setup

**Requirements:** macOS, [Node.js](https://nodejs.org) 18+, a Gmail account
that receives your Cash App receipt emails, and 2-Step Verification enabled
on that Google account (required for App Passwords).

```bash
cd cashapp-spending-tracker
npm install
npm start
```

In the app:

1. Click **Settings**.
2. Generate a Gmail **App Password** at
   [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)
   (name it something like "Cash App Tracker"). This is a 16-character
   password scoped to IMAP access — not your real Gmail password.
3. Enter your Gmail address and the App Password, click **Save & test
   connection**.
4. Set your daily budget if you want something other than $25.
5. Close Settings and click **Sync now**. The app also auto-syncs every 15
   minutes while it's open.

## Improving the parser

Cash App doesn't publish a schema for these emails, so `lib/parser.js`'s
regexes are a best-effort guess at common wording and **will miss some of
your real emails** until tuned. If a transaction doesn't show up after
syncing:

1. Find the email in Gmail.
2. Share the subject line (redact amounts/names if you want) in chat.
3. I'll add/adjust a pattern in `lib/parser.js` and add a matching test in
   `test/parser.test.js`.

The sender domains it searches (`cash.app`, `square.com`) can also be wrong
— if syncing finds 0 emails, check what domain your real Cash App receipts
come from and we'll update `DEFAULT_SENDER_DOMAINS` in `lib/gmailSync.js`.

## Testing

```bash
npm test
```

Runs `test/parser.test.js` with plain Node (no framework) — covers the
email parser and the budget-pool math in `lib/store.js`.

## Current limitations / not yet built

- No packaged `.app` / installer — runs via `npm start` for now. Can add
  `electron-builder` later if you want a double-clickable app.
- No charts/trends view yet — just the daily list and running totals.
- No manual "add transaction" entry point (e.g. for cash spending outside
  Cash App) — everything comes from email sync.
- Categories are a fixed list (Food & Drink, Groceries, Transport,
  Entertainment, Shopping, Bills & Utilities, Transfer, Other); no custom
  categories yet.

Tell me what to change and I'll iterate.
