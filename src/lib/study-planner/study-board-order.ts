import type { ScheduleSession } from "./types";
import type { StudyBoardBox } from "./board-overlay";

/**
 * Reorder `orderedSubset` into the slots those ids already occupy in
 * `currentOrder`. Non-subset ids keep their positions. Subset ids missing
 * from `currentOrder` are appended in order.
 */
export function mergeOrderedIdsIntoSlots(
  currentOrder: readonly string[],
  orderedSubset: readonly string[],
): string[] {
  if (orderedSubset.length === 0) return [...currentOrder];
  const subsetSet = new Set(orderedSubset);
  const present = orderedSubset.filter((id) => currentOrder.includes(id));
  let i = 0;
  const next = currentOrder.map((id) =>
    subsetSet.has(id) ? present[i++]! : id,
  );
  if (i < present.length) {
    // Shouldn't happen (present ⊆ currentOrder), but keep leftovers.
    next.push(...present.slice(i));
  }
  for (const id of orderedSubset) {
    if (!currentOrder.includes(id)) next.push(id);
  }
  return next;
}

/** Expand board study boxes (incl. nested groups) to session ids in box order. */
export function sessionIdsFromStudyBoxes(
  boxes: readonly StudyBoardBox[],
): string[] {
  const ids: string[] = [];
  for (const box of boxes) {
    if (box.sessionChildren?.length) {
      for (const child of box.sessionChildren) {
        if (child.sessionId) ids.push(child.sessionId);
      }
    } else if (box.sessionId) {
      ids.push(box.sessionId);
    }
  }
  return ids;
}

/** Stable reorder of a day's sessions to match `orderedIds` (leftovers keep relative order at end). */
export function reorderSessionsByIds(
  sessions: readonly ScheduleSession[],
  orderedIds: readonly string[],
): ScheduleSession[] {
  if (sessions.length <= 1 || orderedIds.length === 0) return [...sessions];
  const byId = new Map(
    sessions.filter((s) => s.id).map((s) => [s.id, s] as const),
  );
  const used = new Set<string>();
  const next: ScheduleSession[] = [];
  for (const id of orderedIds) {
    const session = byId.get(id);
    if (!session || used.has(id)) continue;
    next.push(session);
    used.add(id);
  }
  for (const session of sessions) {
    if (!session.id || used.has(session.id)) continue;
    next.push(session);
  }
  return next;
}

/** True when session order already matches `orderedIds` (ignoring unknown ids). */
export function sessionOrderMatches(
  sessions: readonly ScheduleSession[],
  orderedIds: readonly string[],
): boolean {
  const current = sessions.map((s) => s.id).filter(Boolean);
  const desired = orderedIds.filter((id) => current.includes(id));
  if (desired.length === 0) return true;
  const present = current.filter((id) => desired.includes(id));
  if (present.length !== desired.length) return false;
  return present.every((id, i) => id === desired[i]);
}
