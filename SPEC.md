# lib-update-notifier — Spec

## Problem Statement

I keep missing releases of libraries and frameworks I care about. Checking npm and GitHub manually for every library is tedious, and following release channels directly is too noisy — I don't want every patch ping from a library where I only care about major versions. I want one scheduled summary, filtered to the release levels I actually chose per library.

## Solution

A private Telegram bot, built on grammY, that tracks library subscriptions with a per-library semver threshold (major / minor / patch; choosing patch means all releases).

The whole experience is a Telegram conversation: I text the bot a GitHub, npm, PyPI, pkg.go.dev, crates.io or Maven Central link (bare package names and messy URLs are accepted), it replies with inline buttons to pick the threshold, and the subscription is live. `/list` shows my subscriptions with buttons to change a level or remove a library.

At the time and frequency selected in Telegram, the bot checks every subscription and sends a single digest message listing the libraries with matching releases — with the version jump, the crossing level, and a link to release notes. Days with nothing to report are silent. Problems (deleted repos, unpublished packages) surface in a "⚠️ problems" section until fixed.

## User Stories

1. As the owner, I want to send a GitHub repo link to the bot, so that I can start tracking its releases without leaving Telegram.
2. As the owner, I want to send an npm package link to the bot, so that npm-published libraries are tracked from their registry.
3. As the owner, I want to send a bare package name (e.g. `react`), so that I can subscribe without pasting a full URL.
4. As the owner, I want messy URLs accepted (trailing paths like `/releases`, query strings, `npm:` shorthand), so that I never have to clean up a link before sending it.
5. As the owner, I want the bot to reply with inline Major / Minor / Patch buttons when I send a link, so that picking my threshold is one tap.
6. As the owner, I want choosing patch to mean all releases, so that one option covers the "everything" case.
7. As the owner, I want the bot to tell me the current version when I subscribe, so that I get immediate confirmation tracking works.
8. As the owner, I want the first notification to be about the next release after subscribing, so that subscribing doesn't spam me about already-shipped versions.
9. As the owner, I want to be notified only when a release crosses my chosen threshold, so that a react minor doesn't ping me when I track major only.
10. As the owner, I want re-sending an already-tracked link to reopen the level picker, so that changing a threshold is the same gesture as subscribing.
11. As the owner, I want `/list` to show each subscription with its name and level, so that I can see what I'm tracking at a glance.
12. As the owner, I want inline buttons on `/list` rows to change a subscription's level, so that adjusting thresholds needs no typed commands.
13. As the owner, I want a remove button on each `/list` row, so that unsubscribing is one tap.
14. As the owner, I want `/start` to onboard me (send a link, see `/help`), so that a fresh install is usable without reading docs.
15. As the owner, I want one digest at my chosen local time, daily, on weekdays, or weekly, so that I get a single predictable summary instead of interruptions.
16. As the owner, I want no message on days without matching releases, so that silence reliably means "nothing happened".
17. As the owner, I want each digest line to show the version jump and crossing level (e.g. `react 19.1.0 → 19.2.0 (minor)`), so that I can gauge importance at a glance.
18. As the owner, I want each digest line to link to the release notes, so that I can read the changelog in one tap.
19. As the owner, I want pre-release versions (alpha/beta/RC/`-` suffixes) ignored, so that I'm never spammed by release candidates.
20. As the owner, I want the digest to catch a threshold-crossing release even if later releases bury it (17.2.0 → 18.0.0 → 18.1.0 reports a major), so that majors are never silently swallowed.
21. As the owner, I want the digest line to report the highest crossing level in the window, so that a buried major isn't downgraded to a patch.
22. As the owner, I want GitHub repos that publish to npm (e.g. facebook/react) resolved to the npm registry as their version source, so that version data comes from the most reliable place.
23. As the owner, I want GitHub-only libraries (e.g. Bun) tracked via semver-looking git tags, so that non-npm projects work too.
24. As the owner, I want a deleted/unpublished subscription surfaced in a digest "⚠️ problems" section, so that broken tracking doesn't fail silently.
25. As the owner, I want problems to persist in the digest until I fix or remove the subscription, so that a 404 doesn't get lost after one mention.
26. As the owner, I want transient failures (rate limits, network errors) retried silently at the next scheduled check, so that I'm not nagged about hiccups.
27. As the owner, I want strangers who message the bot to get one static refusal, so that my bot and my data stay mine.
28. As the owner, I want the scheduled time to respect DST in my configured timezone, so that the digest doesn't drift by an hour twice a year.
29. As the owner, I want to change the digest timezone via configuration, so that moving or traveling doesn't require code changes.
30. As the owner, I can track a PyPI project, Go module, Rust crate or Maven Central artifact using its registry URL or qualified name, with the same thresholds as my npm subscriptions.

## Implementation Decisions

- **Stack**: TypeScript, grammY (webhook mode), `pg` driver. Portable code: Bun for local dev/scripts, Node runtime on Vercel in production. Switching to the Vercel community Bun runtime later is a config-only change.
- **Hosting**: A long-polling bot and scheduler can run on any persistent host. Serverless deployments can use the Telegram webhook and authenticated HTTP digest endpoint.
- **Storage**: Supabase Postgres (free tier, pooler connection string). Connection string in a `DATABASE_URL` env var. Table of subscriptions: telegram chat/user id, canonical library identity (source + id), display name, threshold level, last-notified version, optional problem state. Unique constraint on (user, library) — one subscription per library per user. (Originally specced as Neon; switched to Supabase when Neon proved unreachable from the user's region.)
- **Link normalization**: all accepted inputs (GitHub URLs with trailing paths, npm URLs, bare names, `npm:` shorthand) normalize to a canonical (source, id) pair. If a GitHub repo's `package.json` declares an npm name, the subscription's version source resolves to the npm registry; otherwise GitHub tags (falling back to Releases if no semver-looking tags).
- **Version semantics**: prereleases are ignored according to the source. Registry-specific stable formats and supported inputs are listed in README.md. The diff scan covers all stable releases published after the last-notified version (or the version at subscribe time for the first window). A subscription matches if any release in the window crosses its threshold; the reported level is the highest crossing level; the reported jump is last-notified → latest stable.
- **Digest scheduling**: PostgreSQL persists the chosen calendar cadence, wall time in `DIGEST_TZ`, and next pending date. The standalone worker sleeps until the deadline and wakes on PostgreSQL notifications. On Vercel one dynamic schedule targets a queue, reuses its name on edits and disables itself for an empty subscription list. The worker, queue, CLI and authenticated HTTP endpoint share the due check and two delayed retries. A transaction lock serializes checks per user. Overdue slots coalesce into one catch-up.
- **Auth**: an `ALLOWED_TELEGRAM_ID` env var, checked in grammY middleware. Non-matching users get one static refusal message and no further processing.
- **GitHub API**: unauthenticated calls work for a personal-scale daily check; an optional `GITHUB_TOKEN` env var raises rate limits and should be set in practice.
- **Bot UX**: `/schedule` shows the next delivery, time format and frequency buttons. Each digest has a scoped subscription menu with level changes, a seven-day mute and early resume.
- **Confirmations**: Show the current stable version, examples for the selected threshold, next digest and Telegram destination.

## Testing Decisions

- **What makes a good test**: only external behavior — what the digest engine emits (messages, subscription state changes) given fixture version data and time, and how bot handlers respond to messages/callback-query taps. No tests assert internal call graphs, SQL shape, or private helpers.
- **One seam**: the registry clients, GitHub API client, subscription store, Telegram transport and clock are injectable. Tests drive the digest engine and the bot handlers through fake implementations of these ports. This is the highest seam short of live Telegram.
- **Modules under test**: link normalization (input → canonical identity, including npm-resolution of GitHub repos), the threshold/scan semantics (buried majors, patch-includes-all, prerelease skipping, first-window baseline), digest composition (grouping, problem section, silence on empty days, DST/timezone gating), and the bot conversation flows (subscribe, re-subscribe level change, `/list` edit/remove, stranger refusal).
- **Prior art**: none — greenfield. These tests set the pattern for the repo.

## Out of Scope

- Multiple users / public onboarding (the data model permits it; no UX or auth flows for it).
- Prerelease channel tracking (`next`, `beta` dist-tags).
- Arbitrary nonnumeric release tags and custom Maven version qualifiers.
- Editing anything outside Telegram (no web UI, no CLI client).
- Per-release notification mode (single-message-per-release instead of digest).

## Further Notes

- Publishing this spec to a project issue tracker (with the `ready-for-agent` label) requires running `/setup-matt-pocock-skills` first; no tracker is configured yet. Until then this file is the source of truth.
- Env vars to provision before first run: `BOT_TOKEN` (from BotFather), `ALLOWED_TELEGRAM_ID`, `DATABASE_URL` (Supabase), `DIGEST_TZ`, optional `GITHUB_TOKEN`; for deployment also `WEBHOOK_SECRET` and `CRON_SECRET`.
- The `.env` file should be created locally now; the Supabase key can be dropped in when the account exists.
