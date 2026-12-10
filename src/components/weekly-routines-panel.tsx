"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BoxTagPicker, TaskTagPrefixes } from "@/components/box-tag-picker";
import { BoxTag, normalizeTaskTags } from "@/lib/box-tags";
import {
  handleTagChipKey,
  type TagChipUndoState,
} from "@/lib/tag-chip-key";
import {
  endTimePreservingDuration,
  formatTimeRange,
} from "@/lib/task-time";
import { DAYS, DayKey } from "@/lib/week-plan";
import {
  RecurringTodo,
  deleteRecurringTodo,
  initRecurringTodosStore,
  listRecurringTodos,
  peekRecurringTodos,
  saveRecurringTodo,
  subscribeRecurringTodos,
} from "@/lib/recurring-todos";

type DraftFields = {
  text: string;
  tags: BoxTag[];
  startTime: string;
  endTime: string;
};

type EditDraft = DraftFields & {
  day: DayKey;
};

function emptyDraftFields(): DraftFields {
  return {
    text: "",
    tags: [],
    startTime: "",
    endTime: "",
  };
}

function todoToEditDraft(todo: RecurringTodo): EditDraft {
  return {
    text: todo.text,
    tags: [...todo.tags],
    startTime: todo.startTime ?? "",
    endTime: todo.endTime ?? "",
    day: todo.day,
  };
}

function applyStartTimeChange(
  fields: DraftFields,
  startTime: string,
): DraftFields {
  const endTime =
    endTimePreservingDuration(
      fields.startTime,
      fields.endTime,
      startTime,
    ) ?? fields.endTime;
  return { ...fields, startTime, endTime };
}

/**
 * Manage recurring weekly board tasks. These never appear as calendar events.
 */
export function WeeklyRoutinesPanel() {
  const [todos, setTodos] = useState<RecurringTodo[]>([]);
  const [ready, setReady] = useState(false);
  const [sectionOpen, setSectionOpen] = useState(false);
  const [draftDay, setDraftDay] = useState<DayKey | null>(null);
  const [draft, setDraft] = useState<DraftFields>(emptyDraftFields);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const tagChipUndoRef = useRef<TagChipUndoState | null>(null);
  const draftInputRef = useRef<HTMLInputElement | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);

  async function refresh() {
    setTodos(await listRecurringTodos());
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await initRecurringTodosStore();
      if (cancelled) return;
      await refresh();
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return subscribeRecurringTodos(() => {
      setTodos(peekRecurringTodos());
    });
  }, []);

  useEffect(() => {
    if (draftDay) {
      draftInputRef.current?.focus();
    }
  }, [draftDay]);

  useEffect(() => {
    if (editingId) {
      editInputRef.current?.focus();
    }
  }, [editingId]);

  function startDraft(day: DayKey) {
    cancelEdit();
    setDraftDay(day);
    setDraft(emptyDraftFields());
    tagChipUndoRef.current = null;
  }

  function cancelDraft() {
    setDraftDay(null);
    setDraft(emptyDraftFields());
    tagChipUndoRef.current = null;
  }

  function startEdit(todo: RecurringTodo) {
    cancelDraft();
    setEditingId(todo.id);
    setEditDraft(todoToEditDraft(todo));
    tagChipUndoRef.current = null;
  }

  function cancelEdit() {
    setEditingId(null);
    setEditDraft(null);
    tagChipUndoRef.current = null;
  }

  async function handleAdd(day: DayKey) {
    const text = draft.text.trim();
    if (!text) return;
    setSaving(true);
    try {
      await saveRecurringTodo({
        text,
        day,
        tags: normalizeTaskTags(draft.tags),
        startTime: draft.startTime || undefined,
        endTime: draft.endTime || undefined,
      });
      cancelDraft();
      await refresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveEdit(todo: RecurringTodo) {
    if (!editDraft) return;
    const text = editDraft.text.trim();
    if (!text) return;
    setSaving(true);
    try {
      await saveRecurringTodo({
        id: todo.id,
        text,
        day: editDraft.day,
        tags: normalizeTaskTags(editDraft.tags),
        startTime: editDraft.startTime || undefined,
        endTime: editDraft.endTime || undefined,
      });
      cancelEdit();
      await refresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (editingId === id) cancelEdit();
    setSaving(true);
    try {
      await deleteRecurringTodo(id);
      await refresh();
    } finally {
      setSaving(false);
    }
  }

  if (!ready) {
    return (
      <section className="animate-rise rounded-2xl border border-border/70 bg-card/65 p-4 backdrop-blur-sm sm:p-5">
        <p className="text-sm text-muted-foreground">Loading weekly routines…</p>
      </section>
    );
  }

  const sorted = [...todos].sort((a, b) => {
    const ai = DAYS.findIndex((d) => d.key === a.day);
    const bi = DAYS.findIndex((d) => d.key === b.day);
    if (ai !== bi) return ai - bi;
    const aTime = a.startTime ?? "";
    const bTime = b.startTime ?? "";
    if (aTime && bTime && aTime !== bTime) return aTime.localeCompare(bTime);
    if (aTime !== bTime) return aTime ? -1 : 1;
    return a.text.localeCompare(b.text);
  });

  const todosByDay = DAYS.map((day) => ({
    day,
    items: sorted.filter((t) => t.day === day.key),
  }));

  function dayShort(dayKey: DayKey) {
    return DAYS.find((d) => d.key === dayKey)?.short ?? dayKey;
  }

  function renderCompactRow(todo: RecurringTodo) {
    const timeLabel =
      todo.startTime &&
      formatTimeRange(todo.startTime, todo.endTime);

    return (
      <li
        key={todo.id}
        className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-background/80 px-3 py-2"
      >
        <span className="w-9 shrink-0 text-xs font-medium text-muted-foreground">
          {dayShort(todo.day)}
        </span>
        <span className="shrink-0 text-sm leading-snug">
          <TaskTagPrefixes tags={todo.tags} separator={false} />
        </span>
        <span className="min-w-0 flex-1 text-sm text-ink">{todo.text}</span>
        {timeLabel ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            {timeLabel}
          </span>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Edit ${todo.text}`}
          disabled={saving}
          onClick={() => startEdit(todo)}
        >
          <Pencil className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Delete ${todo.text}`}
          disabled={saving}
          onClick={() => void handleDelete(todo.id)}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </li>
    );
  }

  function renderEditRow(todo: RecurringTodo) {
    if (!editDraft || editingId !== todo.id) return null;

    return (
      <li
        key={todo.id}
        className="flex flex-wrap items-end gap-2 rounded-xl border border-seafoam/40 bg-background/80 px-3 py-2"
      >
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">Day</span>
          <select
            value={editDraft.day}
            disabled={saving}
            onChange={(e) =>
              setEditDraft((d) =>
                d ? { ...d, day: e.target.value as DayKey } : d,
              )
            }
            className="h-9 rounded-lg border border-input bg-background px-2 text-xs"
            aria-label="Day of week"
          >
            {DAYS.map((d) => (
              <option key={d.key} value={d.key}>
                {d.short}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-[12rem] flex-1 text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">Task</span>
          <Input
            ref={editInputRef}
            value={editDraft.text}
            disabled={saving}
            onChange={(e) => {
              tagChipUndoRef.current = null;
              setEditDraft((d) => (d ? { ...d, text: e.target.value } : d));
            }}
            onKeyDown={(e) => {
              if (
                handleTagChipKey(e, {
                  key: `routine:${todo.id}`,
                  value: editDraft.text,
                  tags: editDraft.tags,
                  undoRef: tagChipUndoRef,
                  onChange: ({ value, tags }) => {
                    setEditDraft((d) =>
                      d ? { ...d, text: value, tags } : d,
                    );
                  },
                })
              ) {
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                cancelEdit();
              }
            }}
            className="bg-background"
            aria-label="Routine text"
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">Start</span>
          <Input
            type="time"
            value={editDraft.startTime}
            disabled={saving}
            onChange={(e) =>
              setEditDraft((d) =>
                d
                  ? { ...d, ...applyStartTimeChange(d, e.target.value) }
                  : d,
              )
            }
            className="w-[7.5rem] bg-background text-xs"
            aria-label="Start time"
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">End</span>
          <Input
            type="time"
            value={editDraft.endTime}
            disabled={saving}
            onChange={(e) =>
              setEditDraft((d) =>
                d ? { ...d, endTime: e.target.value } : d,
              )
            }
            className="w-[7.5rem] bg-background text-xs"
            aria-label="End time"
          />
        </label>
        <div className="pb-0.5">
          <BoxTagPicker
            tags={editDraft.tags}
            onChange={(tags) => {
              tagChipUndoRef.current = null;
              setEditDraft((d) =>
                d ? { ...d, tags: normalizeTaskTags(tags) } : d,
              );
            }}
          />
        </div>
        <Button
          type="button"
          size="sm"
          disabled={saving || !editDraft.text.trim()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void handleSaveEdit(todo)}
          className="bg-seafoam text-white hover:bg-seafoam/90"
        >
          Save
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={saving}
          onMouseDown={(e) => e.preventDefault()}
          onClick={cancelEdit}
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Delete ${todo.text}`}
          disabled={saving}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void handleDelete(todo.id)}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </li>
    );
  }

  function renderTodoRow(todo: RecurringTodo) {
    if (editingId === todo.id) {
      return renderEditRow(todo);
    }
    return renderCompactRow(todo);
  }

  function renderDraftRow(day: DayKey) {
    return (
      <li className="flex flex-wrap items-end gap-2 rounded-xl border border-dashed border-seafoam/40 bg-muted/50 px-3 py-2">
        <label className="min-w-[12rem] flex-1 text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">Task</span>
          <Input
            ref={draftInputRef}
            value={draft.text}
            disabled={saving}
            onChange={(e) => {
              tagChipUndoRef.current = null;
              setDraft((d) => ({ ...d, text: e.target.value }));
            }}
            onKeyDown={(e) => {
              if (
                handleTagChipKey(e, {
                  key: `routine-draft:${day}`,
                  value: draft.text,
                  tags: draft.tags,
                  undoRef: tagChipUndoRef,
                  onChange: ({ value, tags }) => {
                    setDraft((d) => ({ ...d, text: value, tags }));
                  },
                })
              ) {
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                void handleAdd(day);
              }
              if (e.key === "Escape") {
                e.preventDefault();
                cancelDraft();
              }
            }}
            placeholder="e.g. Practice scales"
            className="bg-background/80"
            aria-label="New routine text"
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">Start</span>
          <Input
            type="time"
            value={draft.startTime}
            disabled={saving}
            onChange={(e) =>
              setDraft((d) => applyStartTimeChange(d, e.target.value))
            }
            className="w-[7.5rem] bg-background/80"
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">End</span>
          <Input
            type="time"
            value={draft.endTime}
            disabled={saving}
            onChange={(e) =>
              setDraft((d) => ({ ...d, endTime: e.target.value }))
            }
            className="w-[7.5rem] bg-background/80"
          />
        </label>
        <div className="pb-0.5">
          <BoxTagPicker
            tags={draft.tags}
            onChange={(tags) => {
              tagChipUndoRef.current = null;
              setDraft((d) => ({ ...d, tags: normalizeTaskTags(tags) }));
            }}
          />
        </div>
        <Button
          type="button"
          size="sm"
          disabled={saving || !draft.text.trim()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void handleAdd(day)}
          className="bg-seafoam text-white hover:bg-seafoam/90"
        >
          Add
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={saving}
          onMouseDown={(e) => e.preventDefault()}
          onClick={cancelDraft}
        >
          Cancel
        </Button>
      </li>
    );
  }

  return (
    <section className="animate-rise rounded-2xl border border-border/70 bg-card/65 p-4 backdrop-blur-sm sm:p-5">
      <button
        type="button"
        onClick={() => setSectionOpen((v) => !v)}
        aria-expanded={sectionOpen}
        className="flex w-full items-start gap-2 text-left"
      >
        <ChevronDown
          className={`mt-1 size-5 shrink-0 text-muted-foreground transition-transform ${
            sectionOpen ? "" : "-rotate-90"
          }`}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <h2 className="font-heading text-xl font-semibold text-ink">
            Weekly routines
            {!sectionOpen && todos.length > 0 ? (
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {todos.length}
              </span>
            ) : null}
          </h2>
          {sectionOpen ? (
            <p className="mt-1 max-w-xl text-sm text-muted-foreground">
              Recurring tasks for the week board only — they never show as
              calendar events.
            </p>
          ) : null}
        </div>
      </button>

      {sectionOpen ? (
        <div className="mt-4 space-y-3">
          {todosByDay.map(({ day, items }) => {
            const drafting = draftDay === day.key;
            return (
              <div key={day.key}>
                <div className="mb-2 flex items-center gap-1 px-1">
                  <span className="font-heading text-sm font-semibold text-ink">
                    {day.label}
                  </span>
                  {items.length > 0 ? (
                    <span className="text-xs text-muted-foreground">
                      {items.length}
                    </span>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="ml-auto"
                    disabled={saving}
                    aria-label={`Add routine on ${day.label}`}
                    onClick={() => {
                      if (drafting) cancelDraft();
                      else startDraft(day.key);
                    }}
                  >
                    <Plus className="size-3.5" />
                  </Button>
                </div>
                {items.length > 0 || drafting ? (
                  <ul className="space-y-2">
                    {items.map(renderTodoRow)}
                    {drafting ? renderDraftRow(day.key) : null}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}