import { sameLibrary, type Level, type LibraryId } from "../domain/library.ts";
import type { Subscription, SubscriptionStore, LockingStore } from "../ports/subscriptions.ts";

import { defaultSchedule, type Schedule } from "../digest/time.ts";

/** In-memory SubscriptionStore — used by tests and as a reference impl. */
export class MemorySubscriptionStore implements LockingStore {
  private subs: Subscription[] = [];
  private schedules = new Map<number, Schedule>();
  private views = new Map<string, { userId: number; libraries: LibraryId[] }>();
  private locks = new Map<number, Promise<void>>();

  async withUserLock<T>(userId: number, work: (store: SubscriptionStore) => Promise<T>): Promise<T> {
    const previous = this.locks.get(userId);
    let release!: () => void;
    const current = new Promise<void>(resolve => { release = resolve; });
    this.locks.set(userId, current);
    await previous;
    try { return await work(this); }
    finally {
      release();
      if (this.locks.get(userId) === current) this.locks.delete(userId);
    }
  }

  async upsert(sub: Subscription): Promise<void> {
    const existing = this.subs.find(
      (s) => s.userId === sub.userId && sameLibrary(s.library, sub.library),
    );
    if (existing) Object.assign(existing, sub);
    else this.subs.push({ ...sub });
  }

  async listForUser(userId: number): Promise<readonly Subscription[]> {
    return this.subs.filter((s) => s.userId === userId).map((s) => ({ ...s }));
  }

  async remove(userId: number, library: LibraryId): Promise<void> {
    this.subs = this.subs.filter(
      (s) => !(s.userId === userId && sameLibrary(s.library, library)),
    );
  }

  async listAll(): Promise<readonly Subscription[]> {
    return this.subs.map((s) => ({ ...s }));
  }

  async listUserIds() { return [...new Set(this.subs.map(sub => sub.userId))]; }
  async getSchedule(userId: number) { return { ...(this.schedules.get(userId) ?? defaultSchedule) }; }
  async saveSchedule(userId: number, schedule: Schedule) { this.schedules.set(userId, { ...schedule }); }

  async setWakeCron(userId: number, cron: string | null, armedFor: number | null) {
    await this.saveSchedule(userId, { ...await this.getSchedule(userId), wakeCron: cron, armedFor });
  }

  private find(userId: number, library: LibraryId) {
    return this.subs.find(sub => sub.userId === userId && sameLibrary(sub.library, library));
  }
  async setLevel(userId: number, library: LibraryId, level: Level) {
    const sub = this.find(userId, library);
    if (sub) sub.level = level;
  }
  async setMute(userId: number, library: LibraryId, until: Date | null) {
    const sub = this.find(userId, library);
    if (sub) sub.mutedUntil = until;
  }
  async advanceBaseline(sub: Subscription, version: string) {
    const current = this.find(sub.userId, sub.library);
    if (current?.lastNotifiedVersion === sub.lastNotifiedVersion) current.lastNotifiedVersion = version;
  }
  async saveDigestView(userId: number, libraries: LibraryId[]) {
    const id = crypto.randomUUID();
    this.views.set(id, { userId, libraries });
    return id;
  }
  async getDigestView(userId: number, id: string) {
    const view = this.views.get(id);
    return view?.userId === userId ? view.libraries : null;
  }
}
