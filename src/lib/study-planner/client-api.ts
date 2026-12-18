"use client";

import { listDueEvents } from "@/lib/due-events";
import { readStorage, writeStorage } from "@/lib/storage";
import { applyCalendarAvailability } from "@/lib/study-planner/calendar-availability";
import { migratePlanFields } from "@/lib/study-planner/effort";
import { toIcs, toMarkdown } from "@/lib/study-planner/exportAdapters";
import { generateSchedule } from "@/lib/study-planner/scheduler";
import { normalizeSubBoxList } from "@/lib/sub-boxes";
import {
  reorderSessionsByIds,
  sessionOrderMatches,
} from "@/lib/study-planner/study-board-order";
import {
  DEFAULT_SETTINGS,
  createId,
  type GenerateProgress,
  type GenerateResult,
  type Plan,
  type PlanSummary,
  type ResourceSubBox,
} from "@/lib/study-planner/types";

/** Keep in sync with SYNC_STORAGE_KEYS. */
export const STORAGE_KEY = "study-planner.v1";

type StoreBlob = {
  plans: Record<string, Plan>;
};

export type StudyExportResult = {
  ok: boolean;
  filePath?: string;
  canceled?: boolean;
  error?: string;
};

export type StudyPlannerApi = {
  listPlans: () => Promise<PlanSummary[]>;
  getPlan: (id: string) => Promise<Plan | null>;
  createPlan: (name: string) => Promise<Plan>;
  savePlan: (plan: Plan) => Promise<Plan>;
  deletePlan: (id: string) => Promise<boolean>;
  generateRules: (
    plan: Plan,
    onProgress?: (progress: GenerateProgress) => void,
  ) => Promise<GenerateResult>;
  exportMarkdown: (plan: Plan) => Promise<StudyExportResult>;
  exportIcs: (plan: Plan) => Promise<StudyExportResult>;
  /** All plans (normalized) — used by the weekly board overlay. */
  listAllPlans: () => Promise<Plan[]>;
  setShowOnBoard: (planId: string, show: boolean) => Promise<Plan | null>;
  toggleSessionDone: (planId: string, sessionId: string) => Promise<boolean>;
  /** Set absolute done for one or more sessions (parent + nested sub-resources). */
  setSessionsDone: (
    planId: string,
    updates: ReadonlyArray<{ sessionId: string; done: boolean }>,
  ) => Promise<boolean>;
  /**
   * Nested board sub-boxes for a resource. Survives Generate; not in the
   * resource list.
   */
  setResourceSubboxes: (
    planId: string,
    resourceId: string,
    next: ResourceSubBox[],
  ) => Promise<boolean>;
  /**
   * Reorder sessions on a schedule day so board / planner list order stay
   * linked. No-op when the day already matches.
   */
  reorderDaySessions: (
    planId: string,
    date: string,
    orderedSessionIds: readonly string[],
  ) => Promise<boolean>;
};

const listeners = new Set<() => void>();

function notifyStudyPlanner(): void {
  for (const fn of listeners) fn();
}

/** Board + planner UIs subscribe so checkboxes / show-on-board stay linked. */
export function subscribeStudyPlanner(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let memoryStore: StoreBlob | null = null;

function normalizePlan(plan: Plan): Plan {
  return migratePlanFields({
    ...plan,
    dayAvailability: plan.dayAvailability ?? {},
    effortCurves: plan.effortCurves ?? [],
    subjects: plan.subjects.map((s) => ({
      ...s,
      resources: s.resources ?? [],
      miscResources: s.miscResources ?? [],
    })),
  });
}

function toSummary(plan: Plan): PlanSummary {
  const examDates = plan.subjects
    .map((s) => s.examDate)
    .filter(Boolean)
    .sort();
  return {
    id: plan.id,
    name: plan.name,
    updatedAt: plan.updatedAt,
    subjectCount: plan.subjects.length,
    examSoonest: examDates[0] ?? null,
  };
}

async function readStoreFromDisk(): Promise<StoreBlob> {
  try {
    const raw = await readStorage(STORAGE_KEY);
    if (!raw) return { plans: {} };
    const parsed = JSON.parse(raw) as StoreBlob;
    if (!parsed || typeof parsed !== "object" || !parsed.plans) {
      return { plans: {} };
    }
    return { plans: parsed.plans };
  } catch {
    return { plans: {} };
  }
}

async function loadStore(): Promise<StoreBlob> {
  if (memoryStore) return memoryStore;
  memoryStore = await readStoreFromDisk();
  return memoryStore;
}

async function saveStore(store: StoreBlob): Promise<void> {
  memoryStore = store;
  // writeStorage mirrors to Firestore when signed in (SYNC_STORAGE_KEYS).
  await writeStorage(STORAGE_KEY, JSON.stringify(store));
  notifyStudyPlanner();
}

/** Reload after cloud pull / external edits so the in-memory cache matches disk. */
export async function reloadStudyPlannerStoreFromDisk(): Promise<void> {
  memoryStore = null;
  await loadStore();
  notifyStudyPlanner();
}

function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function safeFilename(name: string, ext: string): string {
  const base = name.replace(/[^\w\s-]/g, "").trim() || "study-plan";
  return `${base}.${ext}`;
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function withCalendarDayAvailability(
  plan: Plan,
  onProgress?: (progress: GenerateProgress) => void,
): Promise<Plan> {
  onProgress?.({
    phase: "calendar",
    message: "Reading calendar…",
    current: 0,
    total: 1,
  });
  await yieldToUi();
  const events = await listDueEvents();
  onProgress?.({
    phase: "calendar",
    message: "Applying calendar availability…",
    current: 1,
    total: 1,
  });
  await yieldToUi();
  return {
    ...plan,
    dayAvailability: applyCalendarAvailability(plan, events),
  };
}

function patchSessionDone(
  plan: Plan,
  sessionId: string,
): { plan: Plan; nextDone: boolean } | null {
  const schedule = plan.generatedSchedule;
  if (!schedule) return null;
  let found = false;
  let nextDone = false;
  const days = schedule.days.map((day) => ({
    ...day,
    sessions: day.sessions.map((session) => {
      if (session.id !== sessionId) return session;
      found = true;
      nextDone = !Boolean(session.done);
      return { ...session, done: nextDone };
    }),
  }));
  if (!found) return null;
  return {
    nextDone,
    plan: {
      ...plan,
      generatedSchedule: { ...schedule, days },
    },
  };
}

function patchDaySessionOrder(
  plan: Plan,
  date: string,
  orderedSessionIds: readonly string[],
): Plan | null {
  const schedule = plan.generatedSchedule;
  if (!schedule || !date || orderedSessionIds.length === 0) return null;
  const day = schedule.days.find((d) => d.date === date);
  if (!day) return null;
  if (sessionOrderMatches(day.sessions, orderedSessionIds)) return null;
  const sessions = reorderSessionsByIds(day.sessions, orderedSessionIds);
  return {
    ...plan,
    generatedSchedule: {
      ...schedule,
      days: schedule.days.map((d) =>
        d.date === date ? { ...d, sessions } : d,
      ),
    },
  };
}

/**
 * Sync in-memory reorder for the board (avoids a frame where dayBoxOrder
 * and schedule disagree). Persists and notifies subscribers.
 */
export function reorderDaySessionsSync(
  planId: string,
  date: string,
  orderedSessionIds: readonly string[],
): boolean {
  if (!planId || !date || !memoryStore?.plans[planId]) return false;
  const existing = memoryStore.plans[planId];
  const patched = patchDaySessionOrder(
    normalizePlan(existing),
    date,
    orderedSessionIds,
  );
  if (!patched) return false;
  const next: Plan = {
    ...patched,
    updatedAt: new Date().toISOString(),
  };
  memoryStore.plans[planId] = next;
  notifyStudyPlanner();
  void writeStorage(STORAGE_KEY, JSON.stringify(memoryStore));
  return true;
}

function patchSessionsDone(
  plan: Plan,
  updates: ReadonlyArray<{ sessionId: string; done: boolean }>,
): Plan | null {
  const schedule = plan.generatedSchedule;
  if (!schedule || updates.length === 0) return null;
  const byId = new Map(
    updates
      .filter((u) => u.sessionId)
      .map((u) => [u.sessionId, Boolean(u.done)]),
  );
  if (byId.size === 0) return null;
  let found = false;
  const days = schedule.days.map((day) => ({
    ...day,
    sessions: day.sessions.map((session) => {
      if (!byId.has(session.id)) return session;
      found = true;
      const done = byId.get(session.id)!;
      if (Boolean(session.done) === done) return session;
      return { ...session, done };
    }),
  }));
  if (!found) return null;
  return {
    ...plan,
    generatedSchedule: { ...schedule, days },
  };
}

export function peekStudyPlans(): Plan[] {
  if (!memoryStore) return [];
  return Object.values(memoryStore.plans).map(normalizePlan);
}

/** Resource-keyed sub-boxes for a study plan (empty if unknown). */
export function peekResourceSubboxes(
  planId: string,
  resourceId: string,
): ResourceSubBox[] {
  if (!planId || !resourceId || !memoryStore) return [];
  const plan = memoryStore.plans[planId];
  if (!plan) return [];
  return normalizePlan(plan).resourceSubboxes?.[resourceId] ?? [];
}

export const studyPlannerApi: StudyPlannerApi = {
  async listPlans() {
    const store = await loadStore();
    return Object.values(store.plans)
      .map(normalizePlan)
      .map(toSummary)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  async listAllPlans() {
    const store = await loadStore();
    return Object.values(store.plans)
      .map(normalizePlan)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  async getPlan(id) {
    const store = await loadStore();
    const plan = store.plans[id];
    return plan ? normalizePlan(plan) : null;
  },

  async createPlan(name) {
    const now = new Date().toISOString();
    const plan: Plan = {
      id: createId("plan"),
      name: name.trim() || "Untitled plan",
      settings: { ...DEFAULT_SETTINGS },
      subjects: [],
      dayAvailability: {},
      effortCurves: [],
      generatedSchedule: null,
      showOnBoard: false,
      createdAt: now,
      updatedAt: now,
    };
    const store = await loadStore();
    store.plans[plan.id] = plan;
    await saveStore(store);
    // Refresh today's desktop backup folder once a plan exists (best-effort).
    // Dynamic import avoids a client-api ↔ cloud-sync cycle via desktop-backup.
    void import("@/lib/desktop-backup")
      .then(({ requestDesktopBackup }) =>
        requestDesktopBackup({ reason: "study-plan-created" }),
      )
      .catch(() => {
        /* backup is best-effort */
      });
    return plan;
  },

  async savePlan(plan) {
    const now = new Date().toISOString();
    const store = await loadStore();
    const existing = store.plans[plan.id];
    const incoming = normalizePlan(plan);
    // Board writes sub-boxes via setResourceSubboxes. A stale planner panel
    // save that omitted the field must not wipe them. Explicit `{}` clears.
    const prevSubs = existing
      ? normalizePlan(existing).resourceSubboxes
      : undefined;
    const hasOwnSubs = Object.prototype.hasOwnProperty.call(
      plan,
      "resourceSubboxes",
    );
    const resourceSubboxes = !hasOwnSubs
      ? prevSubs
      : incoming.resourceSubboxes &&
          Object.keys(incoming.resourceSubboxes).length > 0
        ? incoming.resourceSubboxes
        : undefined;
    const toSave: Plan = {
      ...incoming,
      resourceSubboxes,
      updatedAt: now,
      createdAt: plan.createdAt || now,
    };
    store.plans[toSave.id] = toSave;
    await saveStore(store);
    return toSave;
  },

  async deletePlan(id) {
    const store = await loadStore();
    if (!store.plans[id]) return false;
    delete store.plans[id];
    await saveStore(store);
    return true;
  },

  async setShowOnBoard(planId, show) {
    const store = await loadStore();
    const existing = store.plans[planId];
    if (!existing) return null;
    const next = normalizePlan({
      ...existing,
      showOnBoard: show,
      updatedAt: new Date().toISOString(),
    });
    store.plans[planId] = next;
    await saveStore(store);
    return next;
  },

  async toggleSessionDone(planId, sessionId) {
    const store = await loadStore();
    const existing = store.plans[planId];
    if (!existing) return false;
    const patched = patchSessionDone(normalizePlan(existing), sessionId);
    if (!patched) return false;
    const next: Plan = {
      ...patched.plan,
      updatedAt: new Date().toISOString(),
    };
    store.plans[planId] = next;
    await saveStore(store);
    return patched.nextDone;
  },

  async setSessionsDone(planId, updates) {
    const store = await loadStore();
    const existing = store.plans[planId];
    if (!existing) return false;
    const patched = patchSessionsDone(normalizePlan(existing), updates);
    if (!patched) return false;
    const next: Plan = {
      ...patched,
      updatedAt: new Date().toISOString(),
    };
    store.plans[planId] = next;
    await saveStore(store);
    return true;
  },

  async setResourceSubboxes(planId, resourceId, next) {
    if (!planId || !resourceId) return false;
    const store = await loadStore();
    const existing = store.plans[planId];
    if (!existing) return false;
    const plan = normalizePlan(existing);
    const cleaned = normalizeSubBoxList(next) as ResourceSubBox[];
    const map = { ...(plan.resourceSubboxes ?? {}) };
    if (cleaned.length === 0) delete map[resourceId];
    else map[resourceId] = cleaned;
    const updated: Plan = {
      ...plan,
      resourceSubboxes: Object.keys(map).length > 0 ? map : undefined,
      updatedAt: new Date().toISOString(),
    };
    store.plans[planId] = updated;
    await saveStore(store);
    return true;
  },

  async reorderDaySessions(planId, date, orderedSessionIds) {
    if (!planId || !date || orderedSessionIds.length === 0) return false;
    const store = await loadStore();
    const existing = store.plans[planId];
    if (!existing) return false;
    const patched = patchDaySessionOrder(
      normalizePlan(existing),
      date,
      orderedSessionIds,
    );
    if (!patched) return false;
    const next: Plan = {
      ...patched,
      updatedAt: new Date().toISOString(),
    };
    store.plans[planId] = next;
    await saveStore(store);
    return true;
  },

  async generateRules(plan, onProgress) {
    const withCalendar = await withCalendarDayAvailability(plan, onProgress);
    const schedule = await generateSchedule(withCalendar, {
      mode: "rules",
      onProgress,
    });
    return {
      schedule,
      plan: withCalendar,
      clarifications: schedule.clarifications,
    };
  },

  async exportMarkdown(plan) {
    if (!plan.generatedSchedule) {
      return { ok: false, error: "No schedule to export" };
    }
    const content = toMarkdown(plan, plan.generatedSchedule);
    downloadText(
      safeFilename(plan.name, "md"),
      content,
      "text/markdown;charset=utf-8",
    );
    return { ok: true };
  },

  async exportIcs(plan) {
    if (!plan.generatedSchedule) {
      return { ok: false, error: "No schedule to export" };
    }
    const content = toIcs(plan, plan.generatedSchedule);
    downloadText(
      safeFilename(plan.name, "ics"),
      content,
      "text/calendar;charset=utf-8",
    );
    return { ok: true };
  },
};
