import type { SubBox } from "@/lib/sub-boxes";

import type { Plan, Resource, ResourceSubBox } from "./types";

/** Find a resource by id across plan subjects. */
export function findPlanResource(
  plan: Plan | null | undefined,
  resourceId: string,
): Resource | undefined {
  if (!plan || !resourceId) return undefined;
  for (const subject of plan.subjects) {
    const resource = subject.resources.find((item) => item.id === resourceId);
    if (resource) return resource;
  }
  return undefined;
}

/**
 * Board / schedule sub-boxes from Resource.subResources.
 * Done flags (and any extra manual rows) come from resourceSubboxes.
 */
export function subBoxesFromSubResources(
  resource: Resource | undefined,
  stored: readonly ResourceSubBox[] | readonly SubBox[] | undefined,
): SubBox[] {
  const subs = resource?.subResources ?? [];
  if (subs.length === 0) return [];
  const byId = new Map((stored ?? []).map((item) => [item.id, item]));
  const fromSubs: SubBox[] = subs.map((sub) => {
    const prev = byId.get(sub.id);
    const fromHours =
      typeof sub.hours === "number" &&
      Number.isFinite(sub.hours) &&
      sub.hours > 0
        ? Math.round(sub.hours * 60)
        : undefined;
    // Prefer stored estimate when the user edited the sub-box time on the board.
    const estimate =
      typeof prev?.estimateMinutes === "number" && prev.estimateMinutes > 0
        ? prev.estimateMinutes
        : fromHours;
    return {
      id: sub.id,
      text: sub.title,
      done: Boolean(prev?.done),
      ...(estimate ? { estimateMinutes: estimate } : {}),
    };
  });
  const subIds = new Set(fromSubs.map((item) => item.id));
  const extras = (stored ?? [])
    .filter((item) => !subIds.has(item.id))
    .map((item) => ({
      id: item.id,
      text: item.text,
      done: Boolean(item.done),
      ...(typeof item.estimateMinutes === "number" && item.estimateMinutes > 0
        ? { estimateMinutes: item.estimateMinutes }
        : {}),
    }));
  return [...fromSubs, ...extras];
}
