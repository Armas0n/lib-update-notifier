# lib-update-notifier

Get one private Telegram digest for the libraries you follow. Track every patch of a Python package, only major releases of a JavaScript framework, or both in the same chat. The bot stays quiet when there’s nothing to report.

[Host your own bot](#host-your-own-bot) · [Supported sources](#supported-sources) · [Change your schedule](#change-your-schedule)

![Telegram walkthrough showing a pypi:boto3 subscription, the Patch choice, confirmation at version 1.44.13, and an example digest with linked version changes.](assets/readme/walkthrough.gif)

Send `pypi:boto3` and tap **Patch (all)**. The bot remembers the current version. When a new stable release matches, your digest shows the version jump and links to the release. The last frame shows an earlier digest for two other subscriptions. [Static preview](assets/readme/walkthrough.svg)

## Supported sources

| Source | Send this to the bot |
| --- | --- |
| npm | `react` or `npm:react` |
| GitHub | `https://github.com/oven-sh/bun` |
| Python · PyPI | `pypi:boto3` |
| Go Modules | `go:golang.org/x/text` |
| Rust · crates.io | `cargo:serde` |
| Java · Maven Central | `maven:org.junit.jupiter:junit-jupiter` |

Package-page URLs work too. **Major** watches major releases, **Minor** watches minor and major releases, and **Patch (all)** watches all stable release levels. Subscriptions start at the version available when you confirm.

<details>
<summary>Registry-specific version rules</summary>

Bare names resolve to npm. Go package links resolve to their containing module. A new major module path such as `/v2` needs a separate subscription. Maven also accepts bare `groupId:artifactId` coordinates.

PyPI supports numeric releases, epochs and post releases. Maven recognizes numeric releases and common Final, RELEASE, GA, jre and android suffixes. Equivalent suffixes share one notification. Extra numeric components and Python post releases count as patches. The bot skips prereleases, Go pseudo-versions, Maven snapshots and yanked crate versions.

</details>

## Host your own bot

This setup uses a personal Telegram bot, **Supabase Free** for PostgreSQL, and **Vercel Hobby** for the webhook and scheduled deliveries. Each deployment serves one Telegram account. You’ll need a GitHub account and a terminal with `curl` and `openssl`.

### 1. Create your Telegram bot

Open **@BotFather** in Telegram, send `/newbot`, and follow the prompts. Save the bot token. You’ll also need the **numeric ID of your personal Telegram account** for the allowlist. You can get it by messaging @userinfobot. [BotFather](https://t.me/BotFather) · [User ID lookup](https://t.me/userinfobot)

### 2. Create the Supabase database

1. Create a Free project in Supabase, set a database password, and wait for the database to become ready.
2. Open **SQL Editor → New query**, paste the entire [schema.sql](src/db/schema.sql), and click **Run** as the default database owner. In **Table Editor** you should see `subscriptions`, `digest_state` and `digest_views`. The schema enables row-level security on all three.
3. Click **Connect → Transaction pooler** and copy the PostgreSQL URI (port **6543**). Replace the password placeholder with the URL-encoded database password. Save the result as `DATABASE_URL`. The bot connects as the table owner.
4. Open **Database → Settings → SSL Configuration** and download the root certificate. Compare its SHA-256 fingerprint with the bundled [Supabase Root 2021 certificate](certs/supabase-root-2021.crt). Run the following command on each file. If they match, use the bundled path in step 3. If they differ, put your provider’s public CA certificate at the bundled path in your fork before deploying.

```sh
openssl x509 -in path/to/certificate.crt -noout -fingerprint -sha256
```

[Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres) · [Supabase SSL settings](https://supabase.com/docs/guides/platform/ssl-enforcement)

### 3. Deploy your fork to Vercel

Fork this repository on GitHub. From a Vercel Hobby account, choose **Add New → Project** and import your fork. Use the repository root and the **Other** framework preset. The repository supplies the function configuration and queue trigger in [vercel.json](vercel.json).

Before deploying, set these **Production** environment variables. Keep production credentials scoped to Production. For `WEBHOOK_SECRET` and `CRON_SECRET`, run `openssl rand -hex 32` twice and use a different output for each.

| Variable | Value |
| --- | --- |
| `BOT_TOKEN` | Token from BotFather |
| `ALLOWED_TELEGRAM_ID` | Your numeric Telegram user ID |
| `DATABASE_URL` | Supabase transaction pooler URI from step 2 |
| `DATABASE_SSLROOTCERT` | `certs/supabase-root-2021.crt` |
| `WEBHOOK_SECRET` | First generated secret, used to verify Telegram updates |
| `CRON_SECRET` | Second generated secret, used to authorize setup and HTTP digest requests |
| `DIGEST_SCHEDULER` | `vercel` |
| `DIGEST_TZ` | Your IANA time zone, e.g. `Europe/London`. Defaults to `UTC`. |

Optionally add `GITHUB_TOKEN` for higher GitHub API limits. Keep **Automatically expose System Environment Variables** enabled so setup can find the stable production domain. Click **Deploy**, wait for **Ready**, and copy the production domain. If you changed variables after deploying, redeploy before continuing.

### 4. Connect Telegram to production

Run this once in Bash or Zsh. Replace the example domain with your production domain. When the terminal waits, paste the **same** `CRON_SECRET` you saved in Vercel and press Enter. Input is hidden.

```sh
BOT_ORIGIN='https://your-project.vercel.app'
read -rs CRON_SECRET
curl --fail-with-body -X POST \
  -H "Authorization: Bearer ${CRON_SECRET}" \
  "${BOT_ORIGIN}/api/setup"
unset CRON_SECRET
```

The JSON response should contain `registered` pointing to your production domain’s `/api/webhook`. Setup replaces the Telegram webhook and discards pending updates, so use it when connecting the bot or moving it to a new domain.

### 5. Verify your first subscription

Open your bot from the allowed Telegram account. Send `/start`, then `pypi:boto3`, and tap **Patch (all)**. The confirmation should show the starting version, next digest time and time zone. Send `/list` to see the saved subscription.

Open **Vercel project → Schedules** after subscribing. You should see an active `library-digest-…` schedule with its next run. It sends work to the `library-digest` queue. On Hobby, delivery can start up to 15 minutes after your chosen time. The subscription confirmation appears immediately. The first release notification needs a matching update.

**Free-tier usage.** One daily subscription list uses one timer and normally schedules 28–31 runs per month. Removing the last subscription disables it. Hobby includes 5,000 scheduled runs per team per billing period. Retries, queue operations, function usage and other projects also count against the applicable quotas. [Vercel Schedules limits](https://vercel.com/docs/schedules/limits) · [Queues pricing](https://vercel.com/docs/queues/pricing)

Supabase can pause a Free database after a week of low activity. If that happens, restore the project in the Supabase dashboard and check your next delivery with `/schedule`. [Supabase Free project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)

## Change your schedule

Send **`/schedule`** to choose **Daily**, **Weekdays** or a specific weekday for **Weekly** delivery. Send **`/schedule 18:30`** to set the local delivery time for all subscriptions. The default is daily at noon in `DIGEST_TZ`.

<details>
<summary>See the schedule picker in Telegram</summary>

![Telegram schedule settings showing Daily, Weekdays and Weekly buttons and the next digest time.](assets/readme/schedule.png)

</details>

Tap **Manage subscriptions** under a digest to change a release level or mute a library for seven days. You can resume it early from the same menu. Use **`/list`** to manage the full list.

## Run locally or on another host

Use Bun (the version is pinned in [package.json](package.json)) and PostgreSQL 14 or newer. For local development, use a separate bot token and database. Telegram long polling requires a bot with no active webhook.

```sh
bun install --frozen-lockfile --ignore-scripts
cp .env.example .env
# Fill in BOT_TOKEN, ALLOWED_TELEGRAM_ID and DATABASE_URL.
# Set DATABASE_SSLROOTCERT if your database uses a private CA.
bun run db:migrate
bun dev
```

Run `bun run scheduler` in a second terminal or supervised process. It sleeps until the next delivery and wakes when a subscription or schedule changes. Leave `DIGEST_SCHEDULER` unset for this mode. If `DATABASE_URL` uses a transaction pooler, set `DIGEST_LISTEN_URL` to a direct or session-mode connection to the same database (Supabase session pooler port **5432**).

<details>
<summary>Development and operations commands</summary>

| Command | Use |
| --- | --- |
| `bun test` · `bun run typecheck` | Run the offline tests and TypeScript check |
| `bun run subscribe pypi:boto3 patch` | Add a subscription from the CLI |
| `bun run digest:tick` | Check for due deliveries once, e.g. from a host scheduler |
| `bun run digest` | Force a digest check immediately |
| `bun run webhook:info` | Inspect the registered Telegram webhook |

After changing the deployment time zone, manually editing the hosted timer, or adding subscriptions to the hosted database via CLI, synchronize the timer by sending a `POST` to `/api/digest?sync=1` with the same Bearer authorization as setup. Digest delivery failures can trigger two retries, after 15 minutes and then one hour. A crash between Telegram accepting a message and PostgreSQL committing the result can produce a duplicate.

</details>

## License

[MIT](LICENSE) © 2026 Armas0n.
