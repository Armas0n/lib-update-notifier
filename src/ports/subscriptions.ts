import type { Level, LibraryId } from "../domain/library.ts";
import type { Schedule } from "../digest/time.ts";

export interface Subscription {
  userId: number;
  library: LibraryId;
  displayName: string;
  level: Level;
  mutedUntil?: Date | null;
  /** Baseline for digest diffs; set at subscribe time, advanced by digests. */
  lastNotifiedVersion: string;
}

export interface SubscriptionStore {
  upsert(sub: Subscription): Promise<void>;
  listForUser(userId: number): Promise<readonly Subscription[]>;
  remove(userId: number, library: LibraryId): Promise<void>;
  /** All subscriptions across users. */
  listAll(): Promise<readonly Subscription[]>;

  listUserIds(): Promise<number[]>;
  getSchedule(userId: number): Promise<Schedule>;
  saveSchedule(userId: number, schedule: Schedule): Promise<void>;
  setWakeCron(userId: number, cron: string | null, armedFor: number | null): Promise<void>;
  setLevel(userId: number, library: LibraryId, level: Level): Promise<void>;
  setMute(userId: number, library: LibraryId, until: Date | null): Promise<void>;
  advanceBaseline(sub: Subscription, version: string): Promise<void>;
  saveDigestView(userId: number, libraries: LibraryId[]): Promise<string>;
  getDigestView(userId: number, id: string): Promise<LibraryId[] | null>;
}

export interface LockingStore extends SubscriptionStore {
  withUserLock<T>(userId: number, work: (store: SubscriptionStore) => Promise<T>): Promise<T>;
}
