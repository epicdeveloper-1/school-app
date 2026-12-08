import type { Resource } from "./types"

/** Ranked priority: 1 is highest. Setting a rank shifts others to keep ranks unique. */
export function applyResourcePriority(
  resources: Resource[],
  resourceId: string,
  nextPriority: number | undefined,
): Resource[] {
  const target = resources.find((r) => r.id === resourceId)
  if (!target) return resources

  const oldPriority = target.priority

  if (nextPriority == null || !Number.isFinite(nextPriority)) {
    if (oldPriority == null) return resources
    return resources.map((r) =>
      r.id === resourceId ? { ...r, priority: undefined } : r,
    )
  }

  const priority = Math.max(1, Math.round(nextPriority))
  if (oldPriority === priority) return resources

  return resources.map((r) => {
    if (r.id === resourceId) return { ...r, priority }

    const p = r.priority
    if (p == null) return r

    if (oldPriority == null) {
      // Insert into an occupied/open rank: bump everyone at or below this rank.
      if (p >= priority) return { ...r, priority: p + 1 }
      return r
    }

    if (priority < oldPriority) {
      // Moving up (e.g. 3 → 1): shift [priority, oldPriority) down.
      if (p >= priority && p < oldPriority) return { ...r, priority: p + 1 }
      return r
    }

    // Moving down (e.g. 1 → 3): shift (oldPriority, priority] up.
    if (p > oldPriority && p <= priority) return { ...r, priority: p - 1 }
    return r
  })
}

export type PrioritySnapshot = { id: string; priority: number | undefined }[]

export function snapshotPriorities(resources: Resource[]): PrioritySnapshot {
  return resources.map((r) => ({ id: r.id, priority: r.priority }))
}

export function restorePriorities(
  resources: Resource[],
  snapshot: PrioritySnapshot,
): Resource[] {
  const map = new Map(snapshot.map((s) => [s.id, s.priority]))
  return resources.map((r) => {
    if (!map.has(r.id)) return r
    const priority = map.get(r.id)
    return priority === r.priority ? r : { ...r, priority }
  })
}
