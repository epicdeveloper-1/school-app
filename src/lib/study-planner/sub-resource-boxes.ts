import type { SubBox } from "@/lib/sub-boxes";

import { matchSessionToSubResource } from "./schedule-edit";
import type {
  Plan,
  Resource,
  ResourceSubBox,
  ScheduleSession,
  SubResource,
} from "./types";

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

function subBoxFromSub(
  sub: SubResource,
  prev: ResourceSubBox | SubBox | undefined,
): SubBox {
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
  const fromSubs: SubBox[] = subs.map((sub) =>
    subBoxFromSub(sub, byId.get(sub.id)),
  );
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

/**
 * Sub-boxes for a specific schedule day: only sub-resources that have a
 * matching session that day (by subResourceId or title). Manual stored rows
 * that are not sub-resources are always included.
 */
export function subBoxesForDay(
  resource: Resource | undefined,
  daySessions: readonly ScheduleSession[],
  stored: readonly ResourceSubBox[] | readonly SubBox[] | undefined,
): SubBox[] {
  const subs = resource?.subResources ?? [];
  if (subs.length === 0) {
    return (stored ?? []).map((item) => ({
      id: item.id,
      text: "text" in item ? item.text : "",
      done: Boolean(item.done),
      ...(typeof item.estimateMinutes === "number" && item.estimateMinutes > 0
        ? { estimateMinutes: item.estimateMinutes }
        : {}),
    }));
  }

  const byId = new Map((stored ?? []).map((item) => [item.id, item]));
  const matchedIds = new Set<string>();
  const fromSessions: SubBox[] = [];
  for (const session of daySessions) {
    if (resource && session.resourceId !== resource.id) continue;
    const sub = matchSessionToSubResource(session, subs);
    if (!sub || matchedIds.has(sub.id)) continue;
    matchedIds.add(sub.id);
    const prev = byId.get(sub.id);
    const box = subBoxFromSub(sub, prev);
    // Prefer the session's live minutes / done when present.
    fromSessions.push({
      ...box,
      done: Boolean(session.done),
      ...(session.minutes > 0
        ? { estimateMinutes: session.minutes }
        : box.estimateMinutes
          ? { estimateMinutes: box.estimateMinutes }
          : {}),
    });
  }

  const subIds = new Set(subs.map((sub) => sub.id));
  const extras = (stored ?? [])
    .filter((item) => !subIds.has(item.id) && !matchedIds.has(item.id))
    .map((item) => ({
      id: item.id,
      text: item.text,
      done: Boolean(item.done),
      ...(typeof item.estimateMinutes === "number" && item.estimateMinutes > 0
        ? { estimateMinutes: item.estimateMinutes }
        : {}),
    }));

  return [...fromSessions, ...extras];
}
