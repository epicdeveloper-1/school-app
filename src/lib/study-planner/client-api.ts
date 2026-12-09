"use client";

import {
  readLocalStorageValue,
  writeLocalStorageValue,
} from "@/lib/local-storage";
import { toIcs, toMarkdown } from "@/lib/study-planner/exportAdapters";
import { generateSchedule } from "@/lib/study-planner/scheduler";
import { listDueEvents } from "@/lib/due-events";
import { applyCalendarAvailability } from "@/lib/study-planner/calendar-availability";
import { migratePlanFields } from "@/lib/study-planner/effort";
import {
  DEFAULT_SETTINGS,
  createId,
  type AppSettings,
  type GenerateResult,
  type Plan,
  type PlanSummary,
} from "@/lib/study-planner/types";

const STORAGE_KEY = "study-planner.v1";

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
  getSettings: () => Promise<AppSettings>;
  setApiKey: (key: string | null) => Promise<AppSettings>;
  generateRules: (plan: Plan) => Promise<GenerateResult>;
  generateAi: (plan: Plan) => Promise<GenerateResult>;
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
    const raw = await readLocalStorageValue(STORAGE_KEY);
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
  await writeLocalStorageValue(STORAGE_KEY, JSON.stringify(store));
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

function studyBridge() {
  return window.weeklyStrategy;
}

async function withCalendarDayAvailability(plan: Plan): Promise<Plan> {
  const events = await listDueEvents();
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

  async getSettings() {
    const bridge = studyBridge();
    if (bridge?.studyGetSettings) {
      return bridge.studyGetSettings();
    }
    return { cursorApiKeySet: false };
  },

  async setApiKey(key) {
    const bridge = studyBridge();
    if (!bridge?.studySetApiKey) {
      throw new Error("Cursor API keys are only available in the desktop app.");
    }
    return bridge.studySetApiKey(key);
  },

  async generateRules(plan) {
    const withCalendar = await withCalendarDayAvailability(plan);
    return {
      schedule: generateSchedule(withCalendar, { mode: "rules" }),
      plan: withCalendar,
    };
  },

  async generateAi(plan) {
    const withCalendar = await withCalendarDayAvailability(plan);
    const bridge = studyBridge();
    if (!bridge?.studyGenerateAi) {
      return {
        schedule: generateSchedule(withCalendar, {
          mode: "rules",
          aiWarning:
            "AI generate needs the desktop app — showing a rule-based plan.",
        }),
        plan: withCalendar,
      };
    }

    const result = await bridge.studyGenerateAi(withCalendar);
    if (!result.ok || !result.enhance) {
      return {
        schedule: generateSchedule(withCalendar, {
          mode: "rules",
          aiWarning:
            result.warning ||
            "AI enhance failed — showing a rule-based plan.",
        }),
        plan: withCalendar,
      };
    }

    const schedule = generateSchedule(withCalendar, {
      mode: "ai",
      resourceOrders: result.enhance.resourceOrders,
      priorityTweaks: result.enhance.priorityTweaks,
      clarifications: result.enhance.clarifications,
      rationale: result.enhance.rationale,
    });
    return {
      schedule,
      clarifications: result.enhance.clarifications,
      plan: withCalendar,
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
