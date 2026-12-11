import { hasPersonalFeatures } from "./personal-access";
import { readStorage, writeStorage } from "./storage";
import type { BoxTag } from "./box-tags";
import { normalizeTaskTags } from "./box-tags";
import {
  DayKey,
  DAYS,
  createId,
  formatWeekOf,
  startOfWeek,
} from "./week-plan";
import { normalizeClockTime } from "./task-time";

export type RecurringTodo = {
  id: string;
  text: string;
  tags: BoxTag[];
  day: DayKey;
  /** Optional start time `HH:mm` (24h). */
  startTime?: string;
  /** Optional end time `HH:mm` (24h). */
  endTime?: string;
};

export type RecurringTodoBox = {
  id: string;
  text: string;
  tags: BoxTag[];
  done: boolean;
  todoId: string;
  startTime?: string;
  endTime?: string;
};

export type RecurringTodoWeekOverride = Partial<
  Pick<RecurringTodo, "text" | "tags" | "day" | "startTime" | "endTime">
> & {
  skip?: boolean;
};

export type RecurringTodosStore = {
  todos: RecurringTodo[];
  /** Ids removed by the user — kept so sync/seed cannot resurrect them. */
  deletedIds?: string[];
  /** `${todoId}:${weekOf}` → done */
  doneByWeek: Record<string, boolean>;
  /** `${todoId}:${weekOf}` → this-week-only field overrides */
  overrides?: Record<string, RecurringTodoWeekOverride>;
  seedVersion?: number;
};

export const RECURRING_TODOS_STORAGE_KEY = "recurring-todos-v1";
/** Done flags only — separate sync doc so toggles cannot overwrite todo times/tags. */
export const RECURRING_TODOS_DONE_STORAGE_KEY = "recurring-todos-done-v1";
/** 2 = drop Vocal Techniques / Water Boys / Catch-up (calendar owns first two). */
export const RECURRING_TODOS_SEED_VERSION = 2;

const DAY_KEYS: DayKey[] = DAYS.map((d) => d.key);

const REMOVED_TODO_IDS = new Set([
  "rt:vocal-tech-wed",
  "rt:water-boys-thu",
]);

function shouldDropTodo(todo: RecurringTodo): boolean {
  if (REMOVED_TODO_IDS.has(todo.id)) return true;
  if (todo.id.startsWith("rt:catch-up:")) return true;
  if (/^Catch-up$/i.test(todo.text.trim())) return true;
  return false;
}

function normalizeOptionalTime(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  return normalizeClockTime(raw) ?? undefined;
}

export function buildRecurringTodoSeed(): RecurringTodo[] {
  if (!hasPersonalFeatures()) return [];
  const optional = (text: string, day: DayKey, id: string): RecurringTodo => ({
    id,
    text,
    tags: normalizeTaskTags(["optional"]),
    day,
  });

  const todos: RecurringTodo[] = [
    {
      id: "rt:voice-thu",
      text: "Voice lesson",
      tags: normalizeTaskTags(["music"]),
      day: "thursday",
      startTime: "11:00",
      endTime: "11:45",
    },
  ];

  for (const day of ["friday", "saturday", "sunday"] as DayKey[]) {
    todos.push(optional("Job hours", day, `rt:job:${day}`));
  }

  return todos;
}

function normalizeTodo(value: unknown): RecurringTodo | null {
  if (!value || typeof value !== "object") return null;
  const v = value as RecurringTodo & { voiceLesson?: boolean };
  if (
    typeof v.id !== "string" ||
    typeof v.text !== "string" ||
    typeof v.day !== "string" ||
    !DAY_KEYS.includes(v.day as DayKey)
  ) {
    return null;
  }
  const startTime = normalizeOptionalTime(v.startTime);
  const endTime = normalizeOptionalTime(v.endTime);
  // Legacy voice lessons stored times in Settings; default if missing.
  const resolvedStart =
    startTime ?? (v.voiceLesson ? "11:00" : undefined);
  const resolvedEnd = endTime ?? (v.voiceLesson ? "11:45" : undefined);
  return {
    id: v.id,
    text: v.voiceLesson ? "Voice lesson" : v.text,
    tags: normalizeTaskTags(v.tags ?? []),
    day: v.day as DayKey,
    ...(resolvedStart ? { startTime: resolvedStart } : {}),
    ...(resolvedEnd ? { endTime: resolvedEnd } : {}),
  };
}

function normalizeDeletedIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of raw) {
    if (typeof id !== "string" || !id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function migrateStore(store: RecurringTodosStore): RecurringTodosStore {
  const version = store.seedVersion ?? 1;
  const deletedIds = normalizeDeletedIds(store.deletedIds);
  const deleted = new Set(deletedIds);
  let todos = store.todos.filter((t) => !deleted.has(t.id));
  if (version < 2) {
    todos = todos.filter((t) => !shouldDropTodo(t));
  }
  return {
    todos,
    ...(deletedIds.length > 0 ? { deletedIds } : {}),
    doneByWeek: store.doneByWeek ?? {},
    overrides: store.overrides ?? {},
    seedVersion: Math.max(version, RECURRING_TODOS_SEED_VERSION),
  };
}

let memoryStore: RecurringTodosStore | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

export function subscribeRecurringTodos(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emptyStore(): RecurringTodosStore {
  return {
    todos: [],
    deletedIds: [],
    doneByWeek: {},
    overrides: {},
    seedVersion: RECURRING_TODOS_SEED_VERSION,
  };
}

function stripKeysForTodo(
  map: Record<string, unknown> | undefined,
  todoId: string,
): Record<string, unknown> {
  if (!map) return {};
  const prefix = `${todoId}:`;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(map)) {
    if (key === todoId || key.startsWith(prefix)) continue;
    next[key] = value;
  }
  return next;
}

function weekOverrideKey(todoId: string, weekOf: string): string {
  return `${todoId}:${weekOf}`;
}

function normalizeWeekOverride(raw: unknown): RecurringTodoWeekOverride | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as RecurringTodoWeekOverride;
  const text = typeof v.text === "string" ? v.text : undefined;
  const day =
    typeof v.day === "string" && DAY_KEYS.includes(v.day as DayKey)
      ? (v.day as DayKey)
      : undefined;
  const tags = Array.isArray(v.tags)
    ? normalizeTaskTags(v.tags)
    : undefined;
  const startTime = normalizeOptionalTime(v.startTime);
  const endTime = normalizeOptionalTime(v.endTime);
  const skip = v.skip === true ? true : undefined;
  if (!text && !day && !tags?.length && !startTime && !endTime && !skip) {
    return null;
  }
  return {
    ...(text ? { text } : {}),
    ...(day ? { day } : {}),
    ...(tags && tags.length > 0 ? { tags } : {}),
    ...(startTime ? { startTime } : {}),
    ...(endTime ? { endTime } : {}),
    ...(skip ? { skip: true } : {}),
  };
}

function normalizeWeekOverrides(
  raw: unknown,
): Record<string, RecurringTodoWeekOverride> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, RecurringTodoWeekOverride> = {};
  for (const [key, value] of Object.entries(raw)) {
    const normalized = normalizeWeekOverride(value);
    if (normalized) out[key] = normalized;
  }
  return out;
}

function parseDoneByWeek(raw: string | null): Record<string, boolean> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as { doneByWeek?: Record<string, boolean> };
    if (parsed?.doneByWeek && typeof parsed.doneByWeek === "object") {
      return parsed.doneByWeek;
    }
  } catch {
    /* ignore */
  }
  return {};
}

async function readStoreFromDisk(): Promise<RecurringTodosStore> {
  const [raw, doneRaw] = await Promise.all([
    readStorage(RECURRING_TODOS_STORAGE_KEY),
    readStorage(RECURRING_TODOS_DONE_STORAGE_KEY),
  ]);
  const separateDone = parseDoneByWeek(doneRaw);

  if (raw) {
    try {
      const parsed = JSON.parse(raw) as RecurringTodosStore;
      if (parsed && Array.isArray(parsed.todos)) {
        const embeddedDone =
          parsed.doneByWeek && typeof parsed.doneByWeek === "object"
            ? parsed.doneByWeek
            : {};
        // Separate done doc wins on key conflicts; keep legacy embedded as fallback.
        const doneByWeek = { ...embeddedDone, ...separateDone };
        return migrateStore({
          todos: parsed.todos
            .map(normalizeTodo)
            .filter((t): t is RecurringTodo => !!t),
          deletedIds: normalizeDeletedIds(parsed.deletedIds),
          doneByWeek,
          overrides: normalizeWeekOverrides(parsed.overrides),
          seedVersion: parsed.seedVersion ?? 1,
        });
      }
    } catch {
      /* seed */
    }
  }
  return {
    todos: buildRecurringTodoSeed(),
    deletedIds: [],
    doneByWeek: separateDone,
    overrides: {},
    seedVersion: RECURRING_TODOS_SEED_VERSION,
  };
}

type TodosBlob = {
  todos: RecurringTodo[];
  deletedIds?: string[];
  overrides?: Record<string, RecurringTodoWeekOverride>;
  seedVersion?: number;
};

type DoneBlob = {
  doneByWeek: Record<string, boolean>;
};

async function persistTodos(): Promise<void> {
  if (!memoryStore) return;
  const deletedIds = normalizeDeletedIds(memoryStore.deletedIds);
  const blob: TodosBlob = {
    todos: memoryStore.todos,
    ...(deletedIds.length > 0 ? { deletedIds } : {}),
    ...(memoryStore.overrides && Object.keys(memoryStore.overrides).length > 0
      ? { overrides: memoryStore.overrides }
      : {}),
    seedVersion: memoryStore.seedVersion,
  };
  await writeStorage(RECURRING_TODOS_STORAGE_KEY, JSON.stringify(blob));
}

async function persistDone(): Promise<void> {
  if (!memoryStore) return;
  const blob: DoneBlob = { doneByWeek: memoryStore.doneByWeek };
  await writeStorage(RECURRING_TODOS_DONE_STORAGE_KEY, JSON.stringify(blob));
}

/** Persist todos + done (migration / seed only). Prefer persistTodos or persistDone. */
async function persist(): Promise<void> {
  await Promise.all([persistTodos(), persistDone()]);
}

export async function reloadRecurringTodosStoreFromDisk(): Promise<RecurringTodosStore> {
  memoryStore = null;
  return initRecurringTodosStore();
}

export async function initRecurringTodosStore(): Promise<RecurringTodosStore> {
  if (typeof window === "undefined") return emptyStore();
  if (memoryStore) return memoryStore;
  memoryStore = await readStoreFromDisk();
  if (
    (!memoryStore.todos || memoryStore.todos.length === 0) &&
    (memoryStore.seedVersion ?? 0) < 1
  ) {
    memoryStore.todos = buildRecurringTodoSeed();
    memoryStore.seedVersion = RECURRING_TODOS_SEED_VERSION;
    // Only persist when we actually seeded — not on every cold load.
    await persist();
  } else {
    // Migrate embedded doneByWeek into its own sync doc once.
    const doneRaw = await readStorage(RECURRING_TODOS_DONE_STORAGE_KEY);
    if (
      !doneRaw &&
      memoryStore.doneByWeek &&
      Object.keys(memoryStore.doneByWeek).length > 0
    ) {
      await persistDone();
    }
  }
  return memoryStore;
}

export function peekRecurringTodos(): RecurringTodo[] {
  return memoryStore?.todos ? [...memoryStore.todos] : [];
}

export async function listRecurringTodos(): Promise<RecurringTodo[]> {
  if (typeof window === "undefined") return [];
  if (!memoryStore) await initRecurringTodosStore();
  return [...(memoryStore?.todos ?? [])];
}

export function overlayRecurringTodosForWeek(
  todos: readonly RecurringTodo[],
  weekOf: string,
  doneByWeek: Record<string, boolean> = memoryStore?.doneByWeek ?? {},
  overrides: Record<string, RecurringTodoWeekOverride> =
    memoryStore?.overrides ?? {},
): Record<DayKey, RecurringTodoBox[]> {
  const result = Object.fromEntries(
    DAY_KEYS.map((k) => [k, [] as RecurringTodoBox[]]),
  ) as Record<DayKey, RecurringTodoBox[]>;

  for (const todo of todos) {
    const key = weekOverrideKey(todo.id, weekOf);
    const ov = overrides[key];
    if (ov?.skip) continue;
    const day = ov?.day ?? todo.day;
    const text = ov?.text ?? todo.text;
    const tags = ov?.tags ? normalizeTaskTags(ov.tags) : normalizeTaskTags(todo.tags);
    const startTime = normalizeOptionalTime(ov?.startTime) ?? todo.startTime;
    const endTime = normalizeOptionalTime(ov?.endTime) ?? todo.endTime;
    result[day].push({
      id: `rtbox:${todo.id}:${weekOf}`,
      text,
      tags,
      done: !!doneByWeek[key],
      todoId: todo.id,
      ...(startTime ? { startTime } : {}),
      ...(endTime ? { endTime } : {}),
    });
  }
  return result;
}

/**
 * Skipped (removed-this-week) routines for a day — used so twin day-tasks do
 * not reappear when the routine box itself is hidden.
 */
export function skippedRecurringOverlaysForWeek(
  todos: readonly RecurringTodo[],
  weekOf: string,
  dayKey: DayKey,
  overrides: Record<string, RecurringTodoWeekOverride> =
    memoryStore?.overrides ?? {},
): { text: string; tags: BoxTag[] }[] {
  const out: { text: string; tags: BoxTag[] }[] = [];
  for (const todo of todos) {
    const key = weekOverrideKey(todo.id, weekOf);
    const ov = overrides[key];
    if (!ov?.skip) continue;
    const day = ov.day ?? todo.day;
    if (day !== dayKey) continue;
    out.push({
      text: ov.text ?? todo.text,
      tags: ov.tags ? normalizeTaskTags(ov.tags) : normalizeTaskTags(todo.tags),
    });
  }
  return out;
}

export async function saveRecurringTodoWeekOverride(
  todoId: string,
  weekOf: string,
  patch: RecurringTodoWeekOverride,
): Promise<void> {
  if (typeof window === "undefined") return;
  if (!memoryStore) await initRecurringTodosStore();
  if (!memoryStore) return;
  const key = weekOverrideKey(todoId, weekOf);
  const merged = normalizeWeekOverride({
    ...memoryStore.overrides?.[key],
    ...patch,
  });
  const overrides = { ...(memoryStore.overrides ?? {}) };
  if (merged) {
    overrides[key] = merged;
  } else {
    delete overrides[key];
  }
  memoryStore.overrides = overrides;
  notify();
  await persistTodos();
}

export async function toggleRecurringTodo(
  todoId: string,
  weekOf: string,
): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (!memoryStore) await initRecurringTodosStore();
  if (!memoryStore) return false;
  const key = `${todoId}:${weekOf}`;
  const next = !memoryStore.doneByWeek[key];
  memoryStore.doneByWeek = { ...memoryStore.doneByWeek, [key]: next };
  notify();
  await persistDone();
  return next;
}

export async function saveRecurringTodo(
  todo: Omit<RecurringTodo, "id"> & { id?: string },
): Promise<RecurringTodo> {
  const startTime = normalizeOptionalTime(todo.startTime);
  const endTime = normalizeOptionalTime(todo.endTime);
  if (typeof window === "undefined") {
    return {
      ...todo,
      id: todo.id ?? createId(),
      tags: normalizeTaskTags(todo.tags),
      ...(startTime ? { startTime } : {}),
      ...(endTime ? { endTime } : {}),
    };
  }
  if (!memoryStore) await initRecurringTodosStore();
  if (!memoryStore) throw new Error("Recurring todos unavailable");

  const next: RecurringTodo = {
    id: todo.id ?? createId(),
    text: todo.text.trim() || "Untitled",
    tags: normalizeTaskTags(todo.tags ?? []),
    day: todo.day,
    ...(startTime ? { startTime } : {}),
    ...(endTime ? { endTime } : {}),
  };

  const idx = memoryStore.todos.findIndex((t) => t.id === next.id);
  if (idx >= 0) {
    memoryStore.todos = memoryStore.todos.map((t) =>
      t.id === next.id ? next : t,
    );
  } else {
    memoryStore.todos = [...memoryStore.todos, next];
  }
  // Re-adding a previously deleted id clears its tombstone.
  memoryStore.deletedIds = normalizeDeletedIds(memoryStore.deletedIds).filter(
    (id) => id !== next.id,
  );
  notify();
  await persistTodos();
  return next;
}

export async function deleteRecurringTodo(id: string): Promise<void> {
  if (typeof window === "undefined") return;
  if (!memoryStore) await initRecurringTodosStore();
  if (!memoryStore) return;
  memoryStore.todos = memoryStore.todos.filter((t) => t.id !== id);
  const deletedIds = normalizeDeletedIds(memoryStore.deletedIds);
  if (!deletedIds.includes(id)) deletedIds.push(id);
  memoryStore.deletedIds = deletedIds;
  memoryStore.overrides = stripKeysForTodo(
    memoryStore.overrides as Record<string, unknown> | undefined,
    id,
  ) as Record<string, RecurringTodoWeekOverride>;
  memoryStore.doneByWeek = stripKeysForTodo(
    memoryStore.doneByWeek as Record<string, unknown>,
    id,
  ) as Record<string, boolean>;
  notify();
  await persistTodos();
  await persistDone();
}

/** Current week Monday — used by callers that need a default. */
export function currentWeekOf(): string {
  return formatWeekOf(startOfWeek());
}
