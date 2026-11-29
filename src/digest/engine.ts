import type { PackageRegistry } from "../ports/package-registry.ts";
import { type LibraryId } from "../domain/library.ts";
import { scanReleases } from "../domain/scan.ts";
import type { Clock } from "../ports/clock.ts";
import type { GitHubApi } from "../ports/github-api.ts";
import type { NpmRegistry } from "../ports/npm-registry.ts";
import type { LockingStore, Subscription, SubscriptionStore } from "../ports/subscriptions.ts";
import type { TelegramSender } from "../ports/telegram.ts";
import { dueInstant, localTime, nextScheduledDay, pendingDay } from "./time.ts";

export interface DigestDeps {
  store: LockingStore;
  npm: NpmRegistry;
  packages: PackageRegistry;
  github: GitHubApi;
  telegram: TelegramSender;
  clock: Clock;
  timeZone: string;
}

export interface DigestReport {
  usersChecked: number;
  messagesSent: number;
  matched: number;
  problems: number;
}

interface UserScan {
  lines: string[];
  problems: string[];
  transientFailure: boolean;
  libraries: LibraryId[];
  /** Baseline advances (matched or below-threshold windows), applied only
   *  after the digest message is safely delivered (or when none is due). */
  baselineUpdates: { sub: Subscription; version: string }[];
}

function releaseNotesUrl(library: LibraryId, version: string): string {
  const tag = encodeURIComponent(version);
  switch (library.source) {
    case "npm": return `https://www.npmjs.com/package/${library.id}/v/${tag}`;
    case "github": return `https://github.com/${library.id}/releases/tag/${tag}`;
    case "pypi": return `https://pypi.org/project/${library.id}/${tag}/`;
    case "go": return `https://pkg.go.dev/${library.id}@${tag}`;
    case "cargo": return `https://crates.io/crates/${library.id}/${tag}`;
    case "maven": return `https://central.sonatype.com/artifact/${library.id.replace(":", "/")}/${tag}`;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Release strings for a subscription, or null when the library is gone. */
async function versionSources(
  library: LibraryId,
  deps: Pick<DigestDeps, "npm" | "github" | "packages">,
): Promise<readonly string[] | null> {
  if (library.source === "npm") {
    return (await deps.npm.getPackage(library.id))?.versions ?? null;
  }
  if (library.source === "github") return deps.github.listVersionSources(library.id);
  return deps.packages.listVersions(library);
}

function today(deps: DigestDeps): string {
  return localTime(deps.clock.now(), deps.timeZone).day;
}

function emptyReport(usersChecked: number): DigestReport {
  return { usersChecked, messagesSent: 0, matched: 0, problems: 0 };
}

async function scanSubscriptions(deps: DigestDeps, subs: readonly Subscription[]): Promise<UserScan> {
  const scan: UserScan = { lines: [], problems: [], baselineUpdates: [], libraries: [], transientFailure: false };

  for (const sub of subs) {
    if (sub.mutedUntil && sub.mutedUntil > deps.clock.now()) continue;
    let releases: readonly string[] | null;
    try {
      releases = await versionSources(sub.library, deps);
    } catch {
      scan.transientFailure = true;
      continue;
    }
    if (!releases) {
      scan.libraries.push(sub.library);
      scan.problems.push(`${sub.displayName} — not found`);
      continue;
    }

    const { latestInWindow, matched, crossingLevel } = scanReleases(sub.lastNotifiedVersion, releases, sub.level, sub.library.source);
    if (latestInWindow === null) continue;

    scan.baselineUpdates.push({ sub, version: latestInWindow });
    if (matched) {
      scan.libraries.push(sub.library);
      const url = releaseNotesUrl(sub.library, latestInWindow);
      const label = `${sub.displayName} ${sub.lastNotifiedVersion} → ${latestInWindow} (${crossingLevel})`;
      scan.lines.push(`⬆️ <a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`);
    }
  }

  return scan;
}

function composeMessage(deps: DigestDeps, scan: UserScan): string {
  const sections = [`📚 <b>Library digest</b> — ${today(deps)}`, "", ...scan.lines];
  if (scan.problems.length > 0) {
    sections.push("", "⚠️ <b>Problems</b>", ...scan.problems.map((p) => `• ${escapeHtml(p)}`));
  }
  return sections.join("\n");
}

async function deliver(deps: DigestDeps, store: SubscriptionStore, userId: number, report: DigestReport) {
  const scan = await scanSubscriptions(deps, await store.listForUser(userId));
  report.matched += scan.lines.length;
  report.problems += scan.problems.length;
  if (scan.libraries.length) {
    const id = await store.saveDigestView(userId, scan.libraries);
    try {
      await deps.telegram.sendMessage(userId, composeMessage(deps, scan), [
        [{ text: "Manage subscriptions", callback_data: `digest|${id}` }],
      ]);
      report.messagesSent++;
    } catch {
      console.error("Telegram digest delivery failed");
      return false;
    }
  }
  for (const { sub, version } of scan.baselineUpdates) await store.advanceBaseline(sub, version);
  // If registries were unreachable and nothing was sent, keep this slot open for a retry.
  return scan.libraries.length > 0 || !scan.transientFailure;
}

async function checkDigests(deps: DigestDeps, forced: boolean, onlyUsers?: readonly number[]) {
  const users = onlyUsers ?? await deps.store.listUserIds();
  const report = emptyReport(users.length);
  for (const userId of users) {
    await deps.store.withUserLock(userId, async store => {
      if (forced) {
        await deliver(deps, store, userId, report);
        return;
      }
      const schedule = await store.getSchedule(userId);
      const now = deps.clock.now();
      const local = localTime(now, deps.timeZone);
      const day = pendingDay(schedule, local.day);
      // Persist the first pending date even before it is due, so downtime cannot erase it.
      if (!schedule.nextDay) {
        schedule.nextDay = day;
        await store.saveSchedule(userId, schedule);
      }
      if (dueInstant(schedule, now, deps.timeZone) > now.getTime()) return;
      if (!await deliver(deps, store, userId, report)) {
        const attempt = (schedule.retry?.attempt ?? 0) + 1;
        const minutes = [15, 60][attempt - 1];
        if (minutes) {
          schedule.retry = { attempt, at: new Date(deps.clock.now().getTime() + minutes * 60_000).toISOString() };
          await store.saveSchedule(userId, schedule);
          return;
        }
        console.error("Digest retries exhausted; keeping baselines for the next scheduled delivery");
      }
      schedule.retry = null;
      // Late delivery across midnight can still leave another slot ahead this evening.
      schedule.lastDay = day < local.day && local.time < schedule.time ? day : local.day;
      schedule.nextDay = nextScheduledDay(schedule, local);
      await store.saveSchedule(userId, schedule);
    });
  }
  return report;
}

export function runDigest(deps: DigestDeps, onlyUsers?: readonly number[]) {
  return checkDigests(deps, true, onlyUsers);
}

export function runScheduledDigests(deps: DigestDeps, onlyUsers?: readonly number[]) {
  return checkDigests(deps, false, onlyUsers);
}
