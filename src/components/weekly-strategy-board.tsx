"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type SetStateAction,
} from "react";
import { flushSync } from "react-dom";
import {
  Plus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  ExternalLink,
  Move,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { BoardLocalInput } from "@/components/board-local-input";
import { BoxTagPicker, TaskTagPrefixes } from "@/components/box-tag-picker";
import { BoxContextMenu, DismissBoxMenu } from "@/components/box-context-menu";
import {
  DropIndicator,
  ReorderRow,
  reorderIds,
} from "@/components/reorder-list";
import {
  DayTimingSummary,
  TaskEstimateInput,
} from "@/components/day-timing";
import { BoxText } from "@/components/box-text";
import { HelperText } from "@/components/helper-text";
import { openLinkPopover } from "@/components/link-url-popover";
import {
  SprintPicker,
  SprintStartButton,
  SprintTimerPanel,
  type SprintCandidate,
} from "@/components/sprint-timer";
import { SubBoxList, SubBoxToggle } from "@/components/sub-box-list";
import { handleTaskLinkKey } from "@/components/task-link-key";
import {
  clearSprintSession,
  readSprintSession,
  syncSprintSplitsWithBoard,
  writeSprintSession,
  type SprintSplit,
} from "@/lib/sprint";
import {
  BoxTag,
  compareBoardBoxes,
  migrateTaskTags,
  normalizeTaskTags,
  taskBodyText,
} from "@/lib/box-tags";
import {
  DEFAULT_BOARD_COMPLETED_DISPLAY,
  loadBoardCompletedDisplay,
  subscribeBoardCompletedDisplay,
  type BoardCompletedDisplay,
} from "@/lib/board-completed-display";
import { handleTagChipKey } from "@/lib/tag-chip-key";
import { DATA_SYNC_EVENT } from "@/lib/tag-data-sync";
import type { TagChipUndoState } from "@/lib/tag-chip-key";
import { handleDurationChipKey } from "@/lib/duration-chip-key";
import type { DurationChipUndoState } from "@/lib/duration-chip-key";
import { handleTimeChipKey } from "@/lib/time-chip-key";
import type { TimeChipUndoState } from "@/lib/time-chip-key";
import {
  firstTaskHref,
  linkFieldPrefill,
  linkUnlinkedText,
  parseTaskLinks,
  visibleTaskText,
} from "@/lib/task-links";
import {
  normalizeSubBoxMap,
  subBoxEstimateSum,
  subBoxRemainingEstimateSum,
  type SubBox,
} from "@/lib/sub-boxes";
import {
  detachBoardDuration,
  detachBoardTime,
  formatDuration,
  formatTimeRange,
  parseClockTime,
  type BoardTimeRange,
  type DayTimingTask,
} from "@/lib/task-time";
import {
  BOARD_EDIT_KEY,
  SUBBOX_EDIT_KEY,
  clearEditDraft,
  peekEditDraft,
  putEditDraft,
} from "@/lib/edit-draft-cache";
import {
  DAYS,
  CarriedBoxRef,
  DayKey,
  DayMeta,
  TaskItem,
  WeekPlan,
  cachePlan,
  createId,
  cs234EstimateKey,
  emptyDayMeta,
  formatWeekLabel,
  formatWeekOf,
  initPlansStore,
  loadPlan,
  peekPlan,
  savePlan,
  shiftWeek,
  startOfWeek,
} from "@/lib/week-plan";
import {
  buildWeekPlan,
  isLegacyAcademicDayTask,
} from "@/lib/strategy-data";
import {
  DueEvent,
  DueEventInstance,
  EventBoardBox,
  boardBoxDate,
  calendarHrefForEvent,
  dueCourseColor,
  eventsForWeek,
  initDueEventsStore,
  listDueEvents,
  overlayBoxesForWeek,
  peekBoxDone,
  deleteDueEvent,
  excludeEventOccurrence,
  peekDueEvents,
  saveDueEvent,
  saveDueEventOccurrenceOverride,
  subscribeDueEvents,
  todayDateString,
  toggleEventBox,
} from "@/lib/due-events";
import {
  RecurringTodo,
  RecurringTodoBox,
  initRecurringTodosStore,
  listRecurringTodos,
  overlayRecurringTodosForWeek,
  peekRecurringTodos,
  saveRecurringTodoWeekOverride,
  skippedRecurringOverlaysForWeek,
  subscribeRecurringTodos,
  toggleRecurringTodo,
} from "@/lib/recurring-todos";
import {
  overlayStudySessionsForWeek,
  type StudyBoardBox,
} from "@/lib/study-planner/board-overlay";
import {
  peekResourceSubboxes,
  peekStudyPlans,
  reorderDaySessionsSync,
  studyPlannerApi,
  subscribeStudyPlanner,
} from "@/lib/study-planner/client-api";
import {
  mergeOrderedIdsIntoSlots,
  sessionIdsFromStudyBoxes,
} from "@/lib/study-planner/study-board-order";
import { matchSessionToSubResource } from "@/lib/study-planner/schedule-edit";
import {
  findPlanResource,
  subBoxesForDay,
  subBoxesFromSubResources,
} from "@/lib/study-planner/sub-resource-boxes";
import type { Plan as StudyPlan } from "@/lib/study-planner/types";
import {
  Reminder,
  ReminderBoardBox,
  initRemindersStore,
  listReminders,
  normalizePinnedReminders,
  peekReminders,
  reminderBoxesForDay,
  reminderEstimateKey,
  subscribeReminders,
  toggleReminder,
  updateReminder,
} from "@/lib/reminders";
import { WeeklyRoutinesPanel } from "@/components/weekly-routines-panel";
import {
  hasPersonalFeatures,
  useHasPersonalFeatures,
} from "@/lib/personal-access";
import {
  personalCsBoardPrefix,
  personalFocusFallback,
  personalWeekEyebrow,
} from "@/lib/personal/labels";
import {
  CS234_WEEKS,
  Cs234ChecklistItem,
  csWeekNumberForBoardWeek,
  dueNoteForWeek,
  initCs234ChecklistStore,
  isCsItemOptionalInWeek,
  isLegacyCs234DayTask,
  listCs234Items,
  peekCs234Items,
  lectureContentForWeek,
  problemSolvingForWeek,
  subscribeCs234,
  toggleCs234Item,
} from "@/lib/cs234-checklist";

const TERM_BOARD_START = CS234_WEEKS[0]?.boardWeekOf ?? "2026-09-07";

function csBoardTags(
  item: Cs234ChecklistItem,
  csWeek: number | null,
): BoxTag[] {
  if (csWeek != null && isCsItemOptionalInWeek(item, csWeek)) {
    return ["cs234", "optional"];
  }
  return ["cs234"];
}

type LoadState = "loading" | "ready" | "error";

function emptyDraftTags(): Record<DayKey, BoxTag[]> {
  return {
    monday: [],
    tuesday: [],
    wednesday: [],
    thursday: [],
    friday: [],
    saturday: [],
    sunday: [],
  };
}

function emptyDraftTimes(): Record<DayKey, BoardTimeRange | null> {
  return {
    monday: null,
    tuesday: null,
    wednesday: null,
    thursday: null,
    friday: null,
    saturday: null,
    sunday: null,
  };
}

function emptyDraftEstimates(): Record<DayKey, number | null> {
  return {
    monday: null,
    tuesday: null,
    wednesday: null,
    thursday: null,
    friday: null,
    saturday: null,
    sunday: null,
  };
}

type EditingTaskState = {
  day: DayKey;
  id: string;
  value: string;
  tags: BoxTag[];
  source: "task" | "routine";
  todoId?: string;
  sourceWeekOf?: string;
  sourceDay?: DayKey;
  time: BoardTimeRange | null;
  /** Draft duration until Enter; not written until commit. */
  estimateMinutes: number | null;
};

type BoardEditPersist = {
  drafts: Record<DayKey, string>;
  draftTags: Record<DayKey, BoxTag[]>;
  draftTimes: Record<DayKey, BoardTimeRange | null>;
  draftEstimates: Record<DayKey, number | null>;
  editingTask: EditingTaskState | null;
};

function timeFromClock(
  startTime?: string,
  endTime?: string,
): BoardTimeRange | null {
  if (!startTime) return null;
  return endTime ? { startTime, endTime } : { startTime };
}

function clockFields(time: BoardTimeRange): {
  startTime: string;
  endTime?: string;
} {
  return time.endTime
    ? { startTime: time.startTime, endTime: time.endTime }
    : { startTime: time.startTime };
}

/** Prefer a range still typed in the text; otherwise keep the space-converted chip. */
function resolveBoxTime(
  text: string,
  chip: BoardTimeRange | null,
): { text: string; time: BoardTimeRange | null } {
  const detached = detachBoardTime(text);
  if (detached.time) return { text: detached.text, time: detached.time };
  return { text: text.trim(), time: chip };
}

/** Prefer a `[duration]` still typed in the text; otherwise keep the space-converted chip. */
function resolveBoxDuration(
  text: string,
  chip: number | null,
): { text: string; estimateMinutes: number | null } {
  const detached = detachBoardDuration(text);
  if (detached.estimateMinutes) {
    return {
      text: detached.text,
      estimateMinutes: detached.estimateMinutes,
    };
  }
  return { text: text.trim(), estimateMinutes: chip };
}

function EditingTimeChip({
  time,
  onEdit,
}: {
  time: BoardTimeRange | null;
  onEdit: () => void;
}) {
  if (!time) return null;
  const label = formatTimeRange(time.startTime, time.endTime);
  if (!label) return null;
  return (
    <button
      type="button"
      title="Edit time"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onEdit}
      className="shrink-0 pt-1 text-xs text-muted-foreground hover:text-foreground"
    >
      ({label})
    </button>
  );
}

function isMealRelatedTask(text: string): boolean {
  return /\b(meals?|dinner|brunch|lunch)\b/i.test(text);
}

/** Matches day-task Remove width so overlay `time` controls share one column. */
function RemoveSlotSpacer() {
  return (
    <span className="invisible text-xs select-none" aria-hidden>
      Remove
    </span>
  );
}

type OverlayRef = { text: string; tags: BoxTag[] };

function isDuplicateOfOverlay(task: TaskItem, overlays: OverlayRef[]): boolean {
  const body = taskBodyText(task).trim().toLowerCase();
  if (!body) return false;
  const taskTags = new Set(
    normalizeTaskTags(task.tags).filter((t) => t !== "optional"),
  );
  return overlays.some((o) => {
    if (o.text.trim().toLowerCase() !== body) return false;
    const oTags = normalizeTaskTags(o.tags).filter((t) => t !== "optional");
    if (oTags.length === 0 && taskTags.size === 0) return true;
    return oTags.some((t) => taskTags.has(t));
  });
}

type CarryPointer = {
  sourceWeekOf: string;
  sourceDay: DayKey;
};

type DayBoardRow =
  | { kind: "event"; item: EventBoardBox; index: number; carry?: CarryPointer }
  | { kind: "cs"; item: Cs234ChecklistItem; index: number; carry?: CarryPointer }
  | {
      kind: "routine";
      item: RecurringTodoBox;
      index: number;
      carry?: CarryPointer;
    }
  | {
      kind: "reminder";
      item: ReminderBoardBox;
      index: number;
      carry?: CarryPointer;
    }
  | { kind: "study"; item: StudyBoardBox; index: number; carry?: CarryPointer }
  | { kind: "task"; item: TaskItem; index: number; carry?: CarryPointer };

function boardRowId(row: DayBoardRow): string {
  switch (row.kind) {
    case "event":
      return row.item.id;
    case "cs":
      return cs234EstimateKey(row.item.id);
    case "routine":
      return row.item.id;
    case "reminder":
      return row.item.id;
    case "study":
      return row.item.id;
    case "task":
      return row.item.id;
  }
}

function canLinkBoardRow(row: DayBoardRow): boolean {
  return row.kind === "task" || row.kind === "routine" || row.kind === "reminder";
}

/**
 * Sub-box expand state: true/false is a user override; missing means
 * open while any sub is incomplete, collapsed when all are done.
 */
function isSubBoxListOpen(
  rowId: string,
  subs: SubBox[],
  openSubs: Record<string, boolean>,
): boolean {
  if (subs.length === 0) return false;
  const flag = openSubs[rowId];
  if (flag === true) return true;
  if (flag === false) return false;
  return subs.some((sub) => !sub.done);
}

/** Box body element, skipping sub-box text nested in the same row. */
function boxTextAnchor(root: HTMLElement | null): HTMLElement | null {
  if (!root) return null;
  for (const node of root.querySelectorAll("[data-box-text]")) {
    if (!(node instanceof HTMLElement)) continue;
    if (node.closest('[aria-label="Sub-boxes"]')) continue;
    return node;
  }
  return null;
}

/** Text nodes in the box that are not already inside a link. */
function unlinkedTextRanges(root: HTMLElement): Range[] {
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const parent = node.parentElement;
    if (parent && !parent.closest("a") && node.textContent) {
      const range = document.createRange();
      range.selectNodeContents(node);
      ranges.push(range);
    }
    node = walker.nextNode();
  }
  return ranges;
}

function boardRowLabel(row: DayBoardRow): string {
  switch (row.kind) {
    case "event":
      return row.item.text;
    case "cs":
      return row.item.label;
    case "routine":
      return row.item.text;
    case "reminder":
      return row.item.text;
    case "study":
      return row.item.text;
    case "task":
      return taskBodyText(row.item);
  }
}

function boxActionState(row: DayBoardRow): {
  canTime: boolean;
  canTags: boolean;
  time: BoardTimeRange | null;
  tags: BoxTag[];
  scopeNote?: string;
} {
  if (row.kind === "task") {
    return {
      canTime: true,
      canTags: true,
      time: timeFromClock(row.item.startTime, row.item.endTime),
      tags: normalizeTaskTags(row.item.tags),
    };
  }
  if (row.kind === "routine") {
    return {
      canTime: true,
      canTags: true,
      time: timeFromClock(row.item.startTime, row.item.endTime),
      tags: normalizeTaskTags(row.item.tags),
    };
  }
  if (row.kind === "reminder") {
    return {
      canTime: false,
      canTags: true,
      time: null,
      tags: normalizeTaskTags(row.item.tags),
    };
  }
  if (row.kind === "event") {
    const appear = row.item.sourceRuleId === "appear";
    return {
      canTime: true,
      canTags: !appear,
      time: timeFromClock(row.item.startTime, row.item.endTime),
      tags: normalizeTaskTags(row.item.tags),
      scopeNote: appear
        ? "Time edits apply to this occurrence only."
        : "Saves on the calendar box for every week.",
    };
  }
  if (row.kind === "study") {
    return {
      canTime: false,
      canTags: false,
      time: null,
      tags: normalizeTaskTags(row.item.tags),
      scopeNote: "Linked to Study Planner — check off updates both places.",
    };
  }
  return { canTime: false, canTags: false, time: null, tags: [] };
}

function rowSortKey(
  row: DayBoardRow,
  csWeek: number | null = null,
): {
  done: boolean;
  tags: BoxTag[];
  text: string;
  index: number;
  startMinutes: number | null;
} {
  switch (row.kind) {
    case "event":
      return {
        done: row.item.done,
        tags: row.item.tags,
        text: row.item.text,
        index: row.index,
        startMinutes: row.item.startTime
          ? parseClockTime(row.item.startTime)
          : null,
      };
    case "cs":
      return {
        done: row.item.done,
        tags: csBoardTags(row.item, csWeek),
        text: row.item.label,
        index: row.index,
        startMinutes: null,
      };
    case "routine":
      return {
        done: row.item.done,
        tags: row.item.tags,
        text: row.item.text,
        index: row.index,
        startMinutes: row.item.startTime
          ? parseClockTime(row.item.startTime)
          : null,
      };
    case "reminder":
      return {
        done: row.item.done,
        tags: normalizeTaskTags(row.item.tags),
        text: row.item.text,
        index: row.index,
        startMinutes: null,
      };
    case "study":
      return {
        done: row.item.done,
        tags: normalizeTaskTags(row.item.tags),
        text: row.item.text,
        index: row.index,
        startMinutes: null,
      };
    case "task":
      return {
        done: row.item.done,
        tags: normalizeTaskTags(row.item.tags),
        text: taskBodyText(row.item),
        index: row.index,
        startMinutes: row.item.startTime
          ? parseClockTime(row.item.startTime)
          : null,
      };
  }
}

function formatMissedDateLabel(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function dayKeyForDate(date: string): DayKey {
  const jsDay = new Date(`${date}T12:00:00`).getDay();
  const idx = jsDay === 0 ? 6 : jsDay - 1;
  return DAYS[idx]!.key;
}

function carryFromNote(row: DayBoardRow): ReactNode {
  if (!row.carry) return null;
  const date = boardBoxDate(row.carry.sourceWeekOf, row.carry.sourceDay);
  return (
    <span className="ml-1.5 text-xs text-muted-foreground">
      (from {formatMissedDateLabel(date)})
    </span>
  );
}

const CARRY_KINDS = new Set<CarriedBoxRef["kind"]>([
  "event",
  "cs",
  "routine",
  "task",
  "study",
]);

function normalizeCarriedBoxes(
  raw: WeekPlan["carriedBoxes"],
): WeekPlan["carriedBoxes"] {
  if (!raw || typeof raw !== "object") return undefined;
  const next: NonNullable<WeekPlan["carriedBoxes"]> = {};
  for (const day of DAYS) {
    const list = raw[day.key];
    if (!Array.isArray(list)) continue;
    const refs: CarriedBoxRef[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const ref = item as CarriedBoxRef;
      if (!CARRY_KINDS.has(ref.kind)) continue;
      if (typeof ref.sourceWeekOf !== "string" || !ref.sourceWeekOf) continue;
      if (!DAYS.some((d) => d.key === ref.sourceDay)) continue;
      if (typeof ref.id !== "string" || !ref.id) continue;
      refs.push({
        kind: ref.kind,
        sourceWeekOf: ref.sourceWeekOf,
        sourceDay: ref.sourceDay,
        id: ref.id,
      });
    }
    if (refs.length > 0) next[day.key] = refs;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

function isOptionalBoardRow(
  row: DayBoardRow,
  csWeek: number | null = null,
): boolean {
  return rowSortKey(row, csWeek).tags.includes("optional");
}

/** Keep remembered ids; insert new boxes where default sort places them. */
function applyDayBoxOrder(
  rows: DayBoardRow[],
  order: readonly string[] | undefined,
): DayBoardRow[] {
  if (!order?.length) return rows;
  const byId = new Map(rows.map((row) => [boardRowId(row), row]));
  const result: DayBoardRow[] = [];
  const used = new Set<string>();
  for (const id of order) {
    const row = byId.get(id);
    if (!row || used.has(id)) continue;
    result.push(row);
    used.add(id);
  }
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const id = boardRowId(row);
    if (used.has(id)) continue;
    let insertAt = result.length;
    for (let j = i - 1; j >= 0; j--) {
      const prevId = boardRowId(rows[j]);
      const pos = result.findIndex((r) => boardRowId(r) === prevId);
      if (pos >= 0) {
        insertAt = pos + 1;
        break;
      }
      if (j === 0) insertAt = 0;
    }
    if (i === 0) insertAt = 0;
    result.splice(insertAt, 0, row);
    used.add(id);
  }
  return result;
}

/**
 * Study Planner schedule order wins among study boxes. Non-study rows (and
 * study slots among them) stay put; only which study box fills each slot
 * follows the schedule / overlay order.
 */
function applyStudyScheduleOrder(
  rows: DayBoardRow[],
  studyOrderedIds: readonly string[],
): DayBoardRow[] {
  if (!studyOrderedIds.length) return rows;
  const ids = rows.map(boardRowId);
  const nextIds = mergeOrderedIdsIntoSlots(ids, studyOrderedIds);
  if (nextIds.length === ids.length && nextIds.every((id, i) => id === ids[i])) {
    return rows;
  }
  const byId = new Map(rows.map((row) => [boardRowId(row), row]));
  return nextIds
    .map((id) => byId.get(id))
    .filter((row): row is DayBoardRow => Boolean(row));
}

function normalizeDayBoxOrder(
  raw: WeekPlan["dayBoxOrder"],
): WeekPlan["dayBoxOrder"] {
  if (!raw || typeof raw !== "object") return undefined;
  const next: Partial<Record<DayKey, string[]>> = {};
  for (const day of DAYS) {
    const list = raw[day.key];
    if (!Array.isArray(list)) continue;
    const ids = list.filter(
      (id): id is string => typeof id === "string" && id.length > 0,
    );
    if (ids.length > 0) next[day.key] = ids;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

type BoardRowLiProps = {
  rowId: string;
  label: string;
  isMoving: boolean;
  dragTaskId: string | null;
  dragHeight: number;
  dropIndicator: DropIndicator | null;
  orderedIds: string[];
  setDragTaskId: (id: string | null) => void;
  setDragHeight: (height: number) => void;
  setDropIndicator: Dispatch<SetStateAction<DropIndicator | null>>;
  onReorder: (fromId: string, toId: string, edge: "before" | "after") => void;
  onContextMenu?: (event: ReactMouseEvent<HTMLLIElement>) => void;
  /** Optional block rendered before this row (e.g. Completed heading). */
  header?: ReactNode;
  leading?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
};

function BoardRowLi({
  rowId,
  label,
  isMoving,
  dragTaskId,
  dragHeight,
  dropIndicator,
  orderedIds,
  setDragTaskId,
  setDragHeight,
  setDropIndicator,
  onReorder,
  onContextMenu,
  header,
  leading,
  footer,
  children,
}: BoardRowLiProps) {
  return (
    <>
      {header}
      <ReorderRow
        rowId={rowId}
        label={label}
        isMoving={isMoving}
        dragId={dragTaskId}
        dragHeight={dragHeight}
        dropIndicator={dropIndicator}
        orderedIds={orderedIds}
        setDragId={setDragTaskId}
        setDragHeight={setDragHeight}
        setDropIndicator={setDropIndicator}
        onReorder={onReorder}
        onContextMenu={onContextMenu}
        className="rounded-lg px-1 py-0.5 group"
        draggingClassName="rounded-lg border-2 border-ink/70 bg-transparent px-1 py-0.5 opacity-35 group"
      >
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-start gap-2">
            {leading}
            {children}
          </div>
          {footer}
        </div>
      </ReorderRow>
    </>
  );
}

function normalizeOverlayEstimates(
  raw: WeekPlan["overlayEstimates"],
): Record<string, number> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const next: Record<string, number> = {};
  for (const [id, mins] of Object.entries(raw)) {
    if (typeof mins === "number" && Number.isFinite(mins) && mins > 0) {
      next[id] = Math.round(mins);
    }
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

function normalizePlan(plan: WeekPlan): WeekPlan {
  const days = { ...plan.days };
  for (const day of DAYS) {
    days[day.key] = (days[day.key] ?? [])
      .filter((t) => !isMealRelatedTask(t.text))
      .map(migrateTaskTags);
  }
  const baseMeta = plan.dayMeta ?? emptyDayMeta();
  const dayMeta = { ...emptyDayMeta(), ...baseMeta } as Record<DayKey, DayMeta>;
  for (const day of DAYS) {
    dayMeta[day.key] = {
      title: "",
      fixedStart: dayMeta[day.key]?.fixedStart,
      breakMinutes: dayMeta[day.key]?.breakMinutes,
    };
  }
  const overlayEstimates = normalizeOverlayEstimates(plan.overlayEstimates);
  const dayBoxOrder = normalizeDayBoxOrder(plan.dayBoxOrder);
  const carriedBoxes = normalizeCarriedBoxes(plan.carriedBoxes);
  const pinnedReminders = normalizePinnedReminders(plan.pinnedReminders);
  const subboxes = normalizeSubBoxMap(plan.subboxes);
  // Drop legacy week-type fields from older saved plans.
  const {
    weekType: _weekType,
    jobHoursHint: _jobHoursHint,
    ...rest
  } = plan as WeekPlan & {
    weekType?: string;
    jobHoursHint?: string;
  };
  return {
    ...rest,
    tags: rest.tags ?? [],
    flexNotes: rest.flexNotes ?? [],
    focus:
      rest.focus ??
      (hasPersonalFeatures() ? personalFocusFallback() : ""),
    days,
    dayMeta,
    overlayEstimates,
    dayBoxOrder,
    carriedBoxes,
    pinnedReminders,
    subboxes,
  };
}

export function WeeklyStrategyBoard() {
  const personal = useHasPersonalFeatures();
  const [plan, setPlan] = useState<WeekPlan | null>(null);
  const [dueEvents, setDueEvents] = useState<DueEvent[]>([]);
  const [boxDone, setBoxDone] = useState<Record<string, boolean>>({});
  const [recurringTodos, setRecurringTodos] = useState<RecurringTodo[]>([]);
  const [routineTick, setRoutineTick] = useState(0);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [cs234Items, setCs234Items] = useState<Cs234ChecklistItem[]>([]);
  const [studyPlans, setStudyPlans] = useState<StudyPlan[]>([]);
  const [studyTick, setStudyTick] = useState(0);
  /** Bumped when a past-week plan is edited from Missed so that list re-reads storage. */
  const [planRevision, setPlanRevision] = useState(0);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const cachedBoard = useMemo(
    () => peekEditDraft<BoardEditPersist>(BOARD_EDIT_KEY),
    [],
  );
  const [drafts, setDrafts] = useState<Record<DayKey, string>>(
    () =>
      cachedBoard?.drafts ?? {
        monday: "",
        tuesday: "",
        wednesday: "",
        thursday: "",
        friday: "",
        saturday: "",
        sunday: "",
      },
  );
  const [draftTags, setDraftTags] = useState<Record<DayKey, BoxTag[]>>(
    () => cachedBoard?.draftTags ?? emptyDraftTags(),
  );
  const [draftTimes, setDraftTimes] = useState<
    Record<DayKey, BoardTimeRange | null>
  >(() => cachedBoard?.draftTimes ?? emptyDraftTimes());
  const [draftEstimates, setDraftEstimates] = useState<
    Record<DayKey, number | null>
  >(() => cachedBoard?.draftEstimates ?? emptyDraftEstimates());
  /**
   * Bump so BoardLocalInput adopts a parent value that did not change
   * (draft clear, or space→chip when the field was only the chip text).
   */
  const [draftSyncNonce, setDraftSyncNonce] = useState<Record<DayKey, number>>(
    () => ({
      monday: 0,
      tuesday: 0,
      wednesday: 0,
      thursday: 0,
      friday: 0,
      saturday: 0,
      sunday: 0,
    }),
  );
  const [editSyncNonce, setEditSyncNonce] = useState(0);
  const [savedFlash, setSavedFlash] = useState(false);
  const [editingTask, setEditingTask] = useState<EditingTaskState | null>(
    () => cachedBoard?.editingTask ?? null,
  );
  const editingTaskRef = useRef(editingTask);
  const draftsLiveRef = useRef(drafts);
  const draftTagsRef = useRef(draftTags);
  const draftTimesRef = useRef(draftTimes);
  const draftEstimatesRef = useRef(draftEstimates);
  draftTagsRef.current = draftTags;
  draftTimesRef.current = draftTimes;
  draftEstimatesRef.current = draftEstimates;
  useEffect(() => {
    draftsLiveRef.current = drafts;
  }, [drafts]);
  const suppressEditBlurRef = useRef(false);
  const tagChipUndoRef = useRef<TagChipUndoState | null>(null);
  const [selectedTagIndex, setSelectedTagIndex] = useState<number | null>(null);
  const timeChipUndoRef = useRef<TimeChipUndoState | null>(null);
  const durationChipUndoRef = useRef<DurationChipUndoState | null>(null);
  const [moveDay, setMoveDay] = useState<DayKey | null>(null);
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dragHeight, setDragHeight] = useState(0);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(
    null,
  );
  const [completedDisplay, setCompletedDisplay] =
    useState<BoardCompletedDisplay>(DEFAULT_BOARD_COMPLETED_DISPLAY);
  /** Per-day: show the Completed section (default hidden). */
  const [showCompletedByDay, setShowCompletedByDay] = useState<
    Partial<Record<DayKey, boolean>>
  >({});
  const [boxMenu, setBoxMenu] = useState<{
    x: number;
    y: number;
    viewWeek: string;
    viewDay: DayKey;
    rowId: string;
  } | null>(null);
  const closeBoxMenu = useCallback(() => setBoxMenu(null), []);
  const menuAnchorRef = useRef<HTMLElement | null>(null);
  const applyBoardBoxLinkRef = useRef<
    (row: DayBoardRow, day: DayKey, week: string, href: string) => void
  >(() => {});
  /** Sub-box expand overrides; missing = open while incomplete, else collapsed. */
  const [openSubs, setOpenSubs] = useState<Record<string, boolean>>(() => {
    const sub = peekEditDraft<{ listKey: string }>(SUBBOX_EDIT_KEY);
    return sub?.listKey ? { [sub.listKey]: true } : {};
  });
  const [subFocus, setSubFocus] = useState<{
    rowId: string;
    editId?: string;
  } | null>(null);

  function writeBoardEditCache() {
    const liveDrafts = draftsLiveRef.current;
    const hasComposer = DAYS.some((day) => {
      const key = day.key;
      return (
        liveDrafts[key].trim().length > 0 ||
        draftTagsRef.current[key].length > 0 ||
        draftTimesRef.current[key] != null ||
        draftEstimatesRef.current[key] != null
      );
    });
    if (!editingTaskRef.current && !hasComposer) {
      clearEditDraft(BOARD_EDIT_KEY);
      return;
    }
    putEditDraft<BoardEditPersist>(BOARD_EDIT_KEY, {
      drafts: liveDrafts,
      draftTags: draftTagsRef.current,
      draftTimes: draftTimesRef.current,
      draftEstimates: draftEstimatesRef.current,
      editingTask: editingTaskRef.current,
    });
  }

  useEffect(() => {
    writeBoardEditCache();
  }, [drafts, draftTags, draftTimes, draftEstimates, editingTask]);

  function patchEditingValue(
    value: string,
    extra?: Partial<
      Pick<EditingTaskState, "tags" | "time" | "estimateMinutes">
    >,
  ) {
    const live = editingTaskRef.current;
    if (!live) return;
    const next = { ...live, value, ...extra };
    editingTaskRef.current = next;
    setEditingTask(next);
    setEditSyncNonce((n) => n + 1);
    writeBoardEditCache();
  }

  function onEditingLiveValue(value: string) {
    const live = editingTaskRef.current;
    if (!live) return;
    editingTaskRef.current = { ...live, value };
    tagChipUndoRef.current = null;
    timeChipUndoRef.current = null;
    durationChipUndoRef.current = null;
    setSelectedTagIndex((cur) => (cur === null ? cur : null));
    writeBoardEditCache();
  }

  function onDraftLiveValue(day: DayKey, value: string) {
    draftsLiveRef.current = { ...draftsLiveRef.current, [day]: value };
    tagChipUndoRef.current = null;
    timeChipUndoRef.current = null;
    durationChipUndoRef.current = null;
    setSelectedTagIndex((cur) => (cur === null ? cur : null));
    writeBoardEditCache();
  }

  const weekDues = useMemo(
    () => (plan ? eventsForWeek(dueEvents, plan.weekOf) : []),
    [dueEvents, plan],
  );

  const [thisWeekOpen, setThisWeekOpen] = useState(false);
  const [missedOpen, setMissedOpen] = useState(false);
  const [sprintPickDay, setSprintPickDay] = useState<DayKey | null>(null);
  const [sprintRun, setSprintRun] = useState<{
    day: DayKey;
    title: string;
    splits: SprintSplit[];
  } | null>(() => {
    const session = readSprintSession();
    if (!session) return null;
    const day = session.day as DayKey;
    if (!DAYS.some((d) => d.key === day)) return null;
    return {
      day,
      title: session.title,
      splits: session.splits,
    };
  });
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const currentWeek = formatWeekOf(startOfWeek());

        await initPlansStore();
        if (cancelled) return;

        await initDueEventsStore();
        if (cancelled) return;
        const dues = await listDueEvents();
        if (cancelled) return;
        setDueEvents(dues);
        setBoxDone(peekBoxDone());

        await initRecurringTodosStore();
        if (cancelled) return;
        const routines = await listRecurringTodos();
        if (cancelled) return;
        setRecurringTodos(routines);

        await initRemindersStore();
        if (cancelled) return;
        setReminders(await listReminders());

        setStudyPlans(await studyPlannerApi.listAllPlans());
        if (cancelled) return;

        const stored = await loadPlan(currentWeek);
        if (cancelled) return;

        if (stored) {
          setPlan(normalizePlan(stored));
        } else {
          setPlan(normalizePlan(buildWeekPlan(currentWeek)));
        }
        setLoadState("ready");
      } catch {
        if (cancelled) return;
        setPlan(normalizePlan(buildWeekPlan()));
        setLoadState("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!personal) {
      setCs234Items([]);
      return;
    }
    let cancelled = false;
    (async () => {
      await initCs234ChecklistStore();
      if (cancelled) return;
      setCs234Items(await listCs234Items());
    })();
    return () => {
      cancelled = true;
    };
  }, [personal]);

  useEffect(() => {
    return subscribeCs234(() => {
      setCs234Items(peekCs234Items());
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadBoardCompletedDisplay().then((value) => {
      if (!cancelled) setCompletedDisplay(value);
    });
    const unsub = subscribeBoardCompletedDisplay((value) => {
      setCompletedDisplay(value);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  useEffect(() => {
    return subscribeDueEvents(() => {
      setDueEvents(peekDueEvents());
      setBoxDone(peekBoxDone());
    });
  }, []);

  useEffect(() => {
    return subscribeRecurringTodos(() => {
      setRecurringTodos(peekRecurringTodos());
      setRoutineTick((n) => n + 1);
    });
  }, []);

  useEffect(() => {
    return subscribeReminders(() => {
      setReminders(peekReminders());
    });
  }, []);

  useEffect(() => {
    return subscribeStudyPlanner(() => {
      const peeked = peekStudyPlans();
      if (peeked.length > 0) {
        setStudyPlans(peeked);
      } else {
        void studyPlannerApi.listAllPlans().then(setStudyPlans);
      }
      setStudyTick((n) => n + 1);
    });
  }, []);

  const planWeekRef = useRef<string | null>(null);
  planWeekRef.current = plan?.weekOf ?? null;
  /** Skip autosave when plan only mirrors disk/cloud (refresh + pull). */
  const lastAutosavedPlanJsonRef = useRef<string | null>(null);

  useEffect(() => {
    async function onDataSynced() {
      const week = planWeekRef.current ?? formatWeekOf(startOfWeek());
      const stored = await loadPlan(week);
      if (stored) {
        const normalized = normalizePlan(stored);
        lastAutosavedPlanJsonRef.current = JSON.stringify(normalized);
        setPlan(normalized);
      }
      setDueEvents(await listDueEvents());
      setRecurringTodos(await listRecurringTodos());
      setRoutineTick((n) => n + 1);
      setReminders(await listReminders());
      setBoxDone(peekBoxDone());
      setStudyPlans(await studyPlannerApi.listAllPlans());
    }
    window.addEventListener(DATA_SYNC_EVENT, onDataSynced);
    return () => window.removeEventListener(DATA_SYNC_EVENT, onDataSynced);
  }, []);

  useEffect(() => {
    if (!plan || loadState !== "ready") return;
    cachePlan(plan);
    const json = JSON.stringify(plan);
    // First hydration after load/pull: remember snapshot, do not writeStorage.
    if (lastAutosavedPlanJsonRef.current === null) {
      lastAutosavedPlanJsonRef.current = json;
      return;
    }
    if (json === lastAutosavedPlanJsonRef.current) return;
    lastAutosavedPlanJsonRef.current = json;
    void savePlan(plan);
    setSavedFlash(true);
    const t = window.setTimeout(() => setSavedFlash(false), 1200);
    return () => window.clearTimeout(t);
  }, [plan, loadState]);

  function updatePlan(updater: (prev: WeekPlan) => WeekPlan) {
    setPlan((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      cachePlan(next);
      return next;
    });
  }

  function patchWeekPlan(
    targetWeek: string,
    updater: (prev: WeekPlan) => WeekPlan,
  ) {
    if (targetWeek === plan?.weekOf) {
      updatePlan(updater);
      return;
    }
    const current = normalizePlan(
      peekPlan(targetWeek) ?? buildWeekPlan(targetWeek),
    );
    const next = normalizePlan(updater(current));
    cachePlan(next);
    void savePlan(next);
    setPlanRevision((n) => n + 1);
  }

  function goToWeek(weekOf: string) {
    setEditingTask(null);
    editingTaskRef.current = null;
    clearEditDraft(BOARD_EDIT_KEY);
    clearEditDraft(SUBBOX_EDIT_KEY);
    setMoveDay(null);
    setDragTaskId(null);
    setDragHeight(0);
    setDropIndicator(null);
    setBoxMenu(null);
    setOpenSubs({});
    setSubFocus(null);
    setPlan((prev) => {
      if (prev) cachePlan(prev);
      const stored = peekPlan(weekOf);
      return normalizePlan(stored ?? buildWeekPlan(weekOf));
    });
  }

  function reorderBox(
    day: DayKey,
    fromId: string,
    toId: string,
    edge: "before" | "after",
  ) {
    const allRows = sortedDayRows(day);
    const allIds = allRows.map(boardRowId);
    let next: string[] | null;
    if (completedDisplay === "collapse") {
      const activeIds = allRows
        .filter((row) => !rowSortKey(row).done)
        .map(boardRowId);
      const nextActive = reorderIds(activeIds, fromId, toId, edge);
      if (!nextActive) return;
      const activeSet = new Set(activeIds);
      let i = 0;
      next = allIds.map((id) => (activeSet.has(id) ? nextActive[i++]! : id));
    } else {
      next = reorderIds(allIds, fromId, toId, edge);
    }
    if (!next) return;
    // Mirror study relative order into the planner schedule so list ↔ board match.
    syncStudyScheduleOrderFromBoard(day, next, allRows);
    updatePlan((prev) => ({
      ...prev,
      dayBoxOrder: {
        ...prev.dayBoxOrder,
        [day]: next,
      },
    }));
    syncActiveSprintAfterReorder(day, next, allRows);
  }

  /** Write board study-box order back into each plan's sessions for this day. */
  function syncStudyScheduleOrderFromBoard(
    day: DayKey,
    orderedIds: readonly string[],
    rows: DayBoardRow[],
  ) {
    const rowsById = new Map(rows.map((row) => [boardRowId(row), row]));
    const byPlan = new Map<string, StudyBoardBox[]>();
    for (const id of orderedIds) {
      const row = rowsById.get(id);
      if (!row || row.kind !== "study") continue;
      // Carried copies stay on their source day schedule.
      if (row.carry) continue;
      const list = byPlan.get(row.item.planId) ?? [];
      list.push(row.item);
      byPlan.set(row.item.planId, list);
    }
    if (byPlan.size === 0) return;
    const fallbackDate = boardBoxDate(weekOf, day);
    for (const [planId, boxes] of byPlan) {
      const sessionIds = sessionIdsFromStudyBoxes(boxes);
      if (sessionIds.length === 0) continue;
      const date = boxes[0]?.date ?? fallbackDate;
      reorderDaySessionsSync(planId, date, sessionIds);
    }
  }

  function sprintCandidatesFromRows(rows: DayBoardRow[]): SprintCandidate[] {
    const out: SprintCandidate[] = [];
    for (const row of rows) {
      const rowId = boardRowId(row);
      const label = boardRowLabel(row);
      const done = rowSortKey(row, csWeek).done;
      const subs = subboxesFor(row);
      const parentHref =
        (row.kind === "study" ? row.item.url : undefined) ??
        firstTaskHref(label);
      if (subs.length > 0) {
        for (const sub of subs) {
          const href = firstTaskHref(sub.text) ?? parentHref;
          out.push({
            id: `${rowId}:${sub.id}`,
            label: visibleTaskText(sub.text) || "Sub-box",
            estimateMinutes: sub.estimateMinutes,
            rowId,
            subId: sub.id,
            ...(href ? { href } : {}),
            groupLabel: visibleTaskText(label) || label,
            done: sub.done,
          });
        }
      } else {
        out.push({
          id: rowId,
          label: visibleTaskText(label) || label,
          estimateMinutes: estimateMinutesFor(row) ?? undefined,
          rowId,
          ...(parentHref ? { href: parentHref } : {}),
          done,
        });
      }
    }
    return out;
  }

  /** Refresh active sprint splits from the current board (order, labels, links). */
  function syncActiveSprintFromRows(day: DayKey, rows: DayBoardRow[]) {
    setSprintRun((cur) => {
      if (!cur || cur.day !== day) return cur;
      const candidates = sprintCandidatesFromRows(rows);
      const session = readSprintSession();
      const index = session && session.day === day ? session.index : 0;
      const synced = syncSprintSplitsWithBoard(cur.splits, index, candidates);
      if (!synced) return cur;
      if (session && session.day === day) {
        writeSprintSession({ ...session, splits: synced });
      }
      return { ...cur, splits: synced };
    });
  }

  /** Mirror board box order into the active sprint queue for this day. */
  function syncActiveSprintAfterReorder(
    day: DayKey,
    boxOrder: string[],
    rows: DayBoardRow[],
  ) {
    const rowsById = new Map(rows.map((row) => [boardRowId(row), row]));
    const orderedRows = boxOrder
      .map((id) => rowsById.get(id))
      .filter((row): row is DayBoardRow => Boolean(row));
    syncActiveSprintFromRows(day, orderedRows);
  }

  const syncActiveSprintRowsRef = useRef<(day: DayKey) => void>(() => {});
  // Pull board links/labels into a restored or in-progress sprint.
  useEffect(() => {
    if (!plan || !sprintRun) return;
    syncActiveSprintRowsRef.current(sprintRun.day);
  }, [
    plan,
    studyPlans,
    studyTick,
    reminders,
    recurringTodos,
    dueEvents,
    sprintRun?.day,
  ]);

  function removeTask(day: DayKey, id: string) {
    updatePlan((prev) => {
      const dayOrder = prev.dayBoxOrder?.[day]?.filter((x) => x !== id);
      const dayBoxOrder = { ...prev.dayBoxOrder };
      if (dayOrder && dayOrder.length > 0) dayBoxOrder[day] = dayOrder;
      else delete dayBoxOrder[day];
      const subboxes = { ...(prev.subboxes ?? {}) };
      delete subboxes[id];
      return {
        ...prev,
        days: {
          ...prev.days,
          [day]: prev.days[day].filter((t) => t.id !== id),
        },
        dayBoxOrder:
          Object.keys(dayBoxOrder).length > 0 ? dayBoxOrder : undefined,
        subboxes: Object.keys(subboxes).length > 0 ? subboxes : undefined,
      };
    });
    setEditingTask((cur) => (cur?.day === day && cur.id === id ? null : cur));
  }

  /** Hide this week / occurrence only — does not delete the series or template. */
  function removeRecurringInstance(
    row: DayBoardRow,
    day: DayKey,
    explicitWeek?: string,
  ) {
    if (row.kind === "routine") {
      const writeWeek = explicitWeek ?? weekOf;
      void saveRecurringTodoWeekOverride(row.item.todoId, writeWeek, {
        skip: true,
        day,
      });
      setEditingTask((cur) =>
        cur?.id === row.item.id && cur.source === "routine" ? null : cur,
      );
      return;
    }
    if (row.kind === "event" && row.item.sourceRuleId === "appear") {
      const event = peekDueEvents().find(
        (entry) => entry.id === row.item.sourceEventId,
      );
      if (!event) return;
      const naturalDate = row.item.naturalDate ?? row.item.instanceDate;
      if (event.recurrence) {
        void excludeEventOccurrence(event.id, naturalDate);
      } else {
        void deleteDueEvent(event.id);
      }
    }
  }

  function canRemoveRecurringInstance(row: DayBoardRow): boolean {
    if (row.kind === "routine") return true;
    return row.kind === "event" && row.item.sourceRuleId === "appear";
  }

  function removeRecurringInstanceLabel(row: DayBoardRow): string {
    if (row.kind === "routine") return "Remove this week";
    return "Remove this occurrence";
  }

  function clearDraftComposer(day: DayKey) {
    setDrafts((d) => ({ ...d, [day]: "" }));
    draftsLiveRef.current = { ...draftsLiveRef.current, [day]: "" };
    setDraftTags((d) => ({ ...d, [day]: [] }));
    setDraftTimes((d) => ({ ...d, [day]: null }));
    setDraftEstimates((d) => ({ ...d, [day]: null }));
    setDraftSyncNonce((n) => ({ ...n, [day]: n[day] + 1 }));
    timeChipUndoRef.current = null;
    durationChipUndoRef.current = null;
  }

  function addTask(day: DayKey) {
    const resolvedTime = resolveBoxTime(
      draftsLiveRef.current[day],
      draftTimes[day],
    );
    const resolved = resolveBoxDuration(
      resolvedTime.text,
      draftEstimates[day],
    );
    const text = resolved.text.trim();
    const tags = normalizeTaskTags(draftTags[day]);
    const time = resolvedTime.time;
    const estimateMinutes = resolved.estimateMinutes;
    if (
      (!text && tags.length === 0 && !time && !estimateMinutes) ||
      !plan
    ) {
      return;
    }
    const item: TaskItem = {
      id: createId(),
      text,
      done: false,
      tags,
      ...(time ? clockFields(time) : {}),
      ...(estimateMinutes && estimateMinutes > 0
        ? { estimateMinutes }
        : {}),
    };
    // Clear the composer before the new box paints so Enter doesn't flash stale text.
    flushSync(() => {
      clearDraftComposer(day);
    });
    updatePlan((prev) => ({
      ...prev,
      days: { ...prev.days, [day]: [...prev.days[day], item] },
    }));
  }

  function toggleTask(day: DayKey, id: string, targetWeek = plan?.weekOf) {
    if (!targetWeek) return;
    patchWeekPlan(targetWeek, (prev) => ({
      ...prev,
      days: {
        ...prev.days,
        [day]: prev.days[day].map((t) =>
          t.id === id ? { ...t, done: !t.done } : t,
        ),
      },
    }));
  }

  function setTaskEstimate(
    day: DayKey,
    id: string,
    estimateMinutes: number | undefined,
    targetWeek = plan?.weekOf,
  ) {
    if (!targetWeek) return;
    patchWeekPlan(targetWeek, (prev) => ({
      ...prev,
      days: {
        ...prev.days,
        [day]: prev.days[day].map((t) =>
          t.id === id
            ? {
                ...t,
                estimateMinutes:
                  estimateMinutes && estimateMinutes > 0
                    ? estimateMinutes
                    : undefined,
              }
            : t,
        ),
      },
    }));
  }

  function setOverlayEstimate(
    boxId: string,
    estimateMinutes: number | undefined,
    targetWeek = plan?.weekOf,
  ) {
    if (!targetWeek) return;
    patchWeekPlan(targetWeek, (prev) => {
      const next = { ...(prev.overlayEstimates ?? {}) };
      if (estimateMinutes && estimateMinutes > 0) {
        next[boxId] = estimateMinutes;
      } else {
        delete next[boxId];
      }
      return {
        ...prev,
        overlayEstimates: Object.keys(next).length > 0 ? next : undefined,
      };
    });
  }

  function updateDayTiming(
    day: DayKey,
    patch: Pick<DayMeta, "fixedStart" | "breakMinutes">,
  ) {
    updatePlan((prev) => {
      const current = prev.dayMeta?.[day] ?? { title: "" };
      const nextMeta: DayMeta = { ...current };
      if ("fixedStart" in patch) {
        if (patch.fixedStart) nextMeta.fixedStart = patch.fixedStart;
        else delete nextMeta.fixedStart;
      }
      if ("breakMinutes" in patch) {
        if (patch.breakMinutes && patch.breakMinutes > 0) {
          nextMeta.breakMinutes = patch.breakMinutes;
        } else {
          delete nextMeta.breakMinutes;
        }
      }
      return {
        ...prev,
        dayMeta: {
          ...(prev.dayMeta ?? emptyDayMeta()),
          [day]: nextMeta,
        },
      };
    });
  }

  function beginEditTask(
    day: DayKey,
    task: TaskItem,
    carry?: CarryPointer,
  ) {
    const clock = timeFromClock(task.startTime, task.endTime);
    const resolved = resolveBoxTime(taskBodyText(task), clock);
    const next: EditingTaskState = {
      day,
      id: task.id,
      value: resolved.text,
      tags: normalizeTaskTags(task.tags),
      source: "task",
      time: resolved.time,
      estimateMinutes:
        task.estimateMinutes && task.estimateMinutes > 0
          ? task.estimateMinutes
          : null,
      ...(carry
        ? { sourceWeekOf: carry.sourceWeekOf, sourceDay: carry.sourceDay }
        : {}),
    };
    editingTaskRef.current = next;
    setSelectedTagIndex(null);
    setEditingTask(next);
  }

  function beginEditRoutine(
    day: DayKey,
    item: RecurringTodoBox,
    estimateMinutes?: number,
  ) {
    const clock = timeFromClock(item.startTime, item.endTime);
    const resolved = resolveBoxTime(item.text, clock);
    const next: EditingTaskState = {
      day,
      id: item.id,
      value: resolved.text,
      tags: normalizeTaskTags(item.tags),
      source: "routine",
      todoId: item.todoId,
      sourceWeekOf: weekOf,
      time: resolved.time,
      estimateMinutes:
        estimateMinutes && estimateMinutes > 0 ? estimateMinutes : null,
    };
    editingTaskRef.current = next;
    setSelectedTagIndex(null);
    setEditingTask(next);
  }

  function commitEditTask() {
    if (suppressEditBlurRef.current) return;
    const cur = editingTaskRef.current;
    if (!cur) return;
    editingTaskRef.current = null;
    setEditingTask(null);
    const resolvedTime = resolveBoxTime(cur.value, cur.time);
    const resolvedDuration = resolveBoxDuration(
      resolvedTime.text,
      cur.estimateMinutes,
    );
    const text = resolvedDuration.text.trim();
    const tags = normalizeTaskTags(cur.tags);
    const time = resolvedTime.time;
    const estimateMinutes = resolvedDuration.estimateMinutes;
    if (!text && tags.length === 0 && !time && !estimateMinutes) return;

    if (cur.source === "routine" && cur.todoId) {
      void saveRecurringTodoWeekOverride(cur.todoId, cur.sourceWeekOf ?? weekOf, {
        text: text || "Untitled",
        tags,
        day: cur.day,
        ...(time ? clockFields(time) : {}),
      });
      setOverlayEstimate(
        cur.id,
        estimateMinutes && estimateMinutes > 0 ? estimateMinutes : undefined,
      );
      return;
    }

    if (!plan) return;
    const writeWeek = cur.sourceWeekOf ?? plan.weekOf;
    const writeDay = cur.sourceDay ?? cur.day;
    const rowSubs =
      peekPlan(writeWeek)?.subboxes?.[cur.id] ??
      (writeWeek === weekOf ? plan?.subboxes?.[cur.id] : undefined) ??
      [];
    patchWeekPlan(writeWeek, (prev) => ({
      ...prev,
      days: {
        ...prev.days,
        [writeDay]: prev.days[writeDay].map((t) => {
          if (t.id !== cur.id) return t;
          const next: TaskItem = {
            ...t,
            text,
            tags,
            optional: undefined,
          };
          if (time) {
            next.startTime = time.startTime;
            if (time.endTime) next.endTime = time.endTime;
            else delete next.endTime;
          } else {
            delete next.startTime;
            delete next.endTime;
          }
          if (rowSubs.length === 0) {
            if (estimateMinutes && estimateMinutes > 0) {
              next.estimateMinutes = estimateMinutes;
            } else {
              delete next.estimateMinutes;
            }
          }
          return next;
        }),
      },
    }));
  }

  function applyEditTagChipKey(
    e: React.KeyboardEvent<HTMLInputElement>,
    editKey: string,
    value: string,
    tags: BoxTag[],
    onApply: (next: { value: string; tags: BoxTag[] }) => void,
  ): boolean {
    return handleTagChipKey(e, {
      key: editKey,
      value,
      tags,
      undoRef: tagChipUndoRef,
      onChange: onApply,
      selectedTagIndex,
      onSelectTag: setSelectedTagIndex,
    });
  }

  function cancelEditTask() {
    editingTaskRef.current = null;
    setSelectedTagIndex(null);
    setEditingTask(null);
  }

  function setEditingTags(tags: BoxTag[]) {
    setEditingTask((cur) => {
      if (!cur) return cur;
      const live = editingTaskRef.current;
      const value =
        live && live.id === cur.id ? live.value : cur.value;
      const next = { ...cur, value, tags: normalizeTaskTags(tags) };
      editingTaskRef.current = next;
      return next;
    });
  }

  function editStoredTime() {
    timeChipUndoRef.current = null;
    durationChipUndoRef.current = null;
    tagChipUndoRef.current = null;
    setEditingTask((cur) => {
      if (!cur) return cur;
      const live = editingTaskRef.current;
      const base = live && live.id === cur.id ? live : cur;
      // Live ref may already have inlined the chip (strict-mode double
      // invoke or a prior click). Sync React state — do not append again.
      if (!base.time) {
        if (!cur.time) return cur;
        const synced = { ...base, time: null };
        editingTaskRef.current = synced;
        return synced;
      }
      const label = formatTimeRange(base.time.startTime, base.time.endTime);
      if (!label) return cur;
      const chunk = `(${label})`;
      const value = base.value.trim()
        ? `${base.value.trimEnd()} ${chunk}`
        : chunk;
      const next = { ...base, value, time: null };
      editingTaskRef.current = next;
      return next;
    });
  }

  function applyEditingDuration(
    cur: NonNullable<typeof editingTask>,
    estimateMinutes: number | null,
  ) {
    const live = editingTaskRef.current;
    const base = live && live.id === cur.id ? live : cur;
    const next: EditingTaskState = {
      ...base,
      estimateMinutes:
        estimateMinutes && estimateMinutes > 0 ? estimateMinutes : null,
    };
    editingTaskRef.current = next;
    setEditingTask(next);
  }

  if (loadState === "loading" || !plan) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6">
        <div className="space-y-4">
          <div className="h-10 w-56 animate-pulse rounded-md bg-secondary/80" />
          <div className="h-28 animate-pulse rounded-2xl bg-secondary/60" />
          <div className="grid gap-3">
            {Array.from({ length: 7 }).map((_, i) => (
              <div
                key={i}
                className="h-28 animate-pulse rounded-2xl bg-secondary/50"
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  const weekOf = plan.weekOf;
  const csWeek = csWeekNumberForBoardWeek(weekOf);

  const studyResourceSubs = (
    planId: string,
    resourceId: string,
  ): SubBox[] => {
    const fromState =
      studyPlans.find((p) => p.id === planId)?.resourceSubboxes?.[
        resourceId
      ] ?? null;
    if (fromState) return fromState;
    return peekResourceSubboxes(planId, resourceId);
  };

  const patchStudyResourceSubs = (
    planId: string,
    resourceId: string,
    next: SubBox[],
  ) => {
    setStudyPlans((plans) =>
      plans.map((p) => {
        if (p.id !== planId) return p;
        const map = { ...(p.resourceSubboxes ?? {}) };
        if (next.length === 0) delete map[resourceId];
        else map[resourceId] = next;
        return {
          ...p,
          resourceSubboxes: Object.keys(map).length > 0 ? map : undefined,
        };
      }),
    );
    void studyPlannerApi.setResourceSubboxes(planId, resourceId, next);
  };

  const patchStudySessionsDone = (
    planId: string,
    updates: ReadonlyArray<{ sessionId: string; done: boolean }>,
  ) => {
    if (updates.length === 0) return;
    const byId = new Map(updates.map((u) => [u.sessionId, Boolean(u.done)]));
    setStudyPlans((plans) =>
      plans.map((p) => {
        if (p.id !== planId || !p.generatedSchedule) return p;
        return {
          ...p,
          generatedSchedule: {
            ...p.generatedSchedule,
            days: p.generatedSchedule.days.map((day) => ({
              ...day,
              sessions: day.sessions.map((session) => {
                if (!byId.has(session.id)) return session;
                const done = byId.get(session.id)!;
                if (Boolean(session.done) === done) return session;
                return { ...session, done };
              }),
            })),
          },
        };
      }),
    );
    void studyPlannerApi.setSessionsDone(planId, updates);
  };

  const subboxesFor = (row: DayBoardRow, explicitWeek?: string): SubBox[] => {
    if (row.kind === "study") {
      const derived = (row.item.sessionChildren ?? []).map((child) => ({
        id: child.sessionId,
        text: child.text,
        done: child.done,
        ...(child.estimateMinutes > 0
          ? { estimateMinutes: child.estimateMinutes }
          : {}),
      }));
      const stored = studyResourceSubs(
        row.item.planId,
        row.item.resourceId,
      );
      const studyPlan = studyPlans.find((p) => p.id === row.item.planId);
      const resource = findPlanResource(studyPlan, row.item.resourceId);
      const subIds = new Set(
        (resource?.subResources ?? []).map((sub) => sub.id),
      );
      if (derived.length > 0) {
        const derivedIds = new Set(derived.map((sub) => sub.id));
        // Only keep truly manual rows — never re-add every sub-resource.
        const manual = stored.filter(
          (sub) => !derivedIds.has(sub.id) && !subIds.has(sub.id),
        );
        return [...derived, ...manual];
      }
      const daySessions =
        studyPlan?.generatedSchedule?.days.find(
          (day) => day.date === row.item.date,
        )?.sessions.filter(
          (session) => session.resourceId === row.item.resourceId,
        ) ?? [];
      const resourceSubs = resource?.subResources ?? [];
      const dayHasSubSessions = daySessions.some((session) =>
        Boolean(matchSessionToSubResource(session, resourceSubs)),
      );
      // Day-split: only subs scheduled that day. Parent-only day: full checklist.
      if (dayHasSubSessions) {
        const fromDay = subBoxesForDay(resource, daySessions, stored);
        if (fromDay.length > 0) return fromDay;
      } else {
        const fromSubResources = subBoxesFromSubResources(resource, stored);
        if (fromSubResources.length > 0) return fromSubResources;
      }
      if (stored.length > 0 && subIds.size === 0) return stored;
      // Legacy: older session-keyed entries on the week plan.
      const week = row.carry?.sourceWeekOf ?? explicitWeek ?? weekOf;
      const source = week === weekOf ? plan : planForWeek(week);
      return source.subboxes?.[boardRowId(row)] ?? [];
    }
    const week = row.carry?.sourceWeekOf ?? explicitWeek ?? weekOf;
    const source = week === weekOf ? plan : planForWeek(week);
    return source.subboxes?.[boardRowId(row)] ?? [];
  };

  function setRowSubboxes(
    row: DayBoardRow,
    day: DayKey,
    next: SubBox[],
    explicitWeek?: string,
  ) {
    if (row.kind === "study") {
      const rowId = boardRowId(row);
      // Drop any legacy session-keyed copy so Generate can't resurrect stale data.
      const writeWeek = row.carry?.sourceWeekOf ?? explicitWeek ?? weekOf;
      patchWeekPlan(writeWeek, (prev) => {
        if (!prev.subboxes?.[rowId]) return prev;
        const map = { ...prev.subboxes };
        delete map[rowId];
        return {
          ...prev,
          subboxes: Object.keys(map).length > 0 ? map : undefined,
        };
      });
      const derived = row.item.sessionChildren ?? [];
      if (derived.length > 0) {
        const derivedIds = new Set(derived.map((child) => child.sessionId));
        const updates = next
          .filter((sub) => derivedIds.has(sub.id))
          .map((sub) => ({ sessionId: sub.id, done: sub.done }))
          .filter((update) => {
            const prev = derived.find(
              (child) => child.sessionId === update.sessionId,
            );
            return Boolean(prev) && prev!.done !== update.done;
          });
        patchStudySessionsDone(row.item.planId, updates);
        const manual = next.filter((sub) => !derivedIds.has(sub.id));
        patchStudyResourceSubs(row.item.planId, row.item.resourceId, manual);
        return;
      }
      patchStudyResourceSubs(row.item.planId, row.item.resourceId, next);
      return;
    }
    const writeWeek = row.carry?.sourceWeekOf ?? explicitWeek ?? weekOf;
    const id = boardRowId(row);
    patchWeekPlan(writeWeek, (prev) => {
      const map = { ...(prev.subboxes ?? {}) };
      if (next.length === 0) delete map[id];
      else map[id] = next;
      return {
        ...prev,
        subboxes: Object.keys(map).length > 0 ? map : undefined,
      };
    });
  }

  function addSubBox(week: string, rowId: string, text = "", row?: DayBoardRow) {
    const sub: SubBox = { id: createId(), text, done: false };
    if (row?.kind === "study") {
      const existing = studyResourceSubs(
        row.item.planId,
        row.item.resourceId,
      );
      patchStudyResourceSubs(row.item.planId, row.item.resourceId, [
        ...existing,
        sub,
      ]);
      setOpenSubs((cur) => ({ ...cur, [rowId]: true }));
      setSubFocus({ rowId, editId: text ? undefined : sub.id });
      return;
    }
    patchWeekPlan(week, (prev) => ({
      ...prev,
      subboxes: {
        ...(prev.subboxes ?? {}),
        [rowId]: [...(prev.subboxes?.[rowId] ?? []), sub],
      },
    }));
    setOpenSubs((cur) => ({ ...cur, [rowId]: true }));
    setSubFocus({ rowId, editId: text ? undefined : sub.id });
  }

  function addDraftSubBox(day: DayKey) {
    const rows = sortedDayRows(day);
    const parent = [...rows].reverse().find((row) => !row.carry) ?? null;
    const resolvedTime = resolveBoxTime(
      draftsLiveRef.current[day],
      draftTimes[day],
    );
    const resolved = resolveBoxDuration(
      resolvedTime.text,
      draftEstimates[day],
    );
    if (
      !parent ||
      draftTags[day].length > 0 ||
      resolvedTime.time ||
      resolved.estimateMinutes
    ) {
      addTask(day);
      return;
    }
    const subText = resolved.text.trim();
    flushSync(() => {
      setDrafts((current) => ({ ...current, [day]: "" }));
      draftsLiveRef.current = { ...draftsLiveRef.current, [day]: "" };
      setDraftSyncNonce((n) => ({ ...n, [day]: n[day] + 1 }));
      timeChipUndoRef.current = null;
      durationChipUndoRef.current = null;
      tagChipUndoRef.current = null;
    });
    addSubBox(weekOf, boardRowId(parent), subText, parent);
  }

  function setOwnedBoxText(day: DayKey, row: DayBoardRow, text: string) {
    if (row.kind === "task") {
      const writeDay = row.carry?.sourceDay ?? day;
      const writeWeek = row.carry?.sourceWeekOf ?? weekOf;
      patchWeekPlan(writeWeek, (prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [writeDay]: prev.days[writeDay].map((task) =>
            task.id === row.item.id
              ? { ...task, text, optional: undefined }
              : task,
          ),
        },
      }));
      return;
    }
    if (row.kind === "routine") {
      void saveRecurringTodoWeekOverride(
        row.item.todoId,
        weekOf,
        {
          text: text.trim() || row.item.text,
          day,
        },
      );
      return;
    }
    if (row.kind === "reminder") {
      void updateReminder(row.item.reminderId, { text });
    }
  }

  function applyBoardBoxLink(
    row: DayBoardRow,
    day: DayKey,
    week: string,
    href: string,
  ) {
    const editing = editingTaskRef.current;
    if (
      editing &&
      (row.kind === "task" || row.kind === "routine") &&
      editing.source === row.kind &&
      editing.id === row.item.id
    ) {
      const next = linkUnlinkedText(editing.value, href);
      if (!next || next === editing.value) return;
      const updated = { ...editing, value: next };
      editingTaskRef.current = updated;
      setEditingTask(updated);
      return;
    }

    if (row.kind === "task") {
      const writeDay = row.carry?.sourceDay ?? day;
      const writeWeek = row.carry?.sourceWeekOf ?? week;
      patchWeekPlan(writeWeek, (prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [writeDay]: prev.days[writeDay].map((task) => {
            if (task.id !== row.item.id) return task;
            const body = taskBodyText(task);
            const next = linkUnlinkedText(body, href);
            if (!next || next === body) return task;
            return { ...task, text: next, optional: undefined };
          }),
        },
      }));
      return;
    }

    if (row.kind === "routine") {
      const next = linkUnlinkedText(row.item.text, href);
      if (!next || next === row.item.text) return;
      void saveRecurringTodoWeekOverride(row.item.todoId, week, {
        text: next.trim() || row.item.text,
        day,
      });
      return;
    }

    if (row.kind === "reminder") {
      const existing = peekReminders().find(
        (item) => item.id === row.item.reminderId,
      );
      if (!existing) return;
      const next = linkUnlinkedText(existing.text, href);
      if (!next || next === existing.text) return;
      void updateReminder(existing.id, { text: next });
    }
  }
  applyBoardBoxLinkRef.current = applyBoardBoxLink;

  function openBoxLink(row: DayBoardRow, day: DayKey, week: string) {
    const root = menuAnchorRef.current;
    const textEl = boxTextAnchor(root);
    const highlightRange = textEl ? unlinkedTextRanges(textEl) : null;
    const unlinked = parseTaskLinks(boardRowLabel(row))
      .filter((segment) => segment.type === "text")
      .map((segment) => segment.text)
      .join("");
    openLinkPopover({
      prefill: linkFieldPrefill(unlinked),
      highlightRange,
      getAnchor: () => {
        const el = textEl?.isConnected
          ? textEl
          : root?.isConnected
            ? root
            : null;
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        if (rect.height < 1 && root?.isConnected) {
          const rowRect = root.getBoundingClientRect();
          return {
            top: rowRect.top,
            bottom: rowRect.bottom,
            left: rowRect.left,
          };
        }
        return { top: rect.top, bottom: rect.bottom, left: rect.left };
      },
      onResolve: (url) => {
        if (!url) return;
        applyBoardBoxLinkRef.current(row, day, week, url);
      },
    });
  }

  const planForWeek = (targetWeekOf: string): WeekPlan => {
    void planRevision;
    if (plan.weekOf === targetWeekOf) return plan;
    return normalizePlan(peekPlan(targetWeekOf) ?? buildWeekPlan(targetWeekOf));
  };

  const eventBoxesForWeek = (targetWeekOf: string, dayKey: DayKey) =>
    overlayBoxesForWeek(dueEvents, targetWeekOf, boxDone)[dayKey] ?? [];

  const routineBoxesForWeek = (targetWeekOf: string, dayKey: DayKey) => {
    void routineTick;
    return (
      overlayRecurringTodosForWeek(recurringTodos, targetWeekOf)[dayKey] ?? []
    );
  };

  const studyBoxesForWeek = (targetWeekOf: string, dayKey: DayKey) => {
    void studyTick;
    // Prefer the in-memory store so board reorders that sync the schedule
    // show up before React state catches up.
    const peeked = peekStudyPlans();
    const plans = peeked.length > 0 ? peeked : studyPlans;
    return overlayStudySessionsForWeek(plans, targetWeekOf)[dayKey] ?? [];
  };

  const csOverlayForWeek = (targetWeekOf: string, dayKey: DayKey) => {
    const weekCs = csWeekNumberForBoardWeek(targetWeekOf);
    if (weekCs == null) return [] as Cs234ChecklistItem[];
    if (dayKey === "friday") return lectureContentForWeek(cs234Items, weekCs);
    if (dayKey === "saturday")
      return problemSolvingForWeek(cs234Items, weekCs);
    return [];
  };

  const today = todayDateString();
  const todayWeek = formatWeekOf(
    startOfWeek(new Date(`${today}T12:00:00`)),
  );
  const todayDay = dayKeyForDate(today);

  function isRowCarriedAwayFromDay(
    targetWeekOf: string,
    dayKey: DayKey,
    row: DayBoardRow,
  ): boolean {
    if (!plan) return false;
    const todayPlan = todayWeek === weekOf ? plan : planForWeek(todayWeek);
    const carried = todayPlan.carriedBoxes?.[todayDay] ?? [];
    const id = boardRowId(row);
    return carried.some(
      (ref) =>
        ref.sourceWeekOf === targetWeekOf &&
        ref.sourceDay === dayKey &&
        ref.kind === row.kind &&
        ref.id === id,
    );
  }

  const visibleDayTasksForWeek = (
    targetWeekOf: string,
    weekPlan: WeekPlan,
    dayKey: DayKey,
  ): TaskItem[] => {
    const eventBoxes = eventBoxesForWeek(targetWeekOf, dayKey);
    const routineBoxes = routineBoxesForWeek(targetWeekOf, dayKey);
    const skippedRoutines = skippedRecurringOverlaysForWeek(
      recurringTodos,
      targetWeekOf,
      dayKey,
    );
    const studyBoxes = studyBoxesForWeek(targetWeekOf, dayKey);
    const csOverlay = csOverlayForWeek(targetWeekOf, dayKey);
    const overlays: OverlayRef[] = [
      ...eventBoxes.map((i) => ({ text: i.text, tags: i.tags })),
      ...routineBoxes.map((i) => ({ text: i.text, tags: i.tags })),
      // Keep twin day-tasks hidden after "Remove this week" on a routine.
      ...skippedRoutines,
      ...studyBoxes.map((i) => ({ text: i.text, tags: i.tags })),
      ...csOverlay.map((i) => ({
        text: i.label,
        tags: ["cs234"] as BoxTag[],
      })),
    ];
    const raw = weekPlan.days[dayKey] ?? [];
    return raw.filter((t) => {
      if (isLegacyCs234DayTask(t) || isLegacyAcademicDayTask(t)) return false;
      if (isDuplicateOfOverlay(t, overlays)) return false;
      return true;
    });
  };

  const defaultDayRowsForWeek = (
    targetWeekOf: string,
    weekPlan: WeekPlan,
    dayKey: DayKey,
  ): DayBoardRow[] => {
    const weekCs = csWeekNumberForBoardWeek(targetWeekOf);
    const rows: DayBoardRow[] = [];
    let index = 0;
    for (const item of eventBoxesForWeek(targetWeekOf, dayKey)) {
      rows.push({ kind: "event", item, index: index++ });
    }
    for (const item of csOverlayForWeek(targetWeekOf, dayKey)) {
      rows.push({ kind: "cs", item, index: index++ });
    }
    for (const item of routineBoxesForWeek(targetWeekOf, dayKey)) {
      rows.push({ kind: "routine", item, index: index++ });
    }
    for (const item of studyBoxesForWeek(targetWeekOf, dayKey)) {
      rows.push({ kind: "study", item, index: index++ });
    }
    for (const item of reminderBoxesForDay(reminders, weekPlan, dayKey)) {
      rows.push({ kind: "reminder", item, index: index++ });
    }
    for (const item of visibleDayTasksForWeek(targetWeekOf, weekPlan, dayKey)) {
      rows.push({ kind: "task", item, index: index++ });
    }
    const hasCustomOrder = Boolean(weekPlan.dayBoxOrder?.[dayKey]?.length);
    // Custom order (and collapse mode) keep checked boxes in place instead of
    // sinking them under Optional.
    const sinkDone =
      !hasCustomOrder && completedDisplay === "always";
    return rows.sort((a, b) =>
      compareBoardBoxes(rowSortKey(a, weekCs), rowSortKey(b, weekCs), {
        sinkDone,
      }),
    );
  };

  const sortedDayRowsForWeek = (
    targetWeekOf: string,
    weekPlan: WeekPlan,
    dayKey: DayKey,
  ): DayBoardRow[] => {
    const studyOrder = studyBoxesForWeek(targetWeekOf, dayKey).map(
      (box) => box.id,
    );
    const rows = applyStudyScheduleOrder(
      applyDayBoxOrder(
        defaultDayRowsForWeek(targetWeekOf, weekPlan, dayKey),
        weekPlan.dayBoxOrder?.[dayKey],
      ),
      studyOrder,
    );
    return rows.filter(
      (row) => !isRowCarriedAwayFromDay(targetWeekOf, dayKey, row),
    );
  };

  const resolveCarriedRows = (dayKey: DayKey): DayBoardRow[] => {
    const refs = plan.carriedBoxes?.[dayKey] ?? [];
    const rows: DayBoardRow[] = [];
    for (const ref of refs) {
      const sourcePlan = planForWeek(ref.sourceWeekOf);
      const source = defaultDayRowsForWeek(
        ref.sourceWeekOf,
        sourcePlan,
        ref.sourceDay,
      ).find((row) => row.kind === ref.kind && boardRowId(row) === ref.id);
      if (!source) continue;
      rows.push({
        ...source,
        carry: {
          sourceWeekOf: ref.sourceWeekOf,
          sourceDay: ref.sourceDay,
        },
      });
    }
    return rows;
  };

  const sortedDayRows = (dayKey: DayKey): DayBoardRow[] => {
    const weekCs = csWeekNumberForBoardWeek(weekOf);
    // Boxes carried onto today leave their source day (same as Missed scan).
    const native = defaultDayRowsForWeek(weekOf, plan, dayKey).filter(
      (row) => !isRowCarriedAwayFromDay(weekOf, dayKey, row),
    );
    const seen = new Set(native.map(boardRowId));
    const extra = resolveCarriedRows(dayKey).filter((row) => {
      const id = boardRowId(row);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    const hasCustomOrder = Boolean(plan.dayBoxOrder?.[dayKey]?.length);
    const sinkDone =
      !hasCustomOrder && completedDisplay === "always";
    const defaults = [...native, ...extra].sort((a, b) =>
      compareBoardBoxes(rowSortKey(a, weekCs), rowSortKey(b, weekCs), {
        sinkDone,
      }),
    );
    const studyOrder = studyBoxesForWeek(weekOf, dayKey).map((box) => box.id);
    return applyStudyScheduleOrder(
      applyDayBoxOrder(defaults, plan.dayBoxOrder?.[dayKey]),
      studyOrder,
    );
  };

  syncActiveSprintRowsRef.current = (day) => {
    syncActiveSprintFromRows(day, sortedDayRows(day));
  };

  const totalTasks = DAYS.reduce(
    (n, d) => n + sortedDayRows(d.key).length,
    0,
  );
  const doneTasks = DAYS.reduce(
    (n, d) =>
      n +
      sortedDayRows(d.key).filter((row) => rowSortKey(row, csWeek).done)
        .length,
    0,
  );

  function sameCarry(
    ref: CarriedBoxRef,
    row: DayBoardRow,
    sourceWeekOf: string,
    sourceDay: DayKey,
  ) {
    return (
      ref.kind === row.kind &&
      ref.id === boardRowId(row) &&
      ref.sourceWeekOf === sourceWeekOf &&
      ref.sourceDay === sourceDay
    );
  }

  function isMissedBoxCarriedToToday(entry: {
    weekOf: string;
    day: DayKey;
    row: DayBoardRow;
  }): boolean {
    if (!plan) return false;
    const todayPlan = todayWeek === weekOf ? plan : planForWeek(todayWeek);
    const carried = todayPlan.carriedBoxes?.[todayDay] ?? [];
    return carried.some((ref) =>
      sameCarry(ref, entry.row, entry.weekOf, entry.day),
    );
  }

  const latestMissedWeek = formatWeekOf(
    startOfWeek(new Date(`${today}T12:00:00`)),
  );
  const missedBoxes: {
    key: string;
    weekOf: string;
    day: DayKey;
    date: string;
    dateLabel: string;
    row: DayBoardRow;
    csWeek: number | null;
  }[] = [];
  const seenCsMissed = new Set<string>();
  for (
    let scanWeek = TERM_BOARD_START;
    scanWeek <= latestMissedWeek;
    scanWeek = shiftWeek(scanWeek, 1)
  ) {
    const weekPlan = planForWeek(scanWeek);
    const weekCs = csWeekNumberForBoardWeek(scanWeek);
    for (const day of DAYS) {
      const date = boardBoxDate(scanWeek, day.key);
      if (date >= today) continue;
      for (const row of sortedDayRowsForWeek(scanWeek, weekPlan, day.key)) {
        if (row.kind === "reminder") continue;
        if (
          isMissedBoxCarriedToToday({
            weekOf: scanWeek,
            day: day.key,
            row,
          })
        ) {
          continue;
        }
        if (rowSortKey(row, weekCs).done || isOptionalBoardRow(row, weekCs))
          continue;
        // CS checklist items are shared across weeks — only list once.
        if (row.kind === "cs") {
          if (seenCsMissed.has(row.item.id)) continue;
          seenCsMissed.add(row.item.id);
        }
        missedBoxes.push({
          key: `${scanWeek}:${date}:${boardRowId(row)}`,
          weekOf: scanWeek,
          day: day.key,
          date,
          dateLabel: formatMissedDateLabel(date),
          row,
          csWeek: weekCs,
        });
      }
    }
  }
  missedBoxes.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return compareBoardBoxes(
      rowSortKey(a.row, a.csWeek),
      rowSortKey(b.row, b.csWeek),
    );
  });

  function toggleMissedBox(
    missedWeekOf: string,
    day: DayKey,
    row: DayBoardRow,
  ) {
    switch (row.kind) {
      case "event":
        void toggleEventBox(row.item.id);
        break;
      case "cs":
        void toggleCs234Item(row.item.id);
        break;
      case "routine":
        void toggleRecurringTodo(row.item.todoId, missedWeekOf);
        break;
      case "reminder":
        void toggleReminder(row.item.reminderId);
        break;
      case "study": {
        const children = row.item.sessionChildren;
        if (children && children.length > 0) {
          const nextDone = !row.item.done;
          patchStudySessionsDone(
            row.item.planId,
            children.map((child) => ({
              sessionId: child.sessionId,
              done: nextDone,
            })),
          );
          break;
        }
        void studyPlannerApi.toggleSessionDone(
          row.item.planId,
          row.item.sessionId,
        );
        break;
      }
      case "task":
        toggleTask(day, row.item.id, missedWeekOf);
        break;
    }
  }

  function missedBoxOnToday(entry: {
    weekOf: string;
    day: DayKey;
    row: DayBoardRow;
  }): boolean {
    const id = boardRowId(entry.row);
    if (!plan) return false;
    const todayPlan = todayWeek === weekOf ? plan : planForWeek(todayWeek);
    const carried = todayPlan.carriedBoxes?.[todayDay] ?? [];
    if (
      carried.some((ref) =>
        sameCarry(ref, entry.row, entry.weekOf, entry.day),
      )
    ) {
      return true;
    }
    return defaultDayRowsForWeek(todayWeek, todayPlan, todayDay).some(
      (row) => row.kind === entry.row.kind && boardRowId(row) === id,
    );
  }

  function addMissedBoxToToday(entry: {
    weekOf: string;
    day: DayKey;
    row: DayBoardRow;
  }) {
    if (entry.row.kind === "reminder") return;
    if (missedBoxOnToday(entry)) return;
    const ref: CarriedBoxRef = {
      kind: entry.row.kind,
      sourceWeekOf: entry.weekOf,
      sourceDay: entry.day,
      id: boardRowId(entry.row),
    };
    patchWeekPlan(todayWeek, (prev) => {
      const list = prev.carriedBoxes?.[todayDay] ?? [];
      if (list.some((item) => sameCarry(item, entry.row, entry.weekOf, entry.day))) {
        return prev;
      }
      return {
        ...prev,
        carriedBoxes: {
          ...prev.carriedBoxes,
          [todayDay]: [...list, ref],
        },
      };
    });
  }

  function removeMissedBoxFromToday(entry: {
    weekOf: string;
    day: DayKey;
    row: DayBoardRow;
  }) {
    if (entry.row.kind === "reminder") return;
    if (!isMissedBoxCarriedToToday(entry)) return;
    patchWeekPlan(todayWeek, (prev) => {
      const list = (prev.carriedBoxes?.[todayDay] ?? []).filter(
        (ref) => !sameCarry(ref, entry.row, entry.weekOf, entry.day),
      );
      const carriedBoxes = { ...(prev.carriedBoxes ?? {}) };
      if (list.length > 0) carriedBoxes[todayDay] = list;
      else delete carriedBoxes[todayDay];
      return {
        ...prev,
        carriedBoxes:
          Object.keys(carriedBoxes).length > 0 ? carriedBoxes : undefined,
      };
    });
  }

  function toggleMissedBoxOnToday(entry: {
    weekOf: string;
    day: DayKey;
    row: DayBoardRow;
  }) {
    if (isMissedBoxCarriedToToday(entry)) {
      removeMissedBoxFromToday(entry);
    } else {
      addMissedBoxToToday(entry);
    }
  }

  function removeCarry(day: DayKey, row: DayBoardRow) {
    const pointer = row.carry;
    if (!pointer) return;
    updatePlan((prev) => {
      const list = (prev.carriedBoxes?.[day] ?? []).filter(
        (ref) => !sameCarry(ref, row, pointer.sourceWeekOf, pointer.sourceDay),
      );
      const carriedBoxes = { ...(prev.carriedBoxes ?? {}) };
      if (list.length > 0) carriedBoxes[day] = list;
      else delete carriedBoxes[day];
      return {
        ...prev,
        carriedBoxes:
          Object.keys(carriedBoxes).length > 0 ? carriedBoxes : undefined,
      };
    });
  }

  function estimateMinutesFor(
    row: DayBoardRow,
    explicitWeek?: string,
  ): number | undefined {
    if (!plan) return undefined;
    const subs = subboxesFor(row, explicitWeek);
    if (subs.length > 0) {
      // Session-chunk children: parent chip is remaining sub time.
      if (row.kind === "study" && row.item.sessionChildren?.length) {
        const remaining = subBoxRemainingEstimateSum(subs);
        return remaining > 0 ? remaining : undefined;
      }
      if (row.kind === "study") {
        // Resource-level sub-resources can span days — keep this day's
        // scheduled minutes on the parent chip (not the full resource sum).
        if (subs.every((sub) => sub.done)) return undefined;
        const boxId = row.item.id;
        const sourceWeek = row.carry?.sourceWeekOf ?? explicitWeek ?? weekOf;
        const estimates =
          (sourceWeek === weekOf ? plan : planForWeek(sourceWeek))
            .overlayEstimates ?? {};
        return estimates[boxId] ?? row.item.estimateMinutes;
      }
      // Parent chip / sprint time: only unchecked sub-boxes.
      const remaining = subBoxRemainingEstimateSum(subs);
      return remaining > 0 ? remaining : undefined;
    }
    if (row.kind === "task") return row.item.estimateMinutes;
    const boxId =
      row.kind === "cs"
        ? cs234EstimateKey(row.item.id)
        : row.kind === "reminder"
          ? reminderEstimateKey(row.item.reminderId)
          : row.item.id;
    const sourceWeek = row.carry?.sourceWeekOf ?? explicitWeek ?? weekOf;
    const estimates =
      (sourceWeek === weekOf ? plan : planForWeek(sourceWeek)).overlayEstimates ??
      {};
    if (row.kind === "event" || row.kind === "study") {
      return estimates[boxId] ?? row.item.estimateMinutes;
    }
    return estimates[boxId];
  }

  function setRowEstimate(
    row: DayBoardRow,
    day: DayKey,
    minutes: number | undefined,
    explicitWeek?: string,
  ) {
    if (subboxesFor(row, explicitWeek).length > 0) return;
    const writeWeek = row.carry?.sourceWeekOf ?? explicitWeek ?? weekOf;
    const writeDay = row.carry?.sourceDay ?? day;
    if (row.kind === "task") {
      setTaskEstimate(writeDay, row.item.id, minutes, writeWeek);
      return;
    }
    const boxId =
      row.kind === "cs"
        ? cs234EstimateKey(row.item.id)
        : row.kind === "reminder"
          ? reminderEstimateKey(row.item.reminderId)
          : row.item.id;
    if (row.kind === "event" || row.kind === "study") {
      const seriesDefault =
        row.item.estimateMinutes && row.item.estimateMinutes > 0
          ? row.item.estimateMinutes
          : undefined;
      const next = minutes && minutes > 0 ? minutes : undefined;
      // Same as the calendar/study duration stays linked. A different time is
      // kept for this week only.
      setOverlayEstimate(
        boxId,
        next === seriesDefault ? undefined : next,
        writeWeek,
      );
      return;
    }
    setOverlayEstimate(boxId, minutes, writeWeek);
  }

  function mirrorEditing(
    id: string,
    patch: { tags?: BoxTag[]; time?: BoardTimeRange | null },
  ) {
    setEditingTask((cur) => {
      if (!cur || cur.id !== id) return cur;
      const live = editingTaskRef.current;
      const base = live && live.id === id ? live : cur;
      const value =
        patch.time !== undefined
          ? detachBoardTime(base.value).text
          : base.value;
      const next = { ...base, ...patch, value };
      editingTaskRef.current = next;
      return next;
    });
  }

  function updateEventBox(
    item: EventBoardBox,
    patch: { time?: BoardTimeRange | null; tags?: BoxTag[] },
  ) {
    const event = peekDueEvents().find((entry) => entry.id === item.sourceEventId);
    if (!event) return;
    if (item.sourceRuleId === "appear") {
      if (patch.time === undefined) return;
      const naturalDate = item.naturalDate ?? item.instanceDate;
      void saveDueEventOccurrenceOverride(event.id, naturalDate, {
        startTime: patch.time?.startTime,
        endTime: patch.time?.endTime,
      });
      return;
    }
    const rules = (event.rules ?? []).map((rule) => {
      if (rule.id !== item.sourceRuleId) return rule;
      const next = { ...rule };
      if (patch.tags) next.tags = normalizeTaskTags(patch.tags);
      if (patch.time !== undefined) {
        if (patch.time) {
          next.startTime = patch.time.startTime;
          if (patch.time.endTime) next.endTime = patch.time.endTime;
          else delete next.endTime;
        } else {
          delete next.startTime;
          delete next.endTime;
        }
      }
      return next;
    });
    void saveDueEvent({ ...event, rules });
  }

  function setRowTime(
    row: DayBoardRow,
    day: DayKey,
    time: BoardTimeRange | null,
    explicitWeek?: string,
  ) {
    if (row.kind === "task") {
      const writeDay = row.carry?.sourceDay ?? day;
      const writeWeek = row.carry?.sourceWeekOf ?? explicitWeek ?? weekOf;
      patchWeekPlan(writeWeek, (prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [writeDay]: prev.days[writeDay].map((task) => {
            if (task.id !== row.item.id) return task;
            const next: TaskItem = { ...task };
            if (time) {
              next.startTime = time.startTime;
              if (time.endTime) next.endTime = time.endTime;
              else delete next.endTime;
            } else {
              delete next.startTime;
              delete next.endTime;
            }
            return next;
          }),
        },
      }));
      mirrorEditing(row.item.id, { time });
      return;
    }
    if (row.kind === "routine") {
      const writeWeek = explicitWeek ?? weekOf;
      void saveRecurringTodoWeekOverride(row.item.todoId, writeWeek, {
        day,
        ...(time ? clockFields(time) : {}),
      });
      mirrorEditing(row.item.id, { time });
      return;
    }
    if (row.kind === "event") updateEventBox(row.item, { time });
  }

  function setRowTags(
    row: DayBoardRow,
    day: DayKey,
    tags: BoxTag[],
    explicitWeek?: string,
  ) {
    const nextTags = normalizeTaskTags(tags);
    if (row.kind === "task") {
      const writeDay = row.carry?.sourceDay ?? day;
      const writeWeek = row.carry?.sourceWeekOf ?? explicitWeek ?? weekOf;
      patchWeekPlan(writeWeek, (prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [writeDay]: prev.days[writeDay].map((task) =>
            task.id === row.item.id
              ? { ...task, tags: nextTags, optional: undefined }
              : task,
          ),
        },
      }));
      mirrorEditing(row.item.id, { tags: nextTags });
      return;
    }
    if (row.kind === "routine") {
      const writeWeek = explicitWeek ?? weekOf;
      void saveRecurringTodoWeekOverride(row.item.todoId, writeWeek, {
        tags: nextTags,
        day,
      });
      mirrorEditing(row.item.id, { tags: nextTags });
      return;
    }
    if (row.kind === "reminder") {
      void updateReminder(row.item.reminderId, { tags: nextTags });
      return;
    }
    if (row.kind === "event" && row.item.sourceRuleId !== "appear") {
      updateEventBox(row.item, { tags: nextTags });
    }
  }

  function openBoxMenu(
    event: ReactMouseEvent,
    day: DayKey,
    row: DayBoardRow,
    viewWeek?: string,
  ) {
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest("input, textarea, select, [contenteditable='true']")
    ) {
      return;
    }
    event.preventDefault();
    menuAnchorRef.current =
      event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    setBoxMenu({
      x: event.clientX,
      y: event.clientY,
      viewWeek: row.carry?.sourceWeekOf ?? viewWeek ?? weekOf,
      viewDay: row.carry?.sourceDay ?? day,
      rowId: boardRowId(row),
    });
  }

  function setBoardRowDone(
    day: DayKey,
    row: DayBoardRow,
    done: boolean,
    explicitWeek?: string,
  ) {
    const rowDone = rowSortKey(row, csWeek).done;
    if (rowDone === done) return;
    const writeWeek =
      row.carry?.sourceWeekOf ?? explicitWeek ?? weekOf;
    switch (row.kind) {
      case "event":
        void toggleEventBox(row.item.id);
        break;
      case "cs":
        void toggleCs234Item(row.item.id);
        break;
      case "routine":
        void toggleRecurringTodo(row.item.todoId, writeWeek);
        break;
      case "reminder":
        void toggleReminder(row.item.reminderId);
        break;
      case "study": {
        const children = row.item.sessionChildren;
        if (children && children.length > 0) {
          patchStudySessionsDone(
            row.item.planId,
            children.map((child) => ({
              sessionId: child.sessionId,
              done,
            })),
          );
          break;
        }
        void studyPlannerApi.toggleSessionDone(
          row.item.planId,
          row.item.sessionId,
        );
        break;
      }
      case "task":
        toggleTask(row.carry?.sourceDay ?? day, row.item.id, writeWeek);
        break;
    }
  }

  function toggleBoardRow(day: DayKey, row: DayBoardRow) {
    const rowDone = rowSortKey(row, csWeek).done;
    const subs = subboxesFor(row);
    if (!rowDone && subs.some((sub) => !sub.done)) {
      setRowSubboxes(
        row,
        day,
        subs.map((sub) => ({ ...sub, done: true })),
      );
    }
    setBoardRowDone(day, row, !rowDone);
  }

  /** Persist sub-boxes and roll the parent checkbox up/down with them. */
  function commitRowSubboxes(
    row: DayBoardRow,
    day: DayKey,
    next: SubBox[],
    explicitWeek?: string,
  ) {
    const parentDone = rowSortKey(row, csWeek).done;
    setRowSubboxes(row, day, next, explicitWeek);
    if (next.length === 0) return;
    if (next.every((sub) => sub.done)) {
      setBoardRowDone(day, row, true, explicitWeek);
    } else if (parentDone) {
      setBoardRowDone(day, row, false, explicitWeek);
    }
  }

  function sprintCandidatesForDay(day: DayKey): SprintCandidate[] {
    return sprintCandidatesFromRows(sortedDayRows(day));
  }

  function completeSprintSplit(day: DayKey, split: SprintSplit) {
    const rows = sortedDayRows(day);
    const row = rows.find((r) => boardRowId(r) === split.rowId);
    if (!row) return;
    if (split.subId) {
      const subs = subboxesFor(row);
      const next = subs.map((sub) =>
        sub.id === split.subId ? { ...sub, done: true } : sub,
      );
      commitRowSubboxes(row, day, next);
      return;
    }
    if (!rowSortKey(row, csWeek).done) {
      toggleBoardRow(day, row);
    }
  }

  function removeReminderPin(day: DayKey, reminderId: string) {
    updatePlan((prev) => {
      const list = (prev.pinnedReminders?.[day] ?? []).filter(
        (id) => id !== reminderId,
      );
      const pinnedReminders = { ...(prev.pinnedReminders ?? {}) };
      if (list.length > 0) pinnedReminders[day] = list;
      else delete pinnedReminders[day];
      return {
        ...prev,
        pinnedReminders:
          Object.keys(pinnedReminders).length > 0 ? pinnedReminders : undefined,
      };
    });
  }

  const menuRow = (() => {
    if (!boxMenu) return null;
    const rows =
      boxMenu.viewWeek === weekOf
        ? sortedDayRows(boxMenu.viewDay)
        : sortedDayRowsForWeek(
            boxMenu.viewWeek,
            planForWeek(boxMenu.viewWeek),
            boxMenu.viewDay,
          );
    return (
      rows.find((row) => boardRowId(row) === boxMenu.rowId && !row.carry) ??
      rows.find((row) => boardRowId(row) === boxMenu.rowId) ??
      null
    );
  })();
  const menuActions = menuRow ? boxActionState(menuRow) : null;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-20 sm:px-6">
      {loadState === "error" && (
        <p className="mb-4 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Could not read saved data. Loaded your strategy seed for this week.
        </p>
      )}

      <section className="mb-10 animate-rise">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-2 text-sm font-medium tracking-wide text-seafoam uppercase">
              {personal
                ? personalWeekEyebrow(formatWeekLabel(plan.weekOf))
                : `Week of ${formatWeekLabel(plan.weekOf)}`}
            </p>
            <h2 className="font-heading text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              Your strategy board
            </h2>
            <HelperText className="mt-2 max-w-xl text-muted-foreground">
              Finish the boxes → you’re on track. Saved on this device — edit
              freely.
            </HelperText>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`text-xs transition-opacity ${savedFlash ? "opacity-100" : "opacity-0"}`}
              aria-live="polite"
            >
              Saved
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => goToWeek(shiftWeek(plan.weekOf, -1))}
              aria-label="Previous week"
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => goToWeek(formatWeekOf(startOfWeek()))}
            >
              This week
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => goToWeek(shiftWeek(plan.weekOf, 1))}
              aria-label="Next week"
            >
              <ChevronRight />
            </Button>
          </div>
        </div>
        <div className="mt-4 h-px w-full origin-left bg-gradient-to-r from-seafoam via-glow/70 to-transparent animate-draw-line" />

        {plan.tags.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {plan.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-md border border-border/80 bg-card/70 px-2.5 py-1 text-xs font-medium text-ink"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        <p className="mt-3 text-sm text-muted-foreground">
          {totalTasks === 0
            ? "No priorities yet — add your first task below."
            : `${doneTasks} of ${totalTasks} boxes done`}
        </p>
      </section>

      <section className="mb-10 animate-rise-delay-1">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <button
            type="button"
            onClick={() => setThisWeekOpen((v) => !v)}
            aria-expanded={thisWeekOpen}
            className="flex items-center gap-2 text-left"
          >
            <ChevronDown
              className={`size-5 shrink-0 text-muted-foreground transition-transform ${
                thisWeekOpen ? "" : "-rotate-90"
              }`}
              aria-hidden
            />
            <h3 className="font-heading text-2xl font-semibold text-ink">
              This week
            </h3>
            {!thisWeekOpen && weekDues.length > 0 ? (
              <span className="text-sm text-muted-foreground">
                {weekDues.length}
              </span>
            ) : null}
          </button>
          <Link
            href="/calendar"
            className="text-sm font-medium text-seafoam hover:underline"
          >
            Open calendar
          </Link>
        </div>
        {thisWeekOpen ? (
          weekDues.length === 0 ? (
            <p className="rounded-xl border border-border/70 bg-card/65 px-4 py-3 text-sm text-muted-foreground backdrop-blur-sm">
              No dues this week. Add or edit dates in the calendar.
            </p>
          ) : (
            <ul className="space-y-2">
              {weekDues.map((d: DueEventInstance) => {
                const dayLabel = new Date(
                  `${d.instanceDate}T12:00:00`,
                ).toLocaleDateString("en-US", {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                });
                return (
                  <li key={`${d.seriesId}:${d.instanceDate}`}>
                    <Link
                      href={calendarHrefForEvent(d.seriesId, d.instanceDate)}
                      className="block rounded-xl border border-border/70 bg-card/65 px-4 py-3 backdrop-blur-sm transition-colors hover:border-seafoam/50"
                    >
                      <p
                        className="text-xs font-semibold tracking-wider uppercase"
                        style={{ color: dueCourseColor(d.course) }}
                      >
                        {d.course} · {dayLabel}
                        {d.recurrence?.frequency === "custom"
                          ? " · custom"
                          : d.recurrence
                            ? " · weekly"
                            : ""}
                      </p>
                      <p className="font-medium text-ink">{d.title}</p>
                      {d.startTime ? (
                        <p className="text-sm text-muted-foreground">
                          {formatTimeRange(d.startTime, d.endTime)}
                        </p>
                      ) : null}
                      {d.detail ? (
                        <p className="text-sm text-muted-foreground">
                          {d.detail}
                        </p>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )
        ) : null}
      </section>

      <section className="mb-12 animate-rise-delay-2">
        <h3 className="mb-4 font-heading text-2xl font-semibold text-ink">
          Daily checklist
        </h3>
        <div className="grid gap-4">
          {DAYS.map((day) => {
            const dayRows = sortedDayRows(day.key);
            const meta = plan.dayMeta?.[day.key];
            const timingTasks: DayTimingTask[] = dayRows.map((row) => {
              const subs = subboxesFor(row);
              if (subs.length > 0) {
                return {
                  id: boardRowId(row),
                  text: boardRowLabel(row),
                  done: subs.every((sub) => sub.done),
                  estimateMinutes: subBoxEstimateSum(subs),
                  remainingEstimateMinutes: subBoxRemainingEstimateSum(subs),
                };
              }
              return {
                id: boardRowId(row),
                text: boardRowLabel(row),
                done: rowSortKey(row, csWeek).done,
                estimateMinutes: estimateMinutesFor(row),
              };
            });
            const isMoving = moveDay === day.key;
            const collapseCompleted = completedDisplay === "collapse";
            const completedRows = collapseCompleted
              ? dayRows.filter((row) => rowSortKey(row, csWeek).done)
              : [];
            const listRows = collapseCompleted
              ? dayRows.filter((row) => !rowSortKey(row, csWeek).done)
              : dayRows;
            const showCompleted = showCompletedByDay[day.key] === true;
            const displayRows =
              collapseCompleted && showCompleted
                ? [...listRows, ...completedRows]
                : listRows;
            const firstCompletedId =
              collapseCompleted && showCompleted && completedRows[0]
                ? boardRowId(completedRows[0])
                : null;
            const orderedIds = listRows.map(boardRowId);
            const doneCount = dayRows.filter((row) =>
              rowSortKey(row, csWeek).done,
            ).length;
            const totalCount = dayRows.length;
            const hasAny = totalCount > 0;
            return (
              <div
                key={day.key}
                className="relative z-0 flex min-w-0 flex-col rounded-2xl border border-border/70 bg-card/65 p-4 backdrop-blur-sm transition-colors hover:border-seafoam/40 has-[[aria-expanded=true]]:z-50"
              >
                <div className="mb-3 flex items-start gap-2">
                  <h4 className="min-w-0 flex-1 font-heading text-lg font-semibold text-ink">
                    {day.label}
                  </h4>
                  <div className="flex shrink-0 items-center gap-2">
                    <DayTimingSummary
                      tasks={timingTasks}
                      fixedStart={meta?.fixedStart}
                      breakMinutes={meta?.breakMinutes}
                      onFixedStartChange={(value) =>
                        updateDayTiming(day.key, { fixedStart: value })
                      }
                      onBreakMinutesChange={(value) =>
                        updateDayTiming(day.key, { breakMinutes: value })
                      }
                    />
                    <SprintStartButton
                      disabled={!hasAny || Boolean(sprintRun)}
                      onClick={() => setSprintPickDay(day.key)}
                    />
                    <span className="text-xs text-muted-foreground">
                      {doneCount}/{totalCount}
                    </span>
                    {collapseCompleted && completedRows.length > 0 && (
                      <Button
                        type="button"
                        variant={showCompleted ? "secondary" : "ghost"}
                        size="sm"
                        onClick={() =>
                          setShowCompletedByDay((cur) => ({
                            ...cur,
                            [day.key]: !showCompleted,
                          }))
                        }
                        aria-pressed={showCompleted}
                        aria-label={
                          showCompleted
                            ? `Hide completed boxes for ${day.label}`
                            : `Show completed boxes for ${day.label}`
                        }
                        title={
                          showCompleted
                            ? "Hide completed"
                            : `Show completed (${completedRows.length})`
                        }
                        className="h-7 gap-1 px-2 text-xs"
                      >
                        {showCompleted ? (
                          <EyeOff className="size-3.5" />
                        ) : (
                          <Eye className="size-3.5" />
                        )}
                        {completedRows.length}
                      </Button>
                    )}
                    {listRows.length > 1 && (
                      <Button
                        type="button"
                        variant={isMoving ? "secondary" : "ghost"}
                        size="sm"
                        onClick={() => {
                          setMoveDay((cur) =>
                            cur === day.key ? null : day.key,
                          );
                          setDragTaskId(null);
                          setDragHeight(0);
                          setDropIndicator(null);
                        }}
                        aria-pressed={isMoving}
                        className="h-7 gap-1 px-2 text-xs"
                      >
                        <Move className="size-3.5" />
                        {isMoving ? "Done" : "Move"}
                      </Button>
                    )}
                  </div>
                </div>

                {!hasAny ? (
                  <p className="mb-3 text-sm text-muted-foreground">
                    Empty day — keep it light or add one priority.
                  </p>
                ) : displayRows.length === 0 && collapseCompleted ? (
                  <p className="mb-3 text-sm font-medium text-emerald-700">
                    All boxes complete!
                  </p>
                ) : displayRows.length > 0 ? (
                  <ul className="mb-3 space-y-2">
                    {displayRows.map((row) => {
                      const rowId = boardRowId(row);
                      const rowLabel = boardRowLabel(row);
                      const rowDone = rowSortKey(row, csWeek).done;
                      const rowShell = {
                        rowId,
                        label: rowLabel,
                        isMoving: isMoving && !(collapseCompleted && rowDone),
                        dragTaskId,
                        dragHeight,
                        dropIndicator,
                        orderedIds,
                        setDragTaskId,
                        setDragHeight,
                        setDropIndicator,
                        onReorder: (
                          fromId: string,
                          toId: string,
                          edge: "before" | "after",
                        ) => reorderBox(day.key, fromId, toId, edge),
                        onContextMenu: (event: ReactMouseEvent<HTMLLIElement>) =>
                          openBoxMenu(event, day.key, row),
                        header:
                          firstCompletedId != null &&
                          rowId === firstCompletedId ? (
                            <li className="list-none pt-1">
                              <p className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                                Completed ({completedRows.length})
                              </p>
                            </li>
                          ) : null,
                      };
                      const subs = subboxesFor(row);
                      const showSubs = subs.length > 0;
                      const subOpen = isSubBoxListOpen(rowId, subs, openSubs);
                      const subLeading = showSubs ? (
                        <SubBoxToggle
                          count={subs.length}
                          open={subOpen}
                          onToggle={() =>
                            setOpenSubs((cur) => ({
                              ...cur,
                              [rowId]: !isSubBoxListOpen(rowId, subs, cur),
                            }))
                          }
                        />
                      ) : null;
                      const subFooter =
                        showSubs && subOpen ? (
                          <div className="mt-1 ml-7 border-l border-seafoam/40 pl-2.5">
                            <SubBoxList
                              listKey={rowId}
                              items={subs}
                              onChange={(next) =>
                                commitRowSubboxes(row, day.key, next)
                              }
                              pendingEditId={
                                subFocus?.rowId === rowId
                                  ? (subFocus.editId ?? null)
                                  : null
                              }
                              onPendingHandled={() =>
                                setSubFocus((cur) =>
                                  cur?.rowId === rowId
                                    ? { rowId: cur.rowId }
                                    : cur,
                                )
                              }
                            />
                          </div>
                        ) : null;
                      const parentEstimateReadOnly = subs.length > 0;
                      const rowShellWithSubs = {
                        ...rowShell,
                        leading: subLeading,
                        footer: subFooter,
                      };

                      if (row.kind === "event") {
                        const item = row.item;
                        const timeNote =
                          item.startTime != null
                            ? formatTimeRange(item.startTime, item.endTime)
                            : null;
                        return (
                          <BoardRowLi key={rowId} {...rowShellWithSubs}>
                            <Checkbox
                              checked={item.done}
                              onCheckedChange={() =>
                                toggleBoardRow(day.key, row)
                              }
                              className="mt-0.5"
                              aria-label={`Mark ${item.text} complete`}
                            />
                            <span
                              className={`min-w-0 flex-1 text-sm leading-snug ${
                                item.done ? "line-through" : ""
                              }`}
                            >
                              <TaskTagPrefixes
                                tags={item.tags}
                                dimmed={item.done}
                                separator={Boolean(item.text)}
                              />
                              <span
                                className={
                                  item.done
                                    ? "text-muted-foreground"
                                    : "text-foreground"
                                }
                              >
                                {item.text}
                                {timeNote ? (
                                  <span className="ml-1.5 text-xs text-muted-foreground">
                                    ({timeNote})
                                  </span>
                                ) : null}
                                <Link
                                  href={calendarHrefForEvent(
                                    item.sourceEventId,
                                    item.instanceDate,
                                  )}
                                  className="ml-1.5 inline-flex shrink-0 align-middle text-seafoam no-underline hover:opacity-80"
                                  aria-label="Open in calendar"
                                  title="Open in calendar"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <ExternalLink className="size-3.5" />
                                </Link>
                                {carryFromNote(row)}
                              </span>
                            </span>
                            <TaskEstimateInput
                              minutes={estimateMinutesFor(row)}
                              dimmed={item.done}
                              readOnly={parentEstimateReadOnly}
                              onChange={(minutes) =>
                                setRowEstimate(row, day.key, minutes)
                              }
                            />
                            {row.carry ? (
                              <button
                                type="button"
                                onClick={() => removeCarry(day.key, row)}
                                title="Remove from today"
                                className="text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
                              >
                                Remove
                              </button>
                            ) : row.item.sourceRuleId === "appear" ? (
                              <button
                                type="button"
                                onClick={() =>
                                  removeRecurringInstance(row, day.key)
                                }
                                title="Remove this occurrence only"
                                className="text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
                              >
                                Remove
                              </button>
                            ) : (
                              <RemoveSlotSpacer />
                            )}
                          </BoardRowLi>
                        );
                      }

                      if (row.kind === "cs") {
                        const item = row.item;
                        const noteWeek = row.carry
                          ? csWeekNumberForBoardWeek(row.carry.sourceWeekOf)
                          : csWeek;
                        const note =
                          noteWeek != null
                            ? dueNoteForWeek(item, noteWeek)
                            : item.dueNote;
                        const label = personal
                          ? `${personalCsBoardPrefix()} | ${item.label}`
                          : item.label;
                        const tags = csBoardTags(item, noteWeek);
                        return (
                          <BoardRowLi key={rowId} {...rowShellWithSubs}>
                            <Checkbox
                              checked={item.done}
                              onCheckedChange={() =>
                                toggleBoardRow(day.key, row)
                              }
                              className="mt-0.5"
                              aria-label={`Mark ${label} complete`}
                            />
                            <span
                              className={`min-w-0 flex-1 text-sm leading-snug ${
                                item.done ? "line-through" : ""
                              }`}
                            >
                              <TaskTagPrefixes
                                tags={tags}
                                dimmed={item.done}
                              />
                              <span
                                className={
                                  item.done
                                    ? "text-muted-foreground"
                                    : "text-foreground"
                                }
                              >
                                {item.label}
                                {note ? (
                                  <span className="ml-1.5 text-xs text-muted-foreground">
                                    ({note})
                                  </span>
                                ) : null}
                                {carryFromNote(row)}
                              </span>
                            </span>
                            <TaskEstimateInput
                              minutes={estimateMinutesFor(row)}
                              dimmed={item.done}
                              readOnly={parentEstimateReadOnly}
                              onChange={(minutes) =>
                                setRowEstimate(row, day.key, minutes)
                              }
                            />
                            {row.carry ? (
                              <button
                                type="button"
                                onClick={() => removeCarry(day.key, row)}
                                title="Remove from today"
                                className="text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
                              >
                                Remove
                              </button>
                            ) : (
                              <RemoveSlotSpacer />
                            )}
                          </BoardRowLi>
                        );
                      }

                      if (row.kind === "reminder") {
                        const item = row.item;
                        return (
                          <BoardRowLi key={rowId} {...rowShellWithSubs}>
                            <Checkbox
                              checked={item.done}
                              onCheckedChange={() =>
                                toggleBoardRow(day.key, row)
                              }
                              className="mt-0.5"
                              aria-label={`Mark ${visibleTaskText(item.text) || "reminder"} complete`}
                            />
                            <span
                              className={`min-w-0 flex-1 text-sm leading-snug ${
                                item.done ? "line-through" : ""
                              }`}
                            >
                              <TaskTagPrefixes
                                tags={item.tags}
                                dimmed={item.done}
                                separator={Boolean(item.text)}
                              />
                              <BoxText
                                text={item.text}
                                dimmed={item.done}
                                onChange={(text) =>
                                  setOwnedBoxText(day.key, row, text)
                                }
                              />
                            </span>
                            <TaskEstimateInput
                              minutes={estimateMinutesFor(row)}
                              dimmed={item.done}
                              readOnly={parentEstimateReadOnly}
                              onChange={(minutes) =>
                                setRowEstimate(row, day.key, minutes)
                              }
                            />
                            <button
                              type="button"
                              onClick={() =>
                                removeReminderPin(day.key, item.reminderId)
                              }
                              title="Remove from today"
                              className="text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
                            >
                              Remove
                            </button>
                          </BoardRowLi>
                        );
                      }

                      if (row.kind === "study") {
                        const item = row.item;
                        return (
                          <BoardRowLi key={rowId} {...rowShellWithSubs}>
                            <Checkbox
                              checked={item.done}
                              onCheckedChange={() =>
                                toggleBoardRow(day.key, row)
                              }
                              className="mt-0.5"
                              aria-label={`Mark ${item.text} complete`}
                            />
                            <span
                              className={`min-w-0 flex-1 text-sm leading-snug ${
                                item.done ? "line-through" : ""
                              }`}
                            >
                              <TaskTagPrefixes
                                tags={item.tags}
                                dimmed={item.done}
                                separator={Boolean(item.text)}
                              />
                              <span
                                className={
                                  item.done
                                    ? "text-muted-foreground"
                                    : "text-foreground"
                                }
                              >
                                {item.text}
                                {item.url ? (
                                  <a
                                    href={item.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    aria-label="Open link"
                                    title="Open link"
                                    className="ml-1.5 inline-flex shrink-0 align-middle text-seafoam no-underline hover:opacity-80"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <ExternalLink className="size-3.5" />
                                  </a>
                                ) : null}
                                {carryFromNote(row)}
                              </span>
                            </span>
                            <TaskEstimateInput
                              minutes={estimateMinutesFor(row)}
                              dimmed={item.done}
                              readOnly={parentEstimateReadOnly}
                              onChange={(minutes) =>
                                setRowEstimate(row, day.key, minutes)
                              }
                            />
                            {row.carry ? (
                              <button
                                type="button"
                                onClick={() => removeCarry(day.key, row)}
                                title="Remove from today"
                                className="text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
                              >
                                Remove
                              </button>
                            ) : (
                              <RemoveSlotSpacer />
                            )}
                          </BoardRowLi>
                        );
                      }

                      if (row.kind === "routine") {
                        const item = row.item;
                        const timeNote =
                          item.startTime != null
                            ? formatTimeRange(item.startTime, item.endTime)
                            : null;
                        const isEditing =
                          editingTask?.day === day.key &&
                          editingTask.id === item.id &&
                          editingTask.source === "routine";
                        const timeSubtitle = timeNote ? (
                          <span className="ml-1.5 text-xs text-muted-foreground">
                            ({timeNote})
                          </span>
                        ) : null;
                        return (
                          <BoardRowLi key={rowId} {...rowShellWithSubs}>
                            <Checkbox
                              checked={item.done}
                              onCheckedChange={() =>
                                toggleBoardRow(day.key, row)
                              }
                              className="mt-0.5"
                              aria-label={`Mark ${visibleTaskText(item.text) || "box"} complete`}
                            />
                            {isEditing ? (
                              <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-1.5 gap-y-1">
                                {editingTask.tags.length > 0 && (
                                  <span className="shrink-0 pt-1 text-sm leading-snug">
                                    <TaskTagPrefixes
                                      tags={editingTask.tags}
                                      separator={false}
                                      selectedTagIndex={selectedTagIndex}
                                      onTagClick={(_id, index) =>
                                        setSelectedTagIndex((cur) =>
                                          cur === index ? null : index,
                                        )
                                      }
                                    />
                                  </span>
                                )}
                                <BoardLocalInput
                                  autoFocus
                                  value={editingTask.value}
                                  syncNonce={editSyncNonce}
                                  onLiveValue={onEditingLiveValue}
                                  onKeyDown={(e) => {
                                    const inputValue = e.currentTarget.value;
                                    if (
                                      handleTimeChipKey(e, {
                                        key: `edit:${editingTask.id}`,
                                        value: inputValue,
                                        time: editingTask.time,
                                        undoRef: timeChipUndoRef,
                                        onChange: ({ value, time }) => {
                                          tagChipUndoRef.current = null;
                                          durationChipUndoRef.current = null;
                                          patchEditingValue(value, { time });
                                        },
                                      })
                                    ) {
                                      return;
                                    }
                                    if (
                                      handleDurationChipKey(e, {
                                        key: `edit:${editingTask.id}`,
                                        value: inputValue,
                                        estimateMinutes:
                                          editingTask.estimateMinutes,
                                        undoRef: durationChipUndoRef,
                                        onChange: ({
                                          value,
                                          estimateMinutes,
                                        }) => {
                                          tagChipUndoRef.current = null;
                                          timeChipUndoRef.current = null;
                                          const cur = editingTaskRef.current;
                                          if (!cur) return;
                                          patchEditingValue(value);
                                          applyEditingDuration(
                                            cur,
                                            estimateMinutes,
                                          );
                                        },
                                      })
                                    ) {
                                      return;
                                    }
                                    if (
                                      applyEditTagChipKey(
                                        e,
                                        `edit:${editingTask.id}`,
                                        inputValue,
                                        editingTask.tags,
                                        ({ value, tags }) => {
                                          timeChipUndoRef.current = null;
                                          durationChipUndoRef.current = null;
                                          patchEditingValue(value, { tags });
                                        },
                                      )
                                    ) {
                                      return;
                                    }
                                    if (
                                      handleTaskLinkKey(
                                        e,
                                        inputValue,
                                        (value) => patchEditingValue(value),
                                        () => {
                                          suppressEditBlurRef.current = true;
                                        },
                                        () => {
                                          suppressEditBlurRef.current = false;
                                        },
                                      )
                                    ) {
                                      return;
                                    }
                                    if (e.key === "Enter" && e.shiftKey) {
                                      e.preventDefault();
                                      const week =
                                        editingTask.sourceWeekOf ?? weekOf;
                                      const id = editingTask.id;
                                      commitEditTask();
                                      addSubBox(week, id, "", row);
                                      return;
                                    }
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      commitEditTask();
                                    } else if (e.key === "Escape") {
                                      e.preventDefault();
                                      cancelEditTask();
                                    }
                                  }}
                                  aria-label="Edit box text"
                                  className="h-7 min-w-0 flex-1 basis-28 bg-background/90 text-sm"
                                />
                                <EditingTimeChip
                                  time={editingTask.time}
                                  onEdit={editStoredTime}
                                />
                                <BoxTagPicker
                                  tags={editingTask.tags}
                                  onChange={(tags) => {
                                    tagChipUndoRef.current = null;
                                    timeChipUndoRef.current = null;
                                    durationChipUndoRef.current = null;
                                    setSelectedTagIndex(null);
                                    setEditingTags(tags);
                                  }}
                                />
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={cancelEditTask}
                                >
                                  Cancel
                                </Button>
                              </div>
                            ) : (
                              <div
                                tabIndex={0}
                                onClick={(event) => {
                                  const target = event.target;
                                  if (
                                    target instanceof Element &&
                                    target.closest("a")
                                  ) {
                                    return;
                                  }
                                  const selection = window.getSelection();
                                  if (selection && !selection.isCollapsed) return;
                                  beginEditRoutine(
                                    day.key,
                                    item,
                                    estimateMinutesFor(row),
                                  );
                                }}
                                onKeyDown={(event) => {
                                  if (event.target !== event.currentTarget) return;
                                  if (event.key !== "Enter" && event.key !== " ") return;
                                  event.preventDefault();
                                  beginEditRoutine(
                                    day.key,
                                    item,
                                    estimateMinutesFor(row),
                                  );
                                }}
                                className={`min-w-0 flex-1 cursor-text break-words rounded-sm text-left text-sm leading-snug outline-none hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring/50 ${
                                  item.done ? "line-through" : ""
                                }`}
                              >
                                <TaskTagPrefixes
                                  tags={item.tags}
                                  dimmed={item.done}
                                  separator={Boolean(item.text)}
                                />
                                <BoxText
                                  text={
                                    item.startTime
                                      ? detachBoardTime(item.text).text
                                      : item.text
                                  }
                                  dimmed={item.done}
                                  onChange={(text) =>
                                    setOwnedBoxText(day.key, row, text)
                                  }
                                />
                                {timeSubtitle}
                                {carryFromNote(row)}
                              </div>
                            )}
                            <TaskEstimateInput
                              minutes={
                                isEditing
                                  ? (editingTask.estimateMinutes ?? undefined)
                                  : estimateMinutesFor(row)
                              }
                              dimmed={item.done}
                              readOnly={parentEstimateReadOnly}
                              onChange={(minutes) => {
                                if (isEditing) {
                                  const cur = editingTaskRef.current;
                                  if (!cur) return;
                                  applyEditingDuration(cur, minutes ?? null);
                                  return;
                                }
                                setRowEstimate(row, day.key, minutes);
                              }}
                            />
                            {row.carry ? (
                              <button
                                type="button"
                                onClick={() => removeCarry(day.key, row)}
                                title="Remove from today"
                                className="text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
                              >
                                Remove
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  removeRecurringInstance(row, day.key)
                                }
                                title="Remove this week only"
                                className="text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
                              >
                                Remove
                              </button>
                            )}
                          </BoardRowLi>
                        );
                      }

                      const task = row.item;
                      const isEditingTask =
                        editingTask?.day === day.key &&
                        editingTask.id === task.id &&
                        editingTask.source === "task";
                      return (
                        <BoardRowLi key={rowId} {...rowShellWithSubs}>
                          <Checkbox
                            checked={task.done}
                            onCheckedChange={() =>
                              toggleBoardRow(day.key, row)
                            }
                            className="mt-0.5"
                            aria-label={`Mark ${visibleTaskText(taskBodyText(task))} complete`}
                          />
                          {isEditingTask ? (
                              <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-1.5 gap-y-1">
                              {editingTask.tags.length > 0 && (
                                <span className="shrink-0 pt-1 text-sm leading-snug">
                                  <TaskTagPrefixes
                                    tags={editingTask.tags}
                                    separator={false}
                                    selectedTagIndex={selectedTagIndex}
                                    onTagClick={(_id, index) =>
                                      setSelectedTagIndex((cur) =>
                                        cur === index ? null : index,
                                      )
                                    }
                                  />
                                </span>
                              )}
                              <BoardLocalInput
                                autoFocus
                                value={editingTask.value}
                                syncNonce={editSyncNonce}
                                onLiveValue={onEditingLiveValue}
                                onKeyDown={(e) => {
                                  const inputValue = e.currentTarget.value;
                                  if (
                                    handleTimeChipKey(e, {
                                      key: `edit:${editingTask.id}`,
                                      value: inputValue,
                                      time: editingTask.time,
                                      undoRef: timeChipUndoRef,
                                      onChange: ({ value, time }) => {
                                        tagChipUndoRef.current = null;
                                        durationChipUndoRef.current = null;
                                        patchEditingValue(value, { time });
                                      },
                                    })
                                  ) {
                                    return;
                                  }
                                  if (
                                    handleDurationChipKey(e, {
                                      key: `edit:${editingTask.id}`,
                                      value: inputValue,
                                      estimateMinutes:
                                        editingTask.estimateMinutes,
                                      undoRef: durationChipUndoRef,
                                      onChange: ({
                                        value,
                                        estimateMinutes,
                                      }) => {
                                        tagChipUndoRef.current = null;
                                        timeChipUndoRef.current = null;
                                        const cur = editingTaskRef.current;
                                        if (!cur) return;
                                        patchEditingValue(value);
                                        applyEditingDuration(
                                          cur,
                                          estimateMinutes,
                                        );
                                      },
                                    })
                                  ) {
                                    return;
                                  }
                                  if (
                                    applyEditTagChipKey(
                                      e,
                                      `edit:${editingTask.id}`,
                                      inputValue,
                                      editingTask.tags,
                                      ({ value, tags }) => {
                                        timeChipUndoRef.current = null;
                                        durationChipUndoRef.current = null;
                                        patchEditingValue(value, { tags });
                                      },
                                    )
                                  ) {
                                    return;
                                  }
                                  if (
                                    handleTaskLinkKey(
                                      e,
                                      inputValue,
                                      (value) => patchEditingValue(value),
                                      () => {
                                        suppressEditBlurRef.current = true;
                                      },
                                      () => {
                                        suppressEditBlurRef.current = false;
                                      },
                                    )
                                  ) {
                                    return;
                                  }
                                  if (e.key === "Enter" && e.shiftKey) {
                                    e.preventDefault();
                                    const week = editingTask.sourceWeekOf ?? weekOf;
                                    const id = editingTask.id;
                                    commitEditTask();
                                    addSubBox(week, id, "", row);
                                    return;
                                  }
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    commitEditTask();
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    cancelEditTask();
                                  }
                                }}
                                aria-label="Edit box text"
                                className="h-7 min-w-0 flex-1 basis-28 bg-background/90 text-sm"
                              />
                              <EditingTimeChip
                                time={editingTask.time}
                                onEdit={editStoredTime}
                              />
                              <BoxTagPicker
                                tags={editingTask.tags}
                                onChange={(tags) => {
                                  tagChipUndoRef.current = null;
                                  timeChipUndoRef.current = null;
                                  durationChipUndoRef.current = null;
                                  setSelectedTagIndex(null);
                                  setEditingTags(tags);
                                }}
                              />
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={cancelEditTask}
                              >
                                Cancel
                              </Button>
                            </div>
                          ) : (
                            <div
                              tabIndex={0}
                              onClick={(event) => {
                                const target = event.target;
                                if (
                                  target instanceof Element &&
                                  target.closest("a")
                                ) {
                                  return;
                                }
                                const selection = window.getSelection();
                                if (selection && !selection.isCollapsed) return;
                                beginEditTask(day.key, task, row.carry);
                              }}
                              onKeyDown={(event) => {
                                if (event.target !== event.currentTarget) return;
                                if (event.key !== "Enter" && event.key !== " ") {
                                  return;
                                }
                                event.preventDefault();
                                beginEditTask(day.key, task, row.carry);
                              }}
                              className={`min-w-0 flex-1 cursor-text break-words rounded-sm text-left text-sm leading-snug outline-none hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring/50 ${
                                task.done ? "line-through" : ""
                              }`}
                            >
                              <TaskTagPrefixes
                                tags={task.tags}
                                dimmed={task.done}
                                separator={Boolean(taskBodyText(task))}
                              />
                              <BoxText
                                text={
                                  task.startTime
                                    ? detachBoardTime(taskBodyText(task)).text
                                    : taskBodyText(task)
                                }
                                dimmed={task.done}
                                onChange={(text) =>
                                  setOwnedBoxText(day.key, row, text)
                                }
                              />
                              {task.startTime ? (
                                <span className="ml-1.5 text-xs text-muted-foreground">
                                  ({formatTimeRange(task.startTime, task.endTime)})
                                </span>
                              ) : null}
                              {carryFromNote(row)}
                            </div>
                          )}
                          <TaskEstimateInput
                            minutes={
                              isEditingTask
                                ? (editingTask?.estimateMinutes ?? undefined)
                                : estimateMinutesFor(row)
                            }
                            dimmed={task.done}
                            readOnly={parentEstimateReadOnly}
                            onChange={(minutes) => {
                              if (isEditingTask) {
                                const cur = editingTaskRef.current;
                                if (!cur) return;
                                applyEditingDuration(cur, minutes ?? null);
                                return;
                              }
                              setRowEstimate(row, day.key, minutes);
                            }}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              row.carry
                                ? removeCarry(day.key, row)
                                : removeTask(day.key, task.id)
                            }
                            title={row.carry ? "Remove from today" : undefined}
                            className="text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive"
                          >
                            Remove
                          </button>
                        </BoardRowLi>
                      );
                    })}
                  </ul>
                ) : null}


                <div className="mt-auto flex min-w-0 flex-wrap items-center gap-2">
                  {draftTags[day.key].length > 0 && (
                    <span className="hidden shrink-0 text-sm leading-snug sm:inline">
                      <TaskTagPrefixes
                        tags={draftTags[day.key]}
                        separator={false}
                        selectedTagIndex={selectedTagIndex}
                        onTagClick={(_id, index) =>
                          setSelectedTagIndex((cur) =>
                            cur === index ? null : index,
                          )
                        }
                      />
                    </span>
                  )}
                  <BoardLocalInput
                    value={drafts[day.key]}
                    syncNonce={draftSyncNonce[day.key]}
                    onLiveValue={(value) => onDraftLiveValue(day.key, value)}
                    onKeyDown={(e) => {
                      const inputValue = e.currentTarget.value;
                      if (
                        handleTimeChipKey(e, {
                          key: `draft:${day.key}`,
                          value: inputValue,
                          time: draftTimes[day.key],
                          undoRef: timeChipUndoRef,
                          onChange: ({ value, time }) => {
                            tagChipUndoRef.current = null;
                            durationChipUndoRef.current = null;
                            draftsLiveRef.current = {
                              ...draftsLiveRef.current,
                              [day.key]: value,
                            };
                            setDrafts((d) => ({ ...d, [day.key]: value }));
                            setDraftTimes((d) => ({ ...d, [day.key]: time }));
                            setDraftSyncNonce((n) => ({
                              ...n,
                              [day.key]: n[day.key] + 1,
                            }));
                          },
                        })
                      ) {
                        return;
                      }
                      if (
                        handleDurationChipKey(e, {
                          key: `draft:${day.key}`,
                          value: inputValue,
                          estimateMinutes: draftEstimates[day.key],
                          undoRef: durationChipUndoRef,
                          onChange: ({ value, estimateMinutes }) => {
                            tagChipUndoRef.current = null;
                            timeChipUndoRef.current = null;
                            draftsLiveRef.current = {
                              ...draftsLiveRef.current,
                              [day.key]: value,
                            };
                            setDrafts((d) => ({ ...d, [day.key]: value }));
                            setDraftEstimates((d) => ({
                              ...d,
                              [day.key]: estimateMinutes,
                            }));
                            setDraftSyncNonce((n) => ({
                              ...n,
                              [day.key]: n[day.key] + 1,
                            }));
                          },
                        })
                      ) {
                        return;
                      }
                      if (
                        applyEditTagChipKey(
                          e,
                          `draft:${day.key}`,
                          inputValue,
                          draftTags[day.key],
                          ({ value, tags }) => {
                            timeChipUndoRef.current = null;
                            durationChipUndoRef.current = null;
                            draftsLiveRef.current = {
                              ...draftsLiveRef.current,
                              [day.key]: value,
                            };
                            setDrafts((d) => ({ ...d, [day.key]: value }));
                            setDraftTags((d) => ({ ...d, [day.key]: tags }));
                            setDraftSyncNonce((n) => ({
                              ...n,
                              [day.key]: n[day.key] + 1,
                            }));
                          },
                        )
                      ) {
                        return;
                      }
                      if (
                        handleTaskLinkKey(e, inputValue, (value) => {
                          draftsLiveRef.current = {
                            ...draftsLiveRef.current,
                            [day.key]: value,
                          };
                          setDrafts((d) => ({ ...d, [day.key]: value }));
                        })
                      ) {
                        return;
                      }
                      if (e.key === "Enter" && e.shiftKey) {
                        e.preventDefault();
                        addDraftSubBox(day.key);
                        return;
                      }
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addTask(day.key);
                      }
                    }}
                    placeholder="Add box"
                    title="Shift+Enter adds a sub-box under the last box"
                    className="h-8 min-w-0 flex-1 basis-28 bg-background/80"
                  />
                  {draftTimes[day.key] ? (
                    <button
                      type="button"
                      title="Edit time"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        const time = draftTimes[day.key];
                        if (!time) return;
                        const label = formatTimeRange(
                          time.startTime,
                          time.endTime,
                        );
                        if (!label) return;
                        const chunk = `(${label})`;
                        const current = draftsLiveRef.current[day.key].trim();
                        const nextText = current
                          ? `${current} ${chunk}`
                          : chunk;
                        draftsLiveRef.current = {
                          ...draftsLiveRef.current,
                          [day.key]: nextText,
                        };
                        setDrafts((d) => ({
                          ...d,
                          [day.key]: nextText,
                        }));
                        setDraftTimes((d) => ({ ...d, [day.key]: null }));
                        timeChipUndoRef.current = null;
                      }}
                      className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
                    >
                      (
                      {formatTimeRange(
                        draftTimes[day.key]!.startTime,
                        draftTimes[day.key]!.endTime,
                      )}
                      )
                    </button>
                  ) : null}
                  {draftEstimates[day.key] ? (
                    <button
                      type="button"
                      title="Edit duration"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        const minutes = draftEstimates[day.key];
                        if (!minutes) return;
                        const chunk = `[${formatDuration(minutes)}]`;
                        const current = draftsLiveRef.current[day.key].trim();
                        const nextText = current
                          ? `${current} ${chunk}`
                          : chunk;
                        draftsLiveRef.current = {
                          ...draftsLiveRef.current,
                          [day.key]: nextText,
                        };
                        setDrafts((d) => ({
                          ...d,
                          [day.key]: nextText,
                        }));
                        setDraftEstimates((d) => ({ ...d, [day.key]: null }));
                        durationChipUndoRef.current = null;
                      }}
                      className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
                    >
                      [{formatDuration(draftEstimates[day.key]!)}]
                    </button>
                  ) : null}
                  <BoxTagPicker
                    tags={draftTags[day.key]}
                    onChange={(tags) => {
                      tagChipUndoRef.current = null;
                      setSelectedTagIndex(null);
                      setDraftTags((d) => ({ ...d, [day.key]: tags }));
                    }}
                  />
                  <Button
                    size="icon-sm"
                    variant="secondary"
                    onClick={() => addTask(day.key)}
                    aria-label={`Add priority for ${day.label}`}
                  >
                    <Plus />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="mb-10 animate-rise-delay-2">
        <button
          type="button"
          onClick={() => setMissedOpen((v) => !v)}
          aria-expanded={missedOpen}
          className="mb-4 flex items-center gap-2 text-left"
        >
          <ChevronDown
            className={`size-5 shrink-0 text-muted-foreground transition-transform ${
              missedOpen ? "" : "-rotate-90"
            }`}
            aria-hidden
          />
          <h3 className="font-heading text-2xl font-semibold text-ink">
            Missed
          </h3>
          {!missedOpen && missedBoxes.length > 0 ? (
            <span className="text-sm text-muted-foreground">
              {missedBoxes.length}
            </span>
          ) : null}
        </button>
        {missedOpen ? (
          missedBoxes.length === 0 ? (
            <p className="rounded-xl border border-border/70 bg-card/65 px-4 py-3 text-sm text-muted-foreground backdrop-blur-sm">
              No missed boxes from past days or weeks.
            </p>
          ) : (
            <ul className="space-y-2">
              {missedBoxes.map(({ key, weekOf: missedWeek, day, dateLabel, row, csWeek: missedCsWeek }) => {
                const tags = rowSortKey(row, missedCsWeek).tags;
                const label = boardRowLabel(row);
                const timeNote =
                  (row.kind === "event" ||
                    row.kind === "routine" ||
                    row.kind === "task") &&
                  row.item.startTime
                    ? formatTimeRange(row.item.startTime, row.item.endTime)
                    : null;
                const csNote =
                  row.kind === "cs" && missedCsWeek != null
                    ? dueNoteForWeek(row.item, missedCsWeek)
                    : row.kind === "cs"
                      ? row.item.dueNote
                      : null;
                const missedId = boardRowId(row);
                const missedSubs = subboxesFor(row, missedWeek);
                const showMissedSubs = missedSubs.length > 0;
                const missedSubsOpen = isSubBoxListOpen(
                  missedId,
                  missedSubs,
                  openSubs,
                );
                return (
                  <li
                    key={key}
                    onContextMenu={(event) =>
                      openBoxMenu(event, day, row, missedWeek)
                    }
                    className="flex items-start gap-3 rounded-xl border border-border/70 bg-card/65 px-4 py-3 backdrop-blur-sm"
                  >
                    {showMissedSubs ? (
                      <SubBoxToggle
                        count={missedSubs.length}
                        open={missedSubsOpen}
                        onToggle={() =>
                          setOpenSubs((cur) => ({
                            ...cur,
                            [missedId]: !isSubBoxListOpen(
                              missedId,
                              missedSubs,
                              cur,
                            ),
                          }))
                        }
                      />
                    ) : (
                      <span className="size-4 shrink-0" aria-hidden />
                    )}
                    <Checkbox
                      checked={false}
                      onCheckedChange={() =>
                        toggleMissedBox(missedWeek, day, row)
                      }
                      className="mt-0.5"
                      aria-label={`Mark ${label} complete`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-muted-foreground">
                        {dateLabel}
                      </p>
                      <p className="text-sm leading-snug text-foreground">
                        <TaskTagPrefixes tags={tags} separator={Boolean(label)} />
                        {canLinkBoardRow(row) ? (
                          <BoxText
                            text={label}
                            onChange={(text) => setOwnedBoxText(day, row, text)}
                          />
                        ) : (
                          <span>{label}</span>
                        )}
                        {timeNote ? (
                          <span className="ml-1.5 text-xs text-muted-foreground">
                            ({timeNote})
                          </span>
                        ) : null}
                        {csNote ? (
                          <span className="ml-1.5 text-xs text-muted-foreground">
                            ({csNote})
                          </span>
                        ) : null}
                      </p>
                      {showMissedSubs && missedSubsOpen ? (
                        <div className="mt-1 ml-1 border-l border-seafoam/40 pl-2.5">
                          <SubBoxList
                            listKey={`missed:${missedWeek}:${boardRowId(row)}`}
                            items={missedSubs}
                            onChange={(next) =>
                              commitRowSubboxes(row, day, next, missedWeek)
                            }
                            pendingEditId={
                              subFocus?.rowId === missedId
                                ? (subFocus.editId ?? null)
                                : null
                            }
                            onPendingHandled={() =>
                              setSubFocus((cur) =>
                                cur?.rowId === missedId
                                  ? { rowId: cur.rowId }
                                  : cur,
                              )
                            }
                          />
                        </div>
                      ) : null}
                    </div>
                    {(() => {
                      const entry = { weekOf: missedWeek, day, row };
                      const carried = isMissedBoxCarriedToToday(entry);
                      const onToday = missedBoxOnToday(entry);
                      if (onToday && !carried) {
                        return (
                          <span className="shrink-0 pt-0.5 text-xs font-medium text-muted-foreground">
                            On today
                          </span>
                        );
                      }
                      return (
                        <Button
                          type="button"
                          variant={carried ? "secondary" : "outline"}
                          size="sm"
                          className="shrink-0"
                          aria-pressed={carried}
                          onClick={() => toggleMissedBoxOnToday(entry)}
                        >
                          {carried ? "On today" : "Add to today"}
                        </Button>
                      );
                    })()}
                  </li>
                );
              })}
            </ul>
          )
        ) : null}
      </section>

      <section className="mt-10">
        <WeeklyRoutinesPanel />
      </section>
      {boxMenu && !menuRow ? (
        <DismissBoxMenu onDismiss={closeBoxMenu} />
      ) : null}
      {boxMenu && menuRow && menuActions ? (
        <BoxContextMenu
          key={`${boxMenu.viewWeek}:${boxMenu.viewDay}:${boxMenu.rowId}:${boxMenu.x}:${boxMenu.y}`}
          x={boxMenu.x}
          y={boxMenu.y}
          minutes={estimateMinutesFor(menuRow, boxMenu.viewWeek)}
          time={menuActions.time}
          tags={menuActions.tags}
          canTime={menuActions.canTime}
          canTags={menuActions.canTags}
          scopeNote={menuActions.scopeNote}
          onDuration={(minutes) =>
            setRowEstimate(
              menuRow,
              boxMenu.viewDay,
              minutes,
              boxMenu.viewWeek,
            )
          }
          onTime={(time) =>
            setRowTime(menuRow, boxMenu.viewDay, time, boxMenu.viewWeek)
          }
          onTags={(tags) =>
            setRowTags(menuRow, boxMenu.viewDay, tags, boxMenu.viewWeek)
          }
          onAddSubBox={() =>
            addSubBox(boxMenu.viewWeek, boardRowId(menuRow), "", menuRow)
          }
          onAddLink={
            canLinkBoardRow(menuRow)
              ? () =>
                  openBoxLink(menuRow, boxMenu.viewDay, boxMenu.viewWeek)
              : undefined
          }
          onRemoveInstance={
            canRemoveRecurringInstance(menuRow)
              ? () =>
                  removeRecurringInstance(
                    menuRow,
                    boxMenu.viewDay,
                    boxMenu.viewWeek,
                  )
              : undefined
          }
          removeInstanceLabel={removeRecurringInstanceLabel(menuRow)}
          onClose={closeBoxMenu}
        />
      ) : null}
      {sprintPickDay ? (
        <SprintPicker
          title={`${DAYS.find((d) => d.key === sprintPickDay)?.label ?? "Day"} sprint`}
          candidates={sprintCandidatesForDay(sprintPickDay)}
          onCancel={() => setSprintPickDay(null)}
          onStart={(splits) => {
            const day = sprintPickDay;
            setSprintPickDay(null);
            setOpenSubs((cur) => {
              const next = { ...cur };
              for (const split of splits) {
                if (split.subId) next[split.rowId] = true;
              }
              return next;
            });
            const title = `${DAYS.find((d) => d.key === day)?.label ?? "Day"} sprint`;
            writeSprintSession({
              day,
              title,
              splits,
              startedAt: Date.now(),
              pausedMs: 0,
              pauseStarted: null,
              results: [],
              index: 0,
              minimized: false,
            });
            setSprintRun({
              day,
              title,
              splits,
            });
          }}
        />
      ) : null}
      {sprintRun ? (
        <SprintTimerPanel
          day={sprintRun.day}
          title={sprintRun.title}
          splits={sprintRun.splits}
          onCompleteSplit={(split) =>
            completeSprintSplit(sprintRun.day, split)
          }
          onEnd={() => {
            clearSprintSession();
            setSprintRun(null);
          }}
        />
      ) : null}
    </div>
  );
}
