"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { BoxTagPicker, TaskTagPrefixes } from "@/components/box-tag-picker";
import { BoxText } from "@/components/box-text";
import { HelperText } from "@/components/helper-text";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import type { BoxTag } from "@/lib/box-tags";
import { normalizeTaskTags } from "@/lib/box-tags";
import {
  REMINDERS_EDIT_KEY,
  clearEditDraft,
  peekEditDraft,
  putEditDraft,
} from "@/lib/edit-draft-cache";
import { visibleTaskText } from "@/lib/task-links";
import {
  handleTagChipKey,
  type TagChipUndoState,
} from "@/lib/tag-chip-key";
import {
  DEFAULT_REMINDERS_GROUP_BY_TAG,
  type RemindersCreatedAtOrder,
  groupRemindersByPrimaryTag,
  loadRemindersGroupByTag,
  sortRemindersByCreatedAt,
  subscribeRemindersGroupByTag,
} from "@/lib/reminders-display";
import {
  Reminder,
  addReminder,
  deleteReminder,
  initRemindersStore,
  isReminderPinnedToday,
  listReminders,
  peekReminders,
  subscribeReminders,
  toggleReminder,
  toggleReminderPinnedToday,
  updateReminder,
} from "@/lib/reminders";
import { initPlansStore } from "@/lib/week-plan";

type RemindersEditPersist = {
  editingId: string | null;
  draft: string;
  editTags: BoxTag[];
  composer: string;
  composerTags: BoxTag[];
};

function ReminderRow({
  reminder,
  pinned,
  editing,
  draft,
  editTags,
  onBeginEdit,
  onDraftChange,
  onTagsChange,
  onCommit,
  onCancel,
  onToggle,
  onTags,
  onText,
  onToggleToday,
  onDelete,
}: {
  reminder: Reminder;
  pinned: boolean;
  editing: boolean;
  draft: string;
  editTags: BoxTag[];
  onBeginEdit: () => void;
  onDraftChange: (text: string) => void;
  onTagsChange: (tags: BoxTag[]) => void;
  onCommit: () => void;
  onCancel: () => void;
  onToggle: () => void;
  onTags: (tags: BoxTag[]) => void;
  onText: (text: string) => void;
  onToggleToday: () => void;
  onDelete: () => void;
}) {
  const tagChipUndoRef = useRef<TagChipUndoState | null>(null);
  const [selectedTagIndex, setSelectedTagIndex] = useState<number | null>(null);

  return (
    <li className="group flex min-w-0 items-start gap-2 rounded-lg px-1 py-1.5">
      <Checkbox
        checked={reminder.done}
        onCheckedChange={onToggle}
        className="mt-0.5"
        aria-label={`Mark ${visibleTaskText(reminder.text) || "reminder"} complete`}
      />
      {editing ? (
        <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-1.5 gap-y-1">
          {editTags.length > 0 && (
            <span className="shrink-0 pt-1 text-sm leading-snug">
              <TaskTagPrefixes
                tags={editTags}
                separator={false}
                selectedTagIndex={selectedTagIndex}
                onTagClick={(_id, index) =>
                  setSelectedTagIndex((cur) => (cur === index ? null : index))
                }
              />
            </span>
          )}
          <Textarea
            autoFocus
            rows={1}
            value={draft}
            onChange={(e) => {
              tagChipUndoRef.current = null;
              setSelectedTagIndex(null);
              onDraftChange(e.target.value);
            }}
            onKeyDown={(e) => {
              if (
                handleTagChipKey(e, {
                  key: `edit:${reminder.id}`,
                  value: draft,
                  tags: editTags,
                  undoRef: tagChipUndoRef,
                  selectedTagIndex,
                  onSelectTag: setSelectedTagIndex,
                  onChange: ({ value, tags }) => {
                    onDraftChange(value);
                    onTagsChange(tags);
                  },
                })
              ) {
                return;
              }
              if (e.key === "Enter" && e.shiftKey) return;
              if (e.key === "Enter") {
                e.preventDefault();
                onCommit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onCancel();
              }
            }}
            className="min-h-7 max-h-48 min-w-0 flex-1 basis-28 resize-none bg-background/90 py-1 text-sm leading-snug"
            aria-label="Edit reminder"
          />
          <BoxTagPicker
            tags={editTags}
            onChange={(tags) => {
              tagChipUndoRef.current = null;
              setSelectedTagIndex(null);
              onTagsChange(tags);
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onCancel}
          >
            Cancel
          </Button>
        </div>
      ) : (
        <>
          <div
            role="button"
            tabIndex={0}
            onClick={(event) => {
              const target = event.target;
              if (target instanceof Element && target.closest("a")) return;
              onBeginEdit();
            }}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return;
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              onBeginEdit();
            }}
            className={`min-w-0 flex-1 cursor-text break-words whitespace-pre-wrap rounded-sm text-left text-sm leading-snug outline-none hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring/50 ${
              reminder.done ? "line-through" : ""
            }`}
          >
            <TaskTagPrefixes
              tags={reminder.tags}
              dimmed={reminder.done}
              separator={Boolean(reminder.text)}
            />
            <BoxText
              text={reminder.text}
              dimmed={reminder.done}
              onChange={onText}
            />
          </div>
          <BoxTagPicker tags={reminder.tags} onChange={onTags} />
        </>
      )}
      {!reminder.done && (
        <Button
          type="button"
          variant={pinned ? "secondary" : "outline"}
          size="xs"
          onClick={onToggleToday}
          aria-pressed={pinned}
          className="mt-0.5 shrink-0"
        >
          {pinned ? "On today" : "Add to today"}
        </Button>
      )}
      <button
        type="button"
        onClick={onDelete}
        title="Delete reminder"
        aria-label={`Delete ${visibleTaskText(reminder.text) || "reminder"}`}
        className="mt-0.5 rounded p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
      >
        <Trash2 className="size-3.5" aria-hidden />
      </button>
    </li>
  );
}

export function RemindersPanel() {
  const cached = peekEditDraft<RemindersEditPersist>(REMINDERS_EDIT_KEY);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [ready, setReady] = useState(false);
  const [draft, setDraft] = useState(cached?.composer ?? "");
  const [draftTags, setDraftTags] = useState<BoxTag[]>(
    cached?.composerTags ?? [],
  );
  const [editingId, setEditingId] = useState<string | null>(
    cached?.editingId ?? null,
  );
  const [editDraft, setEditDraft] = useState(cached?.draft ?? "");
  const [editTags, setEditTags] = useState<BoxTag[]>(cached?.editTags ?? []);
  const [pinTick, setPinTick] = useState(0);
  const [createdAtOrder, setCreatedAtOrder] =
    useState<RemindersCreatedAtOrder>("newest");
  const [groupByTag, setGroupByTag] = useState(DEFAULT_REMINDERS_GROUP_BY_TAG);
  const tagChipUndoRef = useRef<TagChipUndoState | null>(null);
  const [composerTagIndex, setComposerTagIndex] = useState<number | null>(null);

  useEffect(() => {
    const hasComposer = draft.trim().length > 0 || draftTags.length > 0;
    if (!editingId && !hasComposer) {
      clearEditDraft(REMINDERS_EDIT_KEY);
      return;
    }
    putEditDraft<RemindersEditPersist>(REMINDERS_EDIT_KEY, {
      editingId,
      draft: editDraft,
      editTags,
      composer: draft,
      composerTags: draftTags,
    });
  }, [editingId, editDraft, editTags, draft, draftTags]);

  useEffect(() => {
    let cancelled = false;
    void loadRemindersGroupByTag().then((value) => {
      if (!cancelled) setGroupByTag(value);
    });
    const unsubGroup = subscribeRemindersGroupByTag((value) => {
      if (!cancelled) setGroupByTag(value);
    });
    return () => {
      cancelled = true;
      unsubGroup();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await initPlansStore();
      await initRemindersStore();
      if (cancelled) return;
      setReminders(await listReminders());
      setReady(true);
    })();
    const unsub = subscribeReminders(() => {
      if (!cancelled) {
        setReminders(peekReminders());
        setPinTick((n) => n + 1);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  function beginEdit(reminder: Reminder) {
    tagChipUndoRef.current = null;
    setEditingId(reminder.id);
    setEditDraft(reminder.text);
    setEditTags(reminder.tags);
  }

  function cancelEdit() {
    tagChipUndoRef.current = null;
    setEditingId(null);
    setEditDraft("");
    setEditTags([]);
  }

  function commitEdit(reminder: Reminder) {
    const nextText = editDraft.trim();
    const nextTags = normalizeTaskTags(editTags);
    cancelEdit();
    if (nextText !== reminder.text) {
      void updateReminder(reminder.id, { text: nextText || reminder.text });
    }
    const tagsChanged =
      nextTags.length !== reminder.tags.length ||
      nextTags.some((t, i) => t !== reminder.tags[i]);
    if (tagsChanged) void updateReminder(reminder.id, { tags: nextTags });
  }

  async function onAdd() {
    const text = draft.trim();
    const tags = normalizeTaskTags(draftTags);
    if (!text && tags.length === 0) return;
    await addReminder({ text, tags });
    tagChipUndoRef.current = null;
    setDraft("");
    setDraftTags([]);
  }

  if (!ready) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6">
        <div className="h-40 animate-pulse rounded-2xl bg-secondary/50" />
      </div>
    );
  }

  const active = sortRemindersByCreatedAt(
    reminders.filter((r) => !r.done),
    createdAtOrder,
  );
  const completed = sortRemindersByCreatedAt(
    reminders.filter((r) => r.done),
    createdAtOrder,
  );
  const activeTagGroups = groupByTag
    ? groupRemindersByPrimaryTag(active, createdAtOrder)
    : null;
  // pinTick forces re-check after pin/unpin
  void pinTick;

  const listClassName =
    "divide-y divide-border/50 rounded-xl border border-border/70 bg-muted/50 px-2 py-1 backdrop-blur-sm";

  function renderRow(reminder: Reminder) {
    return (
      <ReminderRow
        key={reminder.id}
        reminder={reminder}
        pinned={isReminderPinnedToday(reminder.id)}
        editing={editingId === reminder.id}
        draft={editDraft}
        editTags={editTags}
        onBeginEdit={() => beginEdit(reminder)}
        onDraftChange={setEditDraft}
        onTagsChange={setEditTags}
        onCommit={() => commitEdit(reminder)}
        onCancel={cancelEdit}
        onToggle={() => void toggleReminder(reminder.id)}
        onTags={(tags) => void updateReminder(reminder.id, { tags })}
        onText={(text) => void updateReminder(reminder.id, { text })}
        onToggleToday={() => {
          void toggleReminderPinnedToday(reminder.id).then(() =>
            setPinTick((n) => n + 1),
          );
        }}
        onDelete={() => void deleteReminder(reminder.id)}
      />
    );
  }

  function renderActiveList() {
    if (activeTagGroups) {
      return (
        <div className="space-y-3">
          {activeTagGroups.map((group) => (
            <details key={group.sortKey} className="group" open>
              <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-muted-foreground hover:bg-secondary/30 hover:text-ink [&::-webkit-details-marker]:hidden">
                <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" />
                {group.label}
                <span className="text-xs font-normal tabular-nums">
                  ({group.items.length})
                </span>
              </summary>
              <ul className={`mt-1 ${listClassName}`}>
                {group.items.map(renderRow)}
              </ul>
            </details>
          ))}
        </div>
      );
    }
    return <ul className={listClassName}>{active.map(renderRow)}</ul>;
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6 sm:py-10">
      <div className="mb-6">
        <p className="mb-2 text-sm font-medium tracking-wide text-seafoam uppercase">
          Checklist
        </p>
        <h1 className="font-heading text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          Reminders
        </h1>
        <HelperText className="mt-1 text-sm text-muted-foreground">
          Simple checkboxes. Pin any reminder onto today&apos;s board as a
          linked box.
        </HelperText>
        <div className="mt-4 h-px w-full origin-left bg-gradient-to-r from-seafoam via-glow/70 to-transparent animate-draw-line" />
      </div>

      <div className="mb-4 flex min-w-0 flex-wrap items-center gap-2">
        {draftTags.length > 0 && (
          <span className="hidden shrink-0 text-sm leading-snug sm:inline">
            <TaskTagPrefixes
              tags={draftTags}
              separator={false}
              selectedTagIndex={composerTagIndex}
              onTagClick={(_id, index) =>
                setComposerTagIndex((cur) => (cur === index ? null : index))
              }
            />
          </span>
        )}
        <Textarea
          rows={1}
          value={draft}
          onChange={(e) => {
            tagChipUndoRef.current = null;
            setComposerTagIndex(null);
            setDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (
              handleTagChipKey(e, {
                key: "draft",
                value: draft,
                tags: draftTags,
                undoRef: tagChipUndoRef,
                selectedTagIndex: composerTagIndex,
                onSelectTag: setComposerTagIndex,
                onChange: ({ value, tags }) => {
                  setDraft(value);
                  setDraftTags(tags);
                },
              })
            ) {
              return;
            }
            if (e.key === "Enter" && e.shiftKey) return;
            if (e.key === "Enter") {
              e.preventDefault();
              void onAdd();
            }
          }}
          placeholder="New reminder…"
          aria-label="New reminder"
          title="Enter adds; Shift+Enter for a new line"
          className="min-h-9 max-h-48 min-w-0 flex-1 basis-40 resize-none bg-background/90 py-1.5 text-sm leading-snug"
        />
        <BoxTagPicker
          tags={draftTags}
          onChange={(tags) => {
            tagChipUndoRef.current = null;
            setComposerTagIndex(null);
            setDraftTags(tags);
          }}
          align="right"
        />
        <Button
          type="button"
          size="icon"
          onClick={() => void onAdd()}
          aria-label="Add reminder"
          disabled={!draft.trim() && draftTags.length === 0}
        >
          <Plus className="size-4" />
        </Button>
      </div>

      {active.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Sort</span>
          <div
            className="flex rounded-lg border border-border/70 bg-card/70 p-0.5"
            role="group"
            aria-label="Sort reminders by date created"
          >
            {(
              [
                { id: "newest" as const, label: "Newest" },
                { id: "oldest" as const, label: "Oldest" },
              ] as const
            ).map((option) => {
              const selected = createdAtOrder === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setCreatedAtOrder(option.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    selected
                      ? "bg-ink text-primary-foreground"
                      : "text-muted-foreground hover:text-ink"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {active.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border/70 px-4 py-8 text-center text-sm text-muted-foreground">
          No open reminders. Add one above.
        </p>
      ) : (
        renderActiveList()
      )}

      {completed.length > 0 && (
        <details className="mt-6 group">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-muted-foreground hover:text-ink [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
            Completed ({completed.length})
          </summary>
          <ul className="mt-2 divide-y divide-border/40 rounded-xl border border-border/50 bg-muted/30 px-2 py-1">
            {completed.map(renderRow)}
          </ul>
        </details>
      )}
    </div>
  );
}
