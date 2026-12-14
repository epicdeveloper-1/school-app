import { normalizeTaskTags, type BoxTag } from "@/lib/box-tags";
import { DAYS, type DayKey } from "@/lib/week-plan";

import type { Plan, Resource, ScheduleSession } from "./types";

const DAY_KEYS: DayKey[] = DAYS.map((d) => d.key);

/** One scheduled session nested under a parent study board row. */
export type StudyBoardSessionChild = {
  sessionId: string;
  text: string;
  done: boolean;
  estimateMinutes: number;
  url?: string;
  subResourceId?: string;
};

export type StudyBoardBox = {
  /** Board row id (= session id, or study-group id when nested). */
  id: string;
  text: string;
  tags: BoxTag[];
  done: boolean;
  planId: string;
  planName: string;
  sessionId: string;
  /** Stable across Generate — used for resource-keyed sub-boxes. */
  resourceId: string;
  date: string;
  estimateMinutes: number;
  url?: string;
  isReview?: boolean;
  /**
   * Same-day sessions for a resource with sub-resources. Rendered as
   * board sub-boxes; checkboxes toggle the linked sessions.
   */
  sessionChildren?: StudyBoardSessionChild[];
};

function dayKeyForIso(date: string): DayKey {
  const jsDay = new Date(`${date}T12:00:00`).getDay();
  const idx = jsDay === 0 ? 6 : jsDay - 1;
  return DAY_KEYS[idx]!;
}

function weekDateSet(weekOf: string): Set<string> {
  const start = new Date(`${weekOf}T12:00:00`);
  const dates = new Set<string>();
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    dates.add(`${y}-${m}-${day}`);
  }
  return dates;
}

function findResource(
  plan: Plan,
  resourceId: string,
): Resource | undefined {
  for (const subject of plan.subjects) {
    const resource = subject.resources.find((r) => r.id === resourceId);
    if (resource) return resource;
  }
  return undefined;
}

function sessionText(session: ScheduleSession, hasCourseTag: boolean): string {
  const review = session.isReview ? " (review)" : "";
  let title = session.title.trim();
  // Tag chip already shows the course — don't repeat "AMATH 250: …".
  if (hasCourseTag) {
    const name = session.subjectName.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (name) {
      title = title
        .replace(new RegExp(`^${name}\\s*[:\\-|]?\\s*`, "i"), "")
        .trim();
    }
    return `${title || session.title.trim()}${review}`;
  }
  return `${session.subjectName}: ${title}${review}`;
}

function parentResourceText(
  session: ScheduleSession,
  resource: Resource | undefined,
  hasCourseTag: boolean,
): string {
  const title = (resource?.title ?? session.title).trim();
  if (hasCourseTag) return title || session.title.trim();
  return `${session.subjectName}: ${title || session.title.trim()}`;
}

function tagsForSession(plan: Plan, session: ScheduleSession): BoxTag[] {
  const subject = plan.subjects.find((s) => s.id === session.subjectId);
  const tagId = subject?.tagId;
  return normalizeTaskTags(tagId ? [tagId] : []);
}

function shouldNestSessions(
  sessions: ScheduleSession[],
  resource: Resource | undefined,
): boolean {
  if (sessions.length === 0) return false;
  const subs = resource?.subResources ?? [];
  if (subs.length === 0) return false;
  if (sessions.some((session) => Boolean(session.subResourceId))) return true;
  const parentTitle = (resource?.title ?? "").trim().toLowerCase();
  // Nest when Generate placed sub-resource chunks, or multiple pieces share the day.
  if (sessions.length > 1) {
    return sessions.some((session) => {
      const title = session.title.trim().toLowerCase();
      return Boolean(title && title !== parentTitle);
    });
  }
  // Lone session: only nest when it is a real sub-resource chunk. A drifted
  // parent title (e.g. renaming Missed Quizzes → Quiz Review) must stay flat
  // so the checklist of other sub-resources does not disappear.
  const only = sessions[0]!;
  const title = only.title.trim().toLowerCase();
  if (!title || title === parentTitle) return false;
  return subs.some((sub) => sub.title.trim().toLowerCase() === title);
}

function boxFromSession(
  plan: Plan,
  session: ScheduleSession,
  date: string,
): StudyBoardBox {
  const tags = tagsForSession(plan, session);
  const hasCourseTag = tags.some((id) => id !== "optional");
  return {
    id: session.id,
    text: sessionText(session, hasCourseTag),
    tags,
    done: Boolean(session.done),
    planId: plan.id,
    planName: plan.name,
    sessionId: session.id,
    resourceId: session.resourceId,
    date,
    estimateMinutes: session.minutes,
    ...(session.url ? { url: session.url } : {}),
    ...(session.isReview ? { isReview: true } : {}),
  };
}

function boxFromSessionGroup(
  plan: Plan,
  sessions: ScheduleSession[],
  date: string,
  resource: Resource | undefined,
): StudyBoardBox {
  const first = sessions[0]!;
  const tags = tagsForSession(plan, first);
  const hasCourseTag = tags.some((id) => id !== "optional");
  const children: StudyBoardSessionChild[] = sessions.map((session) => ({
    sessionId: session.id,
    text: sessionText(session, hasCourseTag),
    done: Boolean(session.done),
    estimateMinutes: session.minutes,
    ...(session.url ? { url: session.url } : {}),
    ...(session.subResourceId
      ? { subResourceId: session.subResourceId }
      : {}),
  }));
  const estimateMinutes = children.reduce(
    (sum, child) => sum + child.estimateMinutes,
    0,
  );
  const done = children.length > 0 && children.every((child) => child.done);
  const url = resource?.url || first.url;
  return {
    id: `study-group:${plan.id}:${first.resourceId}:${date}`,
    text: parentResourceText(first, resource, hasCourseTag),
    tags,
    done,
    planId: plan.id,
    planName: plan.name,
    sessionId: first.id,
    resourceId: first.resourceId,
    date,
    estimateMinutes,
    ...(url ? { url } : {}),
    sessionChildren: children,
  };
}

/** Group same-day sessions so sub-resources can render as nested sub-boxes. */
export function groupDaySessionsForSubResources(
  plan: Plan,
  sessions: readonly ScheduleSession[],
  date: string,
): StudyBoardBox[] {
  const byResource = new Map<string, ScheduleSession[]>();
  const order: string[] = [];
  for (const session of sessions) {
    if (!session.id) continue;
    const list = byResource.get(session.resourceId);
    if (list) {
      list.push(session);
    } else {
      byResource.set(session.resourceId, [session]);
      order.push(session.resourceId);
    }
  }
  const out: StudyBoardBox[] = [];
  for (const resourceId of order) {
    const group = byResource.get(resourceId) ?? [];
    const resource = findResource(plan, resourceId);
    if (shouldNestSessions(group, resource)) {
      out.push(boxFromSessionGroup(plan, group, date, resource));
    } else {
      for (const session of group) {
        out.push(boxFromSession(plan, session, date));
      }
    }
  }
  return out;
}

/**
 * Study-planner sessions for plans with `showOnBoard`, grouped by board day.
 * Same-day sessions for a resource with sub-resources collapse into one parent
 * row with nested session children (board sub-boxes).
 */
export function overlayStudySessionsForWeek(
  plans: readonly Plan[],
  weekOf: string,
): Record<DayKey, StudyBoardBox[]> {
  const result = Object.fromEntries(
    DAY_KEYS.map((k) => [k, [] as StudyBoardBox[]]),
  ) as Record<DayKey, StudyBoardBox[]>;

  const dates = weekDateSet(weekOf);

  for (const plan of plans) {
    if (!plan.showOnBoard || !plan.generatedSchedule) continue;
    for (const day of plan.generatedSchedule.days) {
      if (!dates.has(day.date)) continue;
      const dayKey = dayKeyForIso(day.date);
      result[dayKey].push(
        ...groupDaySessionsForSubResources(plan, day.sessions, day.date),
      );
    }
  }

  return result;
}
