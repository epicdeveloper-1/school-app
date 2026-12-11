import { getAppProfile, type AppProfile } from "./app-profile";

/** How substantial a synced JSON blob looks (higher = more real user data). */
export function blobRichness(value: string): number {
  if (!value) return 0;
  try {
    const data = JSON.parse(value) as unknown;
    return richnessOf(data) + Math.min(value.length, 4000) / 200;
  } catch {
    return Math.min(value.length, 4000) / 50;
  }
}

function richnessOf(data: unknown): number {
  if (data == null) return 0;
  if (Array.isArray(data)) {
    let score = data.length * 80;
    for (const item of data) {
      if (item && typeof item === "object") {
        const row = item as Record<string, unknown>;
        if (Array.isArray(row.tags) && row.tags.length > 0) score += row.tags.length * 20;
        if (typeof row.text === "string" && row.text.trim()) score += 15;
        if (typeof row.title === "string" && row.title.trim()) score += 15;
      }
    }
    return score;
  }
  if (typeof data !== "object") return 5;

  const obj = data as Record<string, unknown>;
  let score = 0;
  for (const value of Object.values(obj)) {
    if (Array.isArray(value)) score += richnessOf(value);
    else if (value && typeof value === "object") {
      score += Object.keys(value as object).length * 8;
      score += richnessOf(value) * 0.25;
    } else if (typeof value === "string" && value.trim()) score += 4;
    else if (typeof value === "number" || typeof value === "boolean") score += 1;
  }
  return score;
}

/**
 * Local JSON that records intentional removals (routine tombstones, skip
 * overrides, calendar occurrence excludes). These must not be treated as an
 * empty shell — otherwise cloud restores the deleted items.
 */
function localHasIntentionalPrune(local: string): boolean {
  try {
    const data = JSON.parse(local) as Record<string, unknown>;
    if (!data || typeof data !== "object" || Array.isArray(data)) return false;
    if (Array.isArray(data.deletedIds) && data.deletedIds.length > 0) {
      return true;
    }
    const overrideBags = [data.overrides, data.occurrenceOverrides];
    for (const bag of overrideBags) {
      if (!bag || typeof bag !== "object" || Array.isArray(bag)) continue;
      for (const value of Object.values(bag as Record<string, unknown>)) {
        if (
          value &&
          typeof value === "object" &&
          (value as { skip?: unknown }).skip === true
        ) {
          return true;
        }
      }
    }
  } catch {
    /* ignore */
  }
  return false;
}

/**
 * True when local looks like an empty/seed shell next to real cloud data.
 * Used so a blank browser tab cannot LWW-clobber a personal desktop backup.
 */
export function localIsTooSparseForCloud(
  local: string | null | undefined,
  cloud: string | null | undefined,
): boolean {
  if (cloud == null || cloud === "") return false;
  if (local == null || local === "") return true;
  if (localHasIntentionalPrune(local)) return false;
  const cloudScore = blobRichness(cloud);
  if (cloudScore < 40) return false;
  const localScore = blobRichness(local);
  return localScore < cloudScore * 0.5;
}

/**
 * @deprecated Sparse-local checks replaced the hard blank/personal write block
 * so real mobile edits can sync. Kept for any residual callers.
 */
export function blankMayOverwriteProfile(
  _existingProfile: AppProfile | null | undefined,
): boolean {
  return true;
}
