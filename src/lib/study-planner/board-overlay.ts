import { normalizeTaskTags, type BoxTag } from "@/lib/box-tags";
import { DAYS, type DayKey } from "@/lib/week-plan";

import type { Plan, ScheduleSession } from "./types";

const DAY_KEYS: DayKey[] = DAYS.map((d) => d.key);

export type StudyBoardBox = {
  /** Board row id (= session id). */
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

function tagsForSession(plan: Plan, session: ScheduleSession): BoxTag[] {
  const subject = plan.subjects.find((s) => s.id === session.subjectId);
  const tagId = subject?.tagId;
  return normalizeTaskTags(tagId ? [tagId] : []);
}

/**
 * Study-planner sessions for plans with `showOnBoard`, grouped by board day.
 * Source of truth stays on the Plan — board checkboxes toggle the same session.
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
      for (const session of day.sessions) {
        if (!session.id) continue;
        const tags = tagsForSession(plan, session);
        const hasCourseTag = tags.some((id) => id !== "optional");
        result[dayKey].push({
          id: session.id,
          text: sessionText(session, hasCourseTag),
          tags,
          done: Boolean(session.done),
          planId: plan.id,
          planName: plan.name,
          sessionId: session.id,
          resourceId: session.resourceId,
          date: day.date,
          estimateMinutes: session.minutes,
          ...(session.url ? { url: session.url } : {}),
          ...(session.isReview ? { isReview: true } : {}),
        });
      }
    }
  }

  return result;
}
