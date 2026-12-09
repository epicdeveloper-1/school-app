"use client";

import { listDueEvents } from "@/lib/due-events";
import { readStorage, writeStorage } from "@/lib/storage";
import { applyCalendarAvailability } from "@/lib/study-planner/calendar-availability";
import { migratePlanFields } from "@/lib/study-planner/effort";
import { toIcs, toMarkdown } from "@/lib/study-planner/exportAdapters";
import { generateSchedule } from "@/lib/study-planner/scheduler";
import {
  DEFAULT_SETTINGS,
  createId,
  type GenerateProgress,
  type GenerateResult,
  type Plan,
  type PlanSummary,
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

export function peekStudyPlans(): Plan[] {
  if (!memoryStore) return [];
  return Object.values(memoryStore.plans).map(normalizePlan);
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
    const toSave: Plan = {
      ...normalizePlan(plan),
      updatedAt: now,
      createdAt: plan.createdAt || now,
    };
    const store = await loadStore();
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
