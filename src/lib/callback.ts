import { createHash } from "node:crypto";

import { isLevel, isPackageSource, type Level, type LibraryId, type Source } from "../domain/library.ts";
import type { SubscriptionStore } from "../ports/subscriptions.ts";
import { githubInput, npmInput, packageInput } from "./normalize.ts";

const SOURCE_CODES: Record<Source, string> = {
  npm: "n", github: "g", pypi: "pypi", go: "go", cargo: "cargo", maven: "maven",
};

type ActionCode = "sub" | "lvl" | "del" | "lib";

export const BACK_CALLBACK = "back";

// One member per action so TS narrowing eliminates each branch cleanly.
type ParsedAction =
  | { action: "back" }
  | { action: "del"; library: LibraryId }
  | { action: "lib"; library: LibraryId }
  | { action: "sub"; library: LibraryId; level: Level }
  | { action: "lvl"; library: LibraryId; level: Level };

export function encodeAction(action: ActionCode, library: LibraryId, level?: Level): string {
  // Preserve callbacks on existing npm and GitHub messages.
  const source = SOURCE_CODES[library.source];
  const suffix = level ? `|${level}` : "";
  const data = `${action}|${source}|${library.id}${suffix}`;
  if (Buffer.byteLength(data) <= 64) return data;
  return `${action}|${source}|${shortId(library.id)}${suffix}`;
}

function shortId(id: string): string {
  return "~" + createHash("sha256").update(id).digest("base64url").slice(0, 24);
}

export async function decodeAction(
  data: string, message: string, store: SubscriptionStore, userId: number,
): Promise<ParsedAction | null> {
  if (data === BACK_CALLBACK) return { action: "back" };
  const parts = data.split("|");
  const [action, sourceCode, ref, level] = parts;
  let source = sourceCode;
  if (sourceCode === "n") source = "npm";
  if (sourceCode === "g") source = "github";
  if (!ref || !source || (source !== "npm" && source !== "github" && !isPackageSource(source))) return null;
  let id = ref;
  if (ref.startsWith("~")) {
    // A new subscription lives only in its picker. Management buttons refer to saved subscriptions.
    if (action === "sub") {
      const title = message.split("\n", 1)[0];
      if (!title?.startsWith("📦 ")) return null;
      id = title.slice("📦 ".length);
      if (isPackageSource(source)) {
        if (!id.startsWith(source + ":")) return null;
        id = id.slice(source.length + 1);
      }
    } else {
      const subs = await store.listForUser(userId);
      const sub = subs.find((s) => s.library.source === source && shortId(s.library.id) === ref);
      if (!sub) return null;
      id = sub.library.id;
    }
    if (shortId(id) !== ref) return null;
  }
  let library: LibraryId | null;
  if (source === "npm") library = npmInput(id);
  else if (source === "github") library = githubInput(id);
  else library = packageInput(source, id);
  if (!library) return null;
  if ((action === "del" || action === "lib") && parts.length === 3) return { action, library };
  if ((action === "sub" || action === "lvl") && parts.length === 4 && level && isLevel(level)) {
    return { action, library, level };
  }
  return null;
}
