import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { fileURLToPath } from "node:url";

import { isPackageSource, isLevel, type LibraryId } from "../domain/library.ts";
import type { LockingStore, Subscription, SubscriptionStore } from "../ports/subscriptions.ts";

import { defaultSchedule, isFrequency, isTime } from "../digest/time.ts";

interface Row {
  muted_until: Date | null;
  user_id: string | number;
  source: string;
  lib_id: string;
  display_name: string;
  level: string;
  last_notified_version: string;
}

function toLibrary(source: string, id: string): LibraryId {
  if (source === "npm" || source === "github" || isPackageSource(source)) return { source, id };
  throw new Error("Unknown subscription source");
}

function toSubscription(row: Row): Subscription {
  if (!isLevel(row.level)) throw new Error(`Corrupt subscription level in DB: ${row.level}`);
  return {
    userId: Number(row.user_id),
    library: toLibrary(row.source, row.lib_id),
    displayName: row.display_name,
    level: row.level,
    mutedUntil: row.muted_until,
    lastNotifiedVersion: row.last_notified_version,
  };
}

export function verifiedUrl(connectionString: string): string {
  if (!URL.canParse(connectionString)) throw new Error("Invalid DATABASE_URL");
  const url = new URL(connectionString);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("Invalid DATABASE_URL");
  // pg gives URL options precedence over Pool.ssl. Enforce certificate and host verification there.
  url.searchParams.set("sslmode", "verify-full");
  const rootCert = process.env.DATABASE_SSLROOTCERT;
  if (rootCert && !url.searchParams.has("sslrootcert")) url.searchParams.set("sslrootcert", rootCert);
  return url.toString();
}

export function createPostgresStore(connectionString: string): LockingStore & {
  close(): Promise<void>;
  migrate(): Promise<void>;
} {
  const pool = new pg.Pool({
    connectionString: verifiedUrl(connectionString),
    max: 5,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 30000,
  });

  const store = subscriptionQueries(pool);
  return {
    ...store,
    async migrate() {
      const schemaPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "db", "schema.sql");
      const schema = fs.readFileSync(schemaPath, "utf8");
      await pool.query(schema);
    },

    async withUserLock(userId, work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [userId]);
        const result = await work(subscriptionQueries(client));
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },
    async close() { await pool.end(); },
  };
}

function subscriptionQueries(db: Pick<pg.PoolClient, "query">): SubscriptionStore {
  return {
    async upsert(sub) {
      await db.query(
        `INSERT INTO subscriptions (user_id, source, lib_id, display_name, level, last_notified_version)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, source, lib_id) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           level = EXCLUDED.level,
           last_notified_version = EXCLUDED.last_notified_version`,
        [sub.userId, sub.library.source, sub.library.id, sub.displayName, sub.level, sub.lastNotifiedVersion],
      );
    },

    async listForUser(userId) {
      const { rows } = await db.query(
        "SELECT * FROM subscriptions WHERE user_id = $1 ORDER BY created_at",
        [userId],
      );
      return (rows as unknown as Row[]).map(toSubscription);
    },

    async remove(userId, library) {
      await db.query(
        "DELETE FROM subscriptions WHERE user_id = $1 AND source = $2 AND lib_id = $3",
        [userId, library.source, library.id],
      );
    },

    async listAll() {
      const { rows } = await db.query("SELECT * FROM subscriptions ORDER BY user_id, created_at");
      return (rows as unknown as Row[]).map(toSubscription);
    },

    async listUserIds() {
      const { rows } = await db.query("SELECT DISTINCT user_id FROM subscriptions");
      return rows.map(row => Number(row.user_id));
    },
    async getSchedule(userId) {
      const { rows } = await db.query("SELECT * FROM digest_state WHERE user_id = $1", [userId]);
      const row = rows[0];
      if (!row) return { ...defaultSchedule };
      if (!isFrequency(row.frequency) || !isTime(row.local_time)) throw new Error("Invalid digest schedule");
      return { frequency: row.frequency, time: row.local_time, lastDay: row.last_digest_day, nextDay: row.next_day,
        retry: row.retry_at ? { at: row.retry_at.toISOString(), attempt: row.retry_attempt } : null, wakeCron: row.wake_cron,
        armedFor: row.armed_for?.getTime() ?? null };
    },
    async saveSchedule(userId, s) {
      await db.query(
        `INSERT INTO digest_state (user_id, frequency, local_time, last_digest_day, next_day, retry_at, retry_attempt)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (user_id) DO UPDATE SET
         frequency = EXCLUDED.frequency, local_time = EXCLUDED.local_time,
         last_digest_day = EXCLUDED.last_digest_day, next_day = EXCLUDED.next_day,
         retry_at = EXCLUDED.retry_at, retry_attempt = EXCLUDED.retry_attempt`,
        [userId, s.frequency, s.time, s.lastDay, s.nextDay, s.retry?.at ?? null, s.retry?.attempt ?? 0]);
    },
    async setWakeCron(userId, cron, armedFor) {
      await db.query(`INSERT INTO digest_state (user_id, wake_cron, armed_for) VALUES ($1,$2,$3)
        ON CONFLICT (user_id) DO UPDATE SET wake_cron = EXCLUDED.wake_cron, armed_for = EXCLUDED.armed_for`,
        [userId, cron, armedFor === null ? null : new Date(armedFor)]);
    },
    async setLevel(userId, library, level) {
      await db.query("UPDATE subscriptions SET level=$4 WHERE user_id=$1 AND source=$2 AND lib_id=$3",
        [userId, library.source, library.id, level]);
    },
    async setMute(userId, library, until) {
      await db.query("UPDATE subscriptions SET muted_until=$4 WHERE user_id=$1 AND source=$2 AND lib_id=$3",
        [userId, library.source, library.id, until]);
    },
    async advanceBaseline(sub, version) {
      await db.query(`UPDATE subscriptions SET last_notified_version=$5 WHERE user_id=$1 AND source=$2
        AND lib_id=$3 AND last_notified_version=$4`,
        [sub.userId, sub.library.source, sub.library.id, sub.lastNotifiedVersion, version]);
    },
    async saveDigestView(userId, libraries) {
      const id = crypto.randomUUID();
      await db.query("DELETE FROM digest_views WHERE user_id=$1 AND created_at < now() - interval '90 days'", [userId]);
      await db.query("INSERT INTO digest_views (user_id, id, libraries) VALUES ($1,$2,$3)",
        [userId, id, JSON.stringify(libraries)]);
      return id;
    },
    async getDigestView(userId, id) {
      const { rows } = await db.query("SELECT libraries FROM digest_views WHERE user_id=$1 AND id=$2", [userId, id]);
      return rows[0]?.libraries ?? null;
    },
  };
}
