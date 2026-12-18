"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ChevronDown,
  ExternalLink,
  Move,
  Pencil,
  Plus,
  SplitSquareHorizontal,
  Trash2,
} from "lucide-react";
import { EffortBalancer } from "@/components/effort-balancer";
import { HelperText } from "@/components/helper-text";
import {
  isNoOpDrop,
  ReorderRow,
  type DropEdge,
  type DropIndicator,
} from "@/components/reorder-list";
import { useTags } from "@/components/tags-provider";
import { Checkbox } from "@/components/ui/checkbox";
import { boxTagMeta } from "@/lib/box-tags";
import { SubBoxList, SubBoxToggle } from "@/components/sub-box-list";
import {
  studyPlannerApi,
  subscribeStudyPlanner,
} from "@/lib/study-planner/client-api";
import {
  groupDaySessionsForSubResources,
  type StudyBoardBox,
} from "@/lib/study-planner/board-overlay";
import { syncEffortCurves } from "@/lib/study-planner/effort";
import {
  subBoxesForDay,
  subBoxesFromSubResources,
} from "@/lib/study-planner/sub-resource-boxes";
import {
  applyResourcePriority,
  restorePriorities,
  snapshotPriorities,
  type PrioritySnapshot,
} from "@/lib/study-planner/priority";
import {
  applyResourceSplit,
  applySubResourceDaySplit,
  collectResourceSplit,
  collectResourceSplitDays,
  collectSubResourceDayAssignments,
  matchSessionToSubResource,
  resourceSplitTotal,
  scaleSplitParts,
  updateScheduledResourceText,
  updateSessionMinutes,
  type ResourceSplitDay,
  type ResourceSplitPart,
  type SubResourceDayAssignment,
} from "@/lib/study-planner/schedule-edit";
import {
  createId,
  SETTINGS_FALLBACKS,
  withSubResourceHoursRollup,
  type DayAvailability,
  type GenerateProgress,
  type MiscResource,
  type Plan,
  type PlanSettings,
  type PlanSummary,
  type Resource,
  type ResourceSubBox,
  type ScheduleSession,
  type SubResource,
  type Subject,
  type SubjectEffortCurve,
  type Weekday,
} from "@/lib/study-planner/types";
import type { SubBox } from "@/lib/sub-boxes";
import {
  formatClockTime,
  formatDuration,
  normalizeClockTime,
  parseBoardDuration,
} from "@/lib/task-time";

const EMPTY_DAY_PREFIX = "empty:";

function emptyDayRowId(date: string): string {
  return `${EMPTY_DAY_PREFIX}${date}`;
}

function parseEmptyDayRowId(id: string): string | null {
  return id.startsWith(EMPTY_DAY_PREFIX)
    ? id.slice(EMPTY_DAY_PREFIX.length)
    : null;
}

function scheduleDayFullyDone(sessions: ScheduleSession[]): boolean {
  return (
    sessions.length > 0 && sessions.every((session) => Boolean(session.done))
  );
}

/** Past completed days start collapsed; user toggles override this. */
function defaultScheduleDayOpen(
  date: string,
  sessions: ScheduleSession[],
  today: string,
): boolean {
  if (date < today && scheduleDayFullyDone(sessions)) return false;
  return true;
}

function eachIsoDate(startIso: string, endIso: string): string[] {
  const out: string[] = [];
  const cursor = new Date(`${startIso}T12:00:00`);
  const end = new Date(`${endIso}T12:00:00`);
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(end.getTime())) return out;
  while (cursor <= end) {
    const y = cursor.getFullYear();
    const m = String(cursor.getMonth() + 1).padStart(2, "0");
    const d = String(cursor.getDate()).padStart(2, "0");
    out.push(`${y}-${m}-${d}`);
    cursor.setDate(cursor.getDate() + 1);
    if (out.length > 400) break;
  }
  return out;
}

type View = "home" | "editor";
type EditorTab = "subjects" | "schedule" | "plan-settings" | "balancer";

const WEEKDAYS: { value: Weekday; label: string }[] = [
  { value: 0, label: "Sun" },
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
];

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatShort(iso: string): string {
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function subjectTagColor(tagId: string | null | undefined): string | undefined {
  if (!tagId) return undefined;
  return boxTagMeta(tagId).color;
}

function DateField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      key={value || "empty"}
      type="date"
      defaultValue={value}
      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-ink"
      onBlur={(e) => {
        const next = e.target.value;
        if (next !== value) onChange(next);
      }}
    />
  );
}

function ExamTimeField({
  value,
  onChange,
}: {
  value: string | null | undefined;
  onChange: (hhmm: string | null) => void;
}) {
  const [draft, setDraft] = useState(() =>
    value ? formatClockTime(value) : "",
  );

  useEffect(() => {
    setDraft(value ? formatClockTime(value) : "");
  }, [value]);

  return (
    <input
      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-ink placeholder:text-muted-foreground"
      value={draft}
      placeholder="e.g. 2:00 PM"
      aria-label="Exam time"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const trimmed = draft.trim();
        if (!trimmed) {
          onChange(null);
          setDraft("");
          return;
        }
        const normalized = normalizeClockTime(trimmed);
        if (!normalized) {
          setDraft(value ? formatClockTime(value) : "");
          return;
        }
        onChange(normalized);
        setDraft(formatClockTime(normalized));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

function hoursToDisplay(hours: number | undefined): string {
  if (hours == null || !(hours > 0)) return "";
  return formatDuration(Math.round(hours * 60));
}

/** Same duration grammar as board boxes: `2.5h`, `2.5`, `2h 30m`, `150m`. */
function HoursDurationField({
  value,
  onChange,
  placeholder = "—",
  allowEmpty = true,
  fallback,
  "aria-label": ariaLabel = "Hours",
}: {
  value: number | undefined;
  onChange: (hours: number | undefined) => void;
  placeholder?: string;
  allowEmpty?: boolean;
  fallback?: number;
  "aria-label"?: string;
}) {
  const [draft, setDraft] = useState(() => hoursToDisplay(value));

  useEffect(() => {
    setDraft(hoursToDisplay(value));
  }, [value]);

  function commit() {
    const trimmed = draft.trim();
    if (!trimmed) {
      if (allowEmpty) {
        onChange(undefined);
        setDraft("");
      } else {
        const next = fallback ?? 1;
        onChange(next);
        setDraft(hoursToDisplay(next));
      }
      return;
    }
    const parsed = parseBoardDuration(trimmed);
    if (parsed === null) {
      setDraft(hoursToDisplay(value));
      return;
    }
    const hours = parsed / 60;
    onChange(hours);
    setDraft(formatDuration(parsed));
  }

  return (
    <input
      className={fieldClass}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          setDraft(hoursToDisplay(value));
          (e.target as HTMLInputElement).blur();
        }
      }}
      placeholder={placeholder}
      title="Examples: 2.5h, 2.5, 2h 30m, 150m"
      aria-label={ariaLabel}
    />
  );
}

function minutesToDisplay(minutes: number): string {
  if (!(minutes > 0)) return "";
  return formatDuration(Math.round(minutes));
}

/** Compact duration editor for schedule sessions (stores minutes). */
function SessionMinutesField({
  value,
  onChange,
  "aria-label": ariaLabel = "Duration",
  className = "w-[5.5rem]",
}: {
  value: number;
  onChange: (minutes: number) => void;
  "aria-label"?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(() => minutesToDisplay(value));

  useEffect(() => {
    setDraft(minutesToDisplay(value));
  }, [value]);

  function commit() {
    const trimmed = draft.trim();
    if (!trimmed) {
      setDraft(minutesToDisplay(value));
      return;
    }
    const parsed = parseBoardDuration(trimmed);
    if (parsed === null || parsed <= 0) {
      setDraft(minutesToDisplay(value));
      return;
    }
    onChange(parsed);
    setDraft(formatDuration(parsed));
  }

  return (
    <input
      className={`${fieldClass} ${className}`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          setDraft(minutesToDisplay(value));
          (e.target as HTMLInputElement).blur();
        }
      }}
      placeholder="1h"
      title="Examples: 2.5h, 2.5, 2h 30m, 45m"
      aria-label={ariaLabel}
    />
  );
}

const fieldClass =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-ink placeholder:text-muted-foreground";
const labelClass = "mb-1 block text-xs font-medium tracking-wide text-muted-foreground uppercase";
const btnClass =
  "inline-flex items-center justify-center rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50";
const btnPrimaryClass =
  "inline-flex items-center justify-center rounded-md bg-ink px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";
const btnDangerClass =
  "inline-flex items-center justify-center rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm font-medium text-red-800 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50";
const btnGhostClass =
  "inline-flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-card/70 hover:text-ink";
const panelClass =
  "rounded-xl border border-border/70 bg-card/70 p-4 shadow-sm backdrop-blur-sm sm:p-5";

type SessionEditCommit = {
  title: string;
  url: string;
  priority: string;
  dividable: boolean;
  minutes: number;
  subTitles: Record<string, string>;
  /** Draft sub-resource hours (undefined = clear). */
  subHours: Record<string, number | undefined>;
};

/** Expanded schedule session editor — drafts stay local until Enter saves. */
function ScheduleSessionEditCard({
  session,
  color,
  resource,
  linkedSubjectId,
  splitParts,
  splitDays,
  subAssignments,
  splitCount,
  splitOpen,
  showSplitPanel,
  totalMinutes,
  splitEditorActive,
  splitAddDate,
  onSplitAddDateChange,
  onCommit,
  onCancel,
  onSetSplitTotal,
  onSetSplitPartMinutes,
  onRemoveSplitPart,
  onRemoveSplitDay,
  onAddSplitDay,
  onToggleSubOnDay,
  onOpenSplitEditor,
  onUndoPriority,
  onAddSubResource,
  onRemoveSubResource,
}: {
  session: ScheduleSession;
  color: string | undefined;
  resource: Resource | undefined;
  linkedSubjectId: string | undefined;
  splitParts: ResourceSplitPart[];
  splitDays: ResourceSplitDay[];
  subAssignments: SubResourceDayAssignment[];
  splitCount: number;
  splitOpen: boolean;
  showSplitPanel: boolean;
  totalMinutes: number;
  splitEditorActive: boolean;
  splitAddDate: string;
  onSplitAddDateChange: (value: string) => void;
  onCommit: (draft: SessionEditCommit) => void;
  onCancel: () => void;
  onSetSplitTotal: (minutes: number) => void;
  onSetSplitPartMinutes: (sessionId: string, minutes: number) => void;
  onRemoveSplitPart: (sessionId: string) => void;
  onRemoveSplitDay: (date: string) => void;
  onAddSplitDay: (date: string) => void;
  onToggleSubOnDay: (subId: string, date: string, checked: boolean) => void;
  onOpenSplitEditor: () => void;
  onUndoPriority: () => boolean;
  onAddSubResource: () => void;
  onRemoveSubResource: (subId: string) => void;
}) {
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const hasSubResources = Boolean(resource?.subResources?.length);
  // Title field is the parent resource name — never a single Quiz 1 chunk.
  const parentTitle = hasSubResources
    ? (resource?.title ?? session.title)
    : session.title;
  const [title, setTitle] = useState(parentTitle);
  const [url, setUrl] = useState(session.url ?? "");
  const [priority, setPriority] = useState(
    resource?.priority != null ? String(resource.priority) : "",
  );
  const [dividable, setDividable] = useState(Boolean(resource?.dividable));
  // Hours stay local until Enter — writing through on blur raced the title
  // commit and a notify reload could wipe the typed title.
  const [minutes, setMinutes] = useState(session.minutes);
  const [subTitles, setSubTitles] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (resource?.subResources ?? []).map((sub) => [sub.id, sub.title]),
    ),
  );
  const [subHours, setSubHours] = useState<Record<string, number | undefined>>(
    () =>
      Object.fromEntries(
        (resource?.subResources ?? []).map((sub) => [sub.id, sub.hours]),
      ),
  );

  // Ref mirrors draft so blur→Enter can read duration flushed in the same tick
  // (setState alone would leave saveAndClose with a stale minutes closure).
  const draftRef = useRef<SessionEditCommit>({
    title,
    url,
    priority,
    dividable,
    minutes,
    subTitles,
    subHours,
  });
  draftRef.current = {
    title,
    url,
    priority,
    dividable,
    minutes,
    subTitles,
    subHours,
  };

  const subIdsKey = (resource?.subResources ?? []).map((sub) => sub.id).join(",");

  useEffect(() => {
    titleInputRef.current?.focus();
    titleInputRef.current?.select();
  }, []);

  useEffect(() => {
    setTitle(parentTitle);
  }, [parentTitle]);

  useEffect(() => {
    setMinutes(session.minutes);
  }, [session.minutes]);

  useEffect(() => {
    const subs = resource?.subResources ?? [];
    setSubTitles((prev) => {
      const next: Record<string, string> = {};
      for (const sub of subs) {
        next[sub.id] = prev[sub.id] ?? sub.title;
      }
      return next;
    });
    setSubHours((prev) => {
      const next: Record<string, number | undefined> = {};
      for (const sub of subs) {
        next[sub.id] =
          Object.prototype.hasOwnProperty.call(prev, sub.id)
            ? prev[sub.id]
            : sub.hours;
      }
      return next;
    });
    // subIdsKey tracks membership; titles/hours for new ids come from resource.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional
  }, [subIdsKey]);

  function saveAndClose() {
    onCommit({ ...draftRef.current });
  }

  return (
    <div
      className="min-w-0 flex-1 rounded-lg border border-border/70 bg-background/80 p-3"
      onClick={(event) => event.stopPropagation()}
      onKeyDownCapture={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        const target = event.target as HTMLElement;
        if (target.tagName !== "INPUT") return;
        const input = target as HTMLInputElement;
        if (input.type === "date" || input.type === "checkbox") return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          // Blur first so duration fields flush their input draft into React
          // state; all fields then persist together in onCommit.
          input.blur();
          saveAndClose();
        } else {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <strong className="text-sm" style={color ? { color } : undefined}>
          {session.subjectName}
        </strong>
        {session.isReview ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
            review
          </span>
        ) : null}
        {splitCount > 1 ? (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
            {splitCount}-day split
          </span>
        ) : null}
        <span className="text-xs text-muted-foreground">
          Enter to save · Esc to cancel
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_7rem_5rem_auto]">
        <div>
          <label className={labelClass}>Title</label>
          <input
            ref={titleInputRef}
            className={fieldClass}
            placeholder="—"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label={`Title for ${session.subjectName} session`}
          />
        </div>
        <div>
          <label className={labelClass}>Link</label>
          <div className="flex gap-2">
            <input
              className={fieldClass}
              placeholder="—"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-label={`Link for ${session.title || "session"}`}
            />
            {url.trim() ? (
              <a
                href={url.trim()}
                target="_blank"
                rel="noreferrer"
                aria-label="Open link"
                title="Open link"
                className={`${btnClass} shrink-0 !px-2 no-underline`}
              >
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
            ) : null}
          </div>
        </div>
        <div>
          <label className={labelClass}>
            {splitCount > 1 ? "This day" : "Hours"}
          </label>
          <SessionMinutesField
            value={minutes}
            onChange={(nextMinutes) => {
              draftRef.current = {
                ...draftRef.current,
                minutes: nextMinutes,
              };
              setMinutes(nextMinutes);
            }}
            aria-label={`Duration for ${session.title || "session"}`}
            className="w-full"
          />
        </div>
        <div>
          <label className={labelClass}>Priority</label>
          <input
            className={fieldClass}
            type="number"
            min={1}
            placeholder="—"
            value={priority}
            disabled={!resource}
            onChange={(e) => setPriority(e.target.value)}
            onKeyDown={(e) => {
              if (
                (e.ctrlKey || e.metaKey) &&
                !e.altKey &&
                !e.shiftKey &&
                (e.key === "z" || e.key === "Z")
              ) {
                if (onUndoPriority()) e.preventDefault();
              }
            }}
            aria-label={`Priority for ${session.title || "session"}`}
          />
        </div>
        <div className="flex items-end gap-1.5">
          <button
            type="button"
            className={`${btnClass} !px-2 ${
              splitEditorActive ? "border-ink/40 bg-muted" : ""
            }`}
            aria-expanded={splitOpen}
            aria-label={`Adjust day split for ${session.title || "session"}`}
            title="Adjust how this resource is split across days"
            onClick={onOpenSplitEditor}
          >
            <SplitSquareHorizontal className="size-3.5" aria-hidden />
          </button>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
          <Checkbox
            checked={dividable}
            disabled={!resource}
            onCheckedChange={(checked) => setDividable(checked === true)}
            aria-label={`Dividable for ${session.title || "session"}`}
          />
          <span>
            Dividable across days
            {resource?.subResources?.length ? " (by sub-resource)" : ""}
          </span>
        </label>
        {splitCount > 1 ? (
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Total
            </span>
            <SessionMinutesField
              value={totalMinutes}
              onChange={onSetSplitTotal}
              aria-label={`Total time for ${session.title || "session"}`}
            />
          </div>
        ) : null}
      </div>
      {linkedSubjectId && splitParts[0]?.sessionId === session.id ? (
        <div className="mt-3 border-t border-border/50 pt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="m-0 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Sub-resources
            </p>
            <button
              type="button"
              className={`${btnClass} !px-2 !py-1 text-xs`}
              onClick={onAddSubResource}
            >
              <Plus className="size-3.5" aria-hidden />
              Add
            </button>
          </div>
          {(resource?.subResources ?? []).map((sub) => (
            <div
              key={sub.id}
              className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_auto]"
            >
              <div>
                <label className={labelClass}>Title</label>
                <input
                  className={fieldClass}
                  placeholder="—"
                  value={subTitles[sub.id] ?? sub.title}
                  onChange={(e) =>
                    setSubTitles((prev) => ({
                      ...prev,
                      [sub.id]: e.target.value,
                    }))
                  }
                />
              </div>
              <div>
                <label className={labelClass}>Time</label>
                <HoursDurationField
                  value={subHours[sub.id]}
                  placeholder="—"
                  aria-label={`Time for ${sub.title || "sub-resource"}`}
                  onChange={(hours) => {
                    const nextSubHours = {
                      ...draftRef.current.subHours,
                      [sub.id]: hours,
                    };
                    draftRef.current = {
                      ...draftRef.current,
                      subHours: nextSubHours,
                    };
                    setSubHours(nextSubHours);
                  }}
                />
              </div>
              <button
                type="button"
                className={`${btnDangerClass} self-end`}
                onClick={() => onRemoveSubResource(sub.id)}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {showSplitPanel ? (
        <div className="mt-3 rounded-md border border-border/60 bg-card/50 p-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="m-0 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                Day split
              </p>
              <p className="mt-0.5 text-sm text-ink">
                {title.trim() || "Untitled"}
                {splitCount > 1
                  ? ` · ${splitCount} days`
                  : " · single day (add more below)"}
              </p>
              {(resource?.subResources?.length ?? 0) > 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Choose which sub-resources appear on each day.
                </p>
              ) : null}
            </div>
            {(resource?.subResources?.length ?? 0) === 0 ? (
              <label className="block">
                <span className="mb-1 block text-xs text-muted-foreground">
                  Total time
                </span>
                <SessionMinutesField
                  value={totalMinutes}
                  onChange={onSetSplitTotal}
                  aria-label={`Total time for ${session.title || "session"}`}
                  className="w-[6rem]"
                />
              </label>
            ) : (
              <div className="text-sm text-muted-foreground">
                Total {formatDuration(totalMinutes)}
              </div>
            )}
          </div>
          {(resource?.subResources?.length ?? 0) > 0 ? (
            <ul className="mt-3 m-0 list-none space-y-3 p-0">
              {splitDays.map((day) => {
                const dayMinutes = (resource?.subResources ?? [])
                  .filter((sub) =>
                    subAssignments.some(
                      (a) => a.subId === sub.id && a.date === day.date,
                    ),
                  )
                  .reduce((sum, sub) => {
                    const hours =
                      typeof sub.hours === "number" &&
                      Number.isFinite(sub.hours) &&
                      sub.hours > 0
                        ? sub.hours
                        : 0;
                    return sum + Math.round(hours * 60);
                  }, 0);
                return (
                  <li
                    key={day.date}
                    className="rounded-md border border-border/50 bg-background/60 p-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-[7.5rem] flex-1 text-sm font-medium text-ink">
                        {formatShort(day.date)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {formatDuration(dayMinutes)}
                      </span>
                      <button
                        type="button"
                        className={`${btnGhostClass} !px-1.5 text-red-700 hover:bg-red-50`}
                        disabled={splitDays.length <= 1}
                        aria-label={`Remove ${formatShort(day.date)} from split`}
                        title={
                          splitDays.length <= 1
                            ? "Keep at least one day"
                            : "Remove this day from the split"
                        }
                        onClick={() => onRemoveSplitDay(day.date)}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </button>
                    </div>
                    <ul className="mt-2 m-0 list-none space-y-1.5 p-0">
                      {(resource?.subResources ?? []).map((sub) => {
                        const checked = subAssignments.some(
                          (a) => a.subId === sub.id && a.date === day.date,
                        );
                        const elsewhere = subAssignments.find(
                          (a) =>
                            a.subId === sub.id &&
                            a.date &&
                            a.date !== day.date,
                        );
                        return (
                          <li key={sub.id}>
                            <label className="flex cursor-pointer items-start gap-2 text-sm text-ink">
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(value) =>
                                  onToggleSubOnDay(
                                    sub.id,
                                    day.date,
                                    value === true,
                                  )
                                }
                                aria-label={`Put ${sub.title || "sub-resource"} on ${formatShort(day.date)}`}
                                className="mt-0.5"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate">
                                  {sub.title.trim() || "Untitled"}
                                </span>
                                {elsewhere?.date ? (
                                  <span className="block text-xs text-muted-foreground">
                                    Currently on {formatShort(elsewhere.date)}
                                  </span>
                                ) : null}
                              </span>
                              <span className="shrink-0 text-xs text-muted-foreground">
                                {typeof sub.hours === "number" &&
                                sub.hours > 0
                                  ? formatDuration(Math.round(sub.hours * 60))
                                  : "—"}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                );
              })}
            </ul>
          ) : (
            <ul className="mt-3 m-0 list-none space-y-2 p-0">
              {splitParts.map((part) => (
                <li
                  key={part.sessionId}
                  className="flex flex-wrap items-center gap-2"
                >
                  <span className="min-w-[7.5rem] flex-1 text-sm text-ink">
                    {formatShort(part.date)}
                  </span>
                  <SessionMinutesField
                    value={part.minutes}
                    onChange={(minutes) =>
                      onSetSplitPartMinutes(part.sessionId, minutes)
                    }
                    aria-label={`Minutes on ${formatShort(part.date)}`}
                  />
                  <button
                    type="button"
                    className={`${btnGhostClass} !px-1.5 text-red-700 hover:bg-red-50`}
                    disabled={splitParts.length <= 1}
                    aria-label={`Remove ${formatShort(part.date)} from split`}
                    title={
                      splitParts.length <= 1
                        ? "Keep at least one day"
                        : "Remove this day from the split"
                    }
                    onClick={() => onRemoveSplitPart(part.sessionId)}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
            <input
              type="date"
              className="rounded-md border border-border bg-background px-2 py-1.5 text-sm text-ink"
              value={splitAddDate}
              onChange={(e) => onSplitAddDateChange(e.target.value)}
              aria-label="Date to add to split"
            />
            <button
              type="button"
              className={btnClass}
              disabled={!splitAddDate}
              onClick={() => onAddSplitDay(splitAddDate)}
            >
              <span className="inline-flex items-center gap-1.5">
                <Plus className="size-3.5" aria-hidden />
                Add day
              </span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function StudyPlannerPanel() {
  const { tags: boxTags } = useTags();
  const courseTags = useMemo(
    () => boxTags.filter((t) => t.id !== "optional"),
    [boxTags],
  );
  const [view, setView] = useState<View>("home");
  const [summaries, setSummaries] = useState<PlanSummary[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planNameDraft, setPlanNameDraft] = useState("");
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(
    null,
  );
  const [tab, setTab] = useState<EditorTab>("subjects");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [generateProgress, setGenerateProgress] =
    useState<GenerateProgress | null>(null);
  const [newPlanName, setNewPlanName] = useState("");
  const [scheduleMode, setScheduleMode] = useState<"list" | "week">("list");
  const [weekDayDetailDate, setWeekDayDetailDate] = useState<string | null>(
    null,
  );
  /** Explicit open/closed overrides keyed by ISO date. */
  const [scheduleDayOpenOverrides, setScheduleDayOpenOverrides] = useState<
    Record<string, boolean>
  >({});
  const [scheduleMoving, setScheduleMoving] = useState(false);
  const [scheduleEditing, setScheduleEditing] = useState(false);
  /** Expand overrides for nested sub-resource groups in the schedule list. */
  const [openScheduleSubs, setOpenScheduleSubs] = useState<
    Record<string, boolean>
  >({});
  /** One expanded session editor at a time while scheduleEditing. */
  const [editingSessionId, setEditingSessionId] = useState<string | null>(
    null,
  );
  /** Day whose "add resource" subject picker is open (multi-subject plans). */
  const [addingScheduleDate, setAddingScheduleDate] = useState<string | null>(
    null,
  );
  const [splitEditorResourceId, setSplitEditorResourceId] = useState<
    string | null
  >(null);
  const [splitEditorAnchorSessionId, setSplitEditorAnchorSessionId] = useState<
    string | null
  >(null);
  const [splitAddDate, setSplitAddDate] = useState("");
  /** Extra empty split days (sub-resource mode) before anything is assigned. */
  const [splitExtraDates, setSplitExtraDates] = useState<string[]>([]);
  const [scheduleDragId, setScheduleDragId] = useState<string | null>(null);
  const [scheduleDragHeight, setScheduleDragHeight] = useState(0);
  const [scheduleDropIndicator, setScheduleDropIndicator] =
    useState<DropIndicator | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [subjectDraft, setSubjectDraft] = useState<Subject | null>(null);
  const planRef = useRef<Plan | null>(null);
  const subjectDraftRef = useRef<Subject | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const savingRef = useRef(false);
  const needsResaveRef = useRef(false);
  const priorityUndoRef = useRef<{
    subjectId: string;
    snapshot: PrioritySnapshot;
  } | null>(null);
  const subjectEditing = subjectDraft != null;

  function setSubjectDraftState(next: Subject | null) {
    subjectDraftRef.current = next;
    setSubjectDraft(next);
  }

  const subjectColorById = useMemo(() => {
    const map = new Map<string, string | undefined>();
    for (const s of plan?.subjects ?? []) {
      map.set(s.id, subjectTagColor(s.tagId));
    }
    return map;
  }, [plan?.subjects]);

  const refreshHome = useCallback(async () => {
    const list = await studyPlannerApi.listPlans();
    setSummaries(list);
  }, []);

  useEffect(() => {
    void refreshHome();
  }, [refreshHome]);

  /** Keep home list + open plan in sync with board toggles and cloud pulls. */
  useEffect(() => {
    return subscribeStudyPlanner(() => {
      void refreshHome();
      // Own saves notify after writeStorage. Reloading while a local save (or
      // queued resave) is in flight clobbers newer optimistic edits — e.g.
      // rapid "add sub-resource" or multi-title commit — then the resave loop
      // persists the stale snapshot.
      if (savingRef.current || needsResaveRef.current) return;
      const current = planRef.current;
      if (!current) return;
      void studyPlannerApi.getPlan(current.id).then((loaded) => {
        if (!loaded || planRef.current?.id !== loaded.id) return;
        if (savingRef.current || needsResaveRef.current) return;
        const local = planRef.current;
        if (!local) return;
        // Never replace newer local optimistic state with an older snapshot
        // (e.g. duration-only persist notify arriving after a fuller commit).
        if (loaded.updatedAt <= local.updatedAt) return;
        if (JSON.stringify(local) === JSON.stringify(loaded)) return;
        setPlanState(loaded);
      });
    });
  }, [refreshHome]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    function onPointerDown(event: MouseEvent) {
      const root = exportMenuRef.current;
      if (!root || root.contains(event.target as Node)) return;
      setExportMenuOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setExportMenuOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [exportMenuOpen]);

  useEffect(() => {
    if (scheduleMode !== "week") setWeekDayDetailDate(null);
  }, [scheduleMode]);

  useEffect(() => {
    if (!weekDayDetailDate) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setWeekDayDetailDate(null);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [weekDayDetailDate]);

  const selectedSubject = useMemo(
    () => plan?.subjects.find((s) => s.id === selectedSubjectId) ?? null,
    [plan, selectedSubjectId],
  );

  const editingSubject = subjectDraft;

  function cloneSubject(subject: Subject): Subject {
    return structuredClone(subject);
  }

  function beginEditSubject(subject: Subject) {
    priorityUndoRef.current = null;
    setSubjectDraftState(cloneSubject(subject));
  }

  function cancelEditSubject() {
    priorityUndoRef.current = null;
    setSubjectDraftState(null);
  }

  function saveEditSubject() {
    const draft = subjectDraftRef.current;
    const current = planRef.current;
    if (!draft || !current) return;
    persist(
      withSyncedCurves({
        ...current,
        subjects: current.subjects.map((s) => (s.id === draft.id ? draft : s)),
      }),
    );
    priorityUndoRef.current = null;
    setSubjectDraftState(null);
  }

  function selectSubject(id: string) {
    if (subjectDraftRef.current?.id === id) {
      setSelectedSubjectId(id);
      return;
    }
    cancelEditSubject();
    setSelectedSubjectId(id);
  }

  function patchSubjectDraft(patch: Partial<Subject>) {
    setSubjectDraft((prev) => {
      const next = prev ? { ...prev, ...patch } : prev;
      subjectDraftRef.current = next;
      return next;
    });
  }

  function setPlanState(next: Plan | null) {
    planRef.current = next;
    setPlan(next);
    setPlanNameDraft(next?.name ?? "");
  }

  async function flushSave() {
    if (savingRef.current) {
      needsResaveRef.current = true;
      return;
    }
    savingRef.current = true;
    try {
      do {
        needsResaveRef.current = false;
        const toSave = planRef.current;
        if (toSave) await studyPlannerApi.savePlan(toSave);
      } while (needsResaveRef.current);
    } finally {
      savingRef.current = false;
    }
  }

  /** Optimistic local update so controlled inputs keep caret position; save in background. */
  function persist(next: Plan): Plan {
    const stamped: Plan = {
      ...next,
      updatedAt: new Date().toISOString(),
    };
    setPlanState(stamped);
    void flushSave();
    return stamped;
  }

  async function handleCreate() {
    const created = await studyPlannerApi.createPlan(
      newPlanName || "Untitled plan",
    );
    setNewPlanName("");
    cancelEditSubject();
    setPlanState(created);
    setSelectedSubjectId(null);
    setTab("subjects");
    setView("editor");
    await refreshHome();
  }

  async function openPlan(id: string) {
    const loaded = await studyPlannerApi.getPlan(id);
    if (!loaded) return;
    cancelEditSubject();
    setPlanState(loaded);
    setSelectedSubjectId(loaded.subjects[0]?.id ?? null);
    setScheduleDayOpenOverrides({});
    setScheduleMoving(false);
    setScheduleEditing(false);
    setEditingSessionId(null);
    closeSplitEditor();
    clearScheduleDrag();
    setTab(loaded.generatedSchedule ? "schedule" : "subjects");
    setView("editor");
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this plan?")) return;
    await studyPlannerApi.deletePlan(id);
    if (planRef.current?.id === id) {
      setPlanState(null);
      setView("home");
    }
    await refreshHome();
  }

  function updateSettings(patch: Partial<PlanSettings>) {
    const current = planRef.current;
    if (!current) return;
    const next = {
      ...current,
      settings: { ...current.settings, ...patch },
    };
    // Day-start/end changes can make an exam morning unusable — resync curves.
    if (
      "defaultDayStart" in patch ||
      "defaultDayEnd" in patch ||
      "startDate" in patch
    ) {
      persist(withSyncedCurves(next));
      return;
    }
    persist(next);
  }

  function updateBalancer(patch: {
    effortCurves?: SubjectEffortCurve[];
    dayAvailability?: Record<string, DayAvailability>;
  }) {
    const current = planRef.current;
    if (!current) return;
    const next = {
      ...current,
      ...(patch.effortCurves ? { effortCurves: patch.effortCurves } : {}),
      ...(patch.dayAvailability
        ? { dayAvailability: patch.dayAvailability }
        : {}),
    };
    // Availability can open/close an exam morning — keep curve ends in sync.
    persist(
      patch.dayAvailability ? withSyncedCurves(next) : next,
    );
  }

  function withSyncedCurves(next: Plan): Plan {
    return {
      ...next,
      dayAvailability: next.dayAvailability ?? {},
      effortCurves: syncEffortCurves({
        ...next,
        dayAvailability: next.dayAvailability ?? {},
        effortCurves: next.effortCurves ?? [],
      }),
    };
  }

  function addSubject() {
    const current = planRef.current;
    if (!current) return;
    const subject: Subject = {
      id: createId("sub"),
      name: "New subject",
      examDate: todayIso(),
      examTime: null,
      resources: [],
      miscResources: [],
    };
    const next = withSyncedCurves({
      ...current,
      subjects: [...current.subjects, subject],
    });
    setSelectedSubjectId(subject.id);
    persist(next);
    beginEditSubject(subject);
  }

  function updateSubject(subjectId: string, patch: Partial<Subject>) {
    if (subjectDraftRef.current?.id === subjectId) {
      patchSubjectDraft(patch);
      return;
    }
    const current = planRef.current;
    if (!current) return;
    const next = {
      ...current,
      subjects: current.subjects.map((s) =>
        s.id === subjectId ? { ...s, ...patch } : s,
      ),
    };
    persist(next);
  }

  function removeSubject(subjectId: string) {
    const current = planRef.current;
    if (!current) return;
    if (subjectDraftRef.current?.id === subjectId) cancelEditSubject();
    const subjects = current.subjects.filter((s) => s.id !== subjectId);
    setSelectedSubjectId(subjects[0]?.id ?? null);
    persist(withSyncedCurves({ ...current, subjects }));
  }

  function addResource(subjectId: string) {
    const resource: Resource = {
      id: createId("res"),
      title: "",
    };
    if (subjectDraftRef.current?.id === subjectId) {
      setSubjectDraft((prev) => {
        const next = prev
          ? { ...prev, resources: [...prev.resources, resource] }
          : prev;
        subjectDraftRef.current = next;
        return next;
      });
      return;
    }
    const current = planRef.current;
    if (!current) return;
    const next = {
      ...current,
      subjects: current.subjects.map((s) =>
        s.id === subjectId
          ? { ...s, resources: [...s.resources, resource] }
          : s,
      ),
    };
    persist(next);
  }

  function mapResource(
    subjectId: string,
    resourceId: string,
    mapFn: (resource: Resource) => Resource,
  ) {
    if (subjectDraftRef.current?.id === subjectId) {
      setSubjectDraft((prev) => {
        const next = prev
          ? {
              ...prev,
              resources: prev.resources.map((r) =>
                r.id === resourceId ? mapFn(r) : r,
              ),
            }
          : prev;
        subjectDraftRef.current = next;
        return next;
      });
      return;
    }
    const current = planRef.current;
    if (!current) return;
    const next = {
      ...current,
      subjects: current.subjects.map((s) =>
        s.id === subjectId
          ? {
              ...s,
              resources: s.resources.map((r) =>
                r.id === resourceId ? mapFn(r) : r,
              ),
            }
          : s,
      ),
    };
    persist(next);
  }

  function updateResource(
    subjectId: string,
    resourceId: string,
    patch: Partial<Resource>,
  ) {
    mapResource(subjectId, resourceId, (r) => ({ ...r, ...patch }));
  }

  function addSubResource(subjectId: string, resourceId: string) {
    const sub: SubResource = { id: createId("subres"), title: "" };
    mapResource(subjectId, resourceId, (r) =>
      withSubResourceHoursRollup({
        ...r,
        subResources: [...(r.subResources ?? []), sub],
      }),
    );
  }

  function updateSubResource(
    subjectId: string,
    resourceId: string,
    subId: string,
    patch: Partial<SubResource>,
  ) {
    mapResource(subjectId, resourceId, (r) =>
      withSubResourceHoursRollup({
        ...r,
        subResources: (r.subResources ?? []).map((sub) =>
          sub.id === subId ? { ...sub, ...patch } : sub,
        ),
      }),
    );
  }

  function removeSubResource(
    subjectId: string,
    resourceId: string,
    subId: string,
  ) {
    mapResource(subjectId, resourceId, (r) => {
      const subs = (r.subResources ?? []).filter((sub) => sub.id !== subId);
      return withSubResourceHoursRollup({
        ...r,
        subResources: subs.length > 0 ? subs : undefined,
      });
    });
  }

  function updateResourcePriority(
    subjectId: string,
    resourceId: string,
    priority: number | undefined,
  ) {
    const draft = subjectDraftRef.current;
    const subject =
      draft?.id === subjectId
        ? draft
        : planRef.current?.subjects.find((s) => s.id === subjectId);
    if (!subject) return;

    const existing = subject.resources.find((r) => r.id === resourceId);
    if (!existing) return;
    if (existing.priority === priority) return;
    if (
      priority == null &&
      (existing.priority == null || existing.priority === undefined)
    ) {
      return;
    }

    const snapshot = snapshotPriorities(subject.resources);
    const resources = applyResourcePriority(
      subject.resources,
      resourceId,
      priority,
    );
    if (resources === subject.resources) return;

    priorityUndoRef.current = { subjectId, snapshot };
    if (draft?.id === subjectId) {
      setSubjectDraft((prev) => {
        const next = prev ? { ...prev, resources } : prev;
        subjectDraftRef.current = next;
        return next;
      });
      return;
    }
    const current = planRef.current;
    if (!current) return;
    persist({
      ...current,
      subjects: current.subjects.map((s) =>
        s.id === subjectId ? { ...s, resources } : s,
      ),
    });
  }

  function undoResourcePriority(): boolean {
    const undo = priorityUndoRef.current;
    if (!undo) return false;

    if (subjectDraftRef.current?.id === undo.subjectId) {
      setSubjectDraft((prev) => {
        if (!prev) return prev;
        const next = {
          ...prev,
          resources: restorePriorities(prev.resources, undo.snapshot),
        };
        subjectDraftRef.current = next;
        return next;
      });
      priorityUndoRef.current = null;
      return true;
    }

    const current = planRef.current;
    if (!current) return false;

    const subject = current.subjects.find((s) => s.id === undo.subjectId);
    if (!subject) {
      priorityUndoRef.current = null;
      return false;
    }

    const resources = restorePriorities(subject.resources, undo.snapshot);
    priorityUndoRef.current = null;
    persist({
      ...current,
      subjects: current.subjects.map((s) =>
        s.id === undo.subjectId ? { ...s, resources } : s,
      ),
    });
    return true;
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key !== "z" && e.key !== "Z") return;
      if (!priorityUndoRef.current) return;

      const target = e.target;
      if (target instanceof HTMLTextAreaElement) return;
      if (target instanceof HTMLInputElement) {
        const type = target.type;
        if (
          type === "text" ||
          type === "search" ||
          type === "url" ||
          type === "email" ||
          type === "password" ||
          type === ""
        ) {
          return;
        }
      } else if (
        target instanceof HTMLElement &&
        target.isContentEditable
      ) {
        return;
      }

      if (undoResourcePriority()) {
        e.preventDefault();
        e.stopPropagation();
      }
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  function removeResource(subjectId: string, resourceId: string) {
    if (subjectDraftRef.current?.id === subjectId) {
      setSubjectDraft((prev) => {
        const next = prev
          ? {
              ...prev,
              resources: prev.resources.filter((r) => r.id !== resourceId),
            }
          : prev;
        subjectDraftRef.current = next;
        return next;
      });
      return;
    }
    const current = planRef.current;
    if (!current) return;
    const resourceSubboxes = { ...(current.resourceSubboxes ?? {}) };
    delete resourceSubboxes[resourceId];
    const next = {
      ...current,
      subjects: current.subjects.map((s) =>
        s.id === subjectId
          ? {
              ...s,
              resources: s.resources.filter((r) => r.id !== resourceId),
            }
          : s,
      ),
      resourceSubboxes:
        Object.keys(resourceSubboxes).length > 0
          ? resourceSubboxes
          : undefined,
    };
    persist(next);
  }

  function setSessionResourceSubboxes(
    resourceId: string,
    next: ResourceSubBox[],
  ) {
    const current = planRef.current;
    if (!current || !resourceId) return;
    const map = { ...(current.resourceSubboxes ?? {}) };
    if (next.length === 0) delete map[resourceId];
    else map[resourceId] = next;
    const resourceSubboxes =
      Object.keys(map).length > 0 ? map : undefined;
    // Optimistic UI; dedicated API is source of truth (survives Generate).
    setPlanState({
      ...current,
      resourceSubboxes,
      updatedAt: new Date().toISOString(),
    });
    void studyPlannerApi.setResourceSubboxes(
      current.id,
      resourceId,
      next,
    );
  }

  function addMiscResource(subjectId: string) {
    const misc: MiscResource = {
      id: createId("misc"),
      title: "",
      url: "",
    };
    if (subjectDraftRef.current?.id === subjectId) {
      setSubjectDraft((prev) => {
        const next = prev
          ? {
              ...prev,
              miscResources: [...(prev.miscResources ?? []), misc],
            }
          : prev;
        subjectDraftRef.current = next;
        return next;
      });
      return;
    }
    const current = planRef.current;
    if (!current) return;
    const next = {
      ...current,
      subjects: current.subjects.map((s) =>
        s.id === subjectId
          ? { ...s, miscResources: [...(s.miscResources ?? []), misc] }
          : s,
      ),
    };
    persist(next);
  }

  function updateMiscResource(
    subjectId: string,
    miscId: string,
    patch: Partial<MiscResource>,
  ) {
    if (subjectDraftRef.current?.id === subjectId) {
      setSubjectDraft((prev) => {
        const next = prev
          ? {
              ...prev,
              miscResources: (prev.miscResources ?? []).map((m) =>
                m.id === miscId ? { ...m, ...patch } : m,
              ),
            }
          : prev;
        subjectDraftRef.current = next;
        return next;
      });
      return;
    }
    const current = planRef.current;
    if (!current) return;
    const next = {
      ...current,
      subjects: current.subjects.map((s) =>
        s.id === subjectId
          ? {
              ...s,
              miscResources: (s.miscResources ?? []).map((m) =>
                m.id === miscId ? { ...m, ...patch } : m,
              ),
            }
          : s,
      ),
    };
    persist(next);
  }

  function removeMiscResource(subjectId: string, miscId: string) {
    if (subjectDraftRef.current?.id === subjectId) {
      setSubjectDraft((prev) => {
        const next = prev
          ? {
              ...prev,
              miscResources: (prev.miscResources ?? []).filter(
                (m) => m.id !== miscId,
              ),
            }
          : prev;
        subjectDraftRef.current = next;
        return next;
      });
      return;
    }
    const current = planRef.current;
    if (!current) return;
    const next = {
      ...current,
      subjects: current.subjects.map((s) =>
        s.id === subjectId
          ? {
              ...s,
              miscResources: (s.miscResources ?? []).filter(
                (m) => m.id !== miscId,
              ),
            }
          : s,
      ),
    };
    persist(next);
  }

  async function generate() {
    const current = planRef.current;
    if (!current) return;
    if (current.subjects.length === 0) {
      setStatus("Add at least one subject first.");
      setGenerateProgress(null);
      return;
    }
    setBusy(true);
    setGenerateProgress({
      phase: "calendar",
      message: "Starting…",
      current: 0,
      total: 1,
    });
    setStatus("Generating…");
    // Let React paint the busy/progress UI before heavy work starts.
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    try {
      const result = await studyPlannerApi.generateRules(current, (progress) => {
        setGenerateProgress(progress);
        setStatus(progress.message);
      });
      setGenerateProgress({
        phase: "saving",
        message: "Saving plan…",
        current: 1,
        total: 1,
      });
      setStatus("Saving plan…");
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const base = result.plan ?? planRef.current!;
      // Re-read so board-added resource sub-boxes survive Generate.
      const fresh = await studyPlannerApi.getPlan(base.id);
      persist({
        ...base,
        resourceSubboxes:
          fresh?.resourceSubboxes ?? base.resourceSubboxes,
        generatedSchedule: result.schedule,
      });
      setTab("schedule");
      setScheduleDayOpenOverrides({});
      setScheduleMoving(false);
      setScheduleEditing(false);
      setEditingSessionId(null);
      setSplitEditorResourceId(null);
      setSplitEditorAnchorSessionId(null);
      setSplitAddDate("");
      setScheduleDragId(null);
      setScheduleDragHeight(0);
      setScheduleDropIndicator(null);
      const notes = result.clarifications?.length
        ? ` ${result.clarifications.join(" ")}`
        : "";
      setStatus(`Plan ready.${notes}`);
      setGenerateProgress(null);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Generate failed");
      setGenerateProgress(null);
    } finally {
      setBusy(false);
    }
  }

  async function exportMd() {
    if (!plan) return;
    setExportMenuOpen(false);
    const res = await studyPlannerApi.exportMarkdown(plan);
    if (res.ok) setStatus("Exported Markdown");
  }

  async function exportIcs() {
    if (!plan) return;
    setExportMenuOpen(false);
    const res = await studyPlannerApi.exportIcs(plan);
    if (res.ok) setStatus("Exported calendar");
  }

  function toggleShowOnBoard() {
    const current = planRef.current;
    if (!current?.generatedSchedule) return;
    const next = !Boolean(current.showOnBoard);
    persist({ ...current, showOnBoard: next });
    setStatus(
      next
        ? "Schedule boxes added to the weekly board."
        : "Schedule boxes removed from the weekly board.",
    );
  }

  function toggleSessionDone(sessionId: string) {
    const current = planRef.current;
    const schedule = current?.generatedSchedule;
    if (!current || !schedule) return;
    const days = schedule.days.map((day) => ({
      ...day,
      sessions: day.sessions.map((session) =>
        session.id === sessionId
          ? { ...session, done: !Boolean(session.done) }
          : session,
      ),
    }));
    persist({
      ...current,
      generatedSchedule: { ...schedule, days },
    });
  }

  function setSessionsDone(
    updates: ReadonlyArray<{ sessionId: string; done: boolean }>,
  ) {
    const current = planRef.current;
    const schedule = current?.generatedSchedule;
    if (!current || !schedule || updates.length === 0) return;
    const byId = new Map(
      updates.map((update) => [update.sessionId, Boolean(update.done)]),
    );
    const days = schedule.days.map((day) => ({
      ...day,
      sessions: day.sessions.map((session) => {
        if (!byId.has(session.id)) return session;
        const done = byId.get(session.id)!;
        if (Boolean(session.done) === done) return session;
        return { ...session, done };
      }),
    }));
    persist({
      ...current,
      generatedSchedule: { ...schedule, days },
    });
  }

  function clearScheduleDrag() {
    setScheduleDragId(null);
    setScheduleDragHeight(0);
    setScheduleDropIndicator(null);
  }

  function syncResourceHours(
    current: Plan,
    resourceId: string,
    totalMinutes: number,
  ): Plan {
    const hours = totalMinutes > 0 ? totalMinutes / 60 : undefined;
    return {
      ...current,
      subjects: current.subjects.map((subject) => ({
        ...subject,
        resources: subject.resources.map((resource) =>
          resource.id === resourceId ? { ...resource, hours } : resource,
        ),
      })),
    };
  }

  function persistScheduleEdit(
    schedule: NonNullable<Plan["generatedSchedule"]>,
    resourceId?: string,
  ) {
    const current = planRef.current;
    if (!current) return;
    let next: Plan = { ...current, generatedSchedule: schedule };
    if (resourceId) {
      const resource = current.subjects
        .flatMap((subject) => subject.resources)
        .find((entry) => entry.id === resourceId);
      // Sub-resources own the hours rollup; don't overwrite from schedule edits.
      if (!resource?.subResources?.length) {
        const parts = collectResourceSplit(schedule.days, resourceId);
        next = syncResourceHours(next, resourceId, resourceSplitTotal(parts));
      }
    }
    persist(next);
  }

  function findResource(
    resourceId: string,
  ): { subjectId: string; resource: Resource } | null {
    const current = planRef.current;
    if (!current) return null;
    for (const subject of current.subjects) {
      const resource = subject.resources.find((r) => r.id === resourceId);
      if (resource) return { subjectId: subject.id, resource };
    }
    return null;
  }

  /** Edit title/link on the schedule and keep the subject resource in sync. */
  function updateScheduledResource(
    resourceId: string,
    patch: Partial<Pick<Resource, "title" | "url" | "dividable">>,
  ) {
    const current = planRef.current;
    const schedule = current?.generatedSchedule;
    if (!current || !schedule) return;

    const textPatch =
      patch.title !== undefined || patch.url !== undefined
        ? {
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.url !== undefined
              ? { url: patch.url ?? null }
              : {}),
          }
        : null;

    const resource = findResource(resourceId)?.resource;
    const subs =
      patch.title !== undefined ? (resource?.subResources ?? []) : undefined;
    const nextSchedule = textPatch
      ? updateScheduledResourceText(schedule, resourceId, textPatch, subs)
      : schedule;

    const subjects = current.subjects.map((subject) => ({
      ...subject,
      resources: subject.resources.map((item) => {
        if (item.id !== resourceId) return item;
        const next = { ...item, ...patch };
        if (patch.url !== undefined) {
          const trimmed = patch.url?.trim() ?? "";
          if (trimmed) next.url = trimmed;
          else delete next.url;
        }
        return next;
      }),
    }));

    persist({
      ...current,
      subjects,
      generatedSchedule: nextSchedule,
    });
  }

  function updateScheduledResourcePriority(
    resourceId: string,
    priority: number | undefined,
  ) {
    const found = findResource(resourceId);
    if (!found) return;
    updateResourcePriority(found.subjectId, resourceId, priority);
  }

  function closeSplitEditor() {
    setSplitEditorResourceId(null);
    setSplitEditorAnchorSessionId(null);
    setSplitAddDate("");
    setSplitExtraDates([]);
  }

  function openSplitEditor(resourceId: string, sessionId: string) {
    if (
      splitEditorResourceId === resourceId &&
      splitEditorAnchorSessionId === sessionId
    ) {
      closeSplitEditor();
      return;
    }
    setSplitEditorResourceId(resourceId);
    setSplitEditorAnchorSessionId(sessionId);
    setSplitAddDate("");
    setSplitExtraDates([]);
  }

  function currentSplitParts(resourceId: string): ResourceSplitPart[] {
    const days = planRef.current?.generatedSchedule?.days ?? [];
    return collectResourceSplit(days, resourceId);
  }

  function resourceHasSubs(resourceId: string): boolean {
    return Boolean(findResource(resourceId)?.resource.subResources?.length);
  }

  function commitResourceSplit(
    resourceId: string,
    parts: ResourceSplitPart[],
  ) {
    const current = planRef.current;
    const schedule = current?.generatedSchedule;
    if (!current || !schedule) return;
    persistScheduleEdit(
      applyResourceSplit(schedule, resourceId, parts),
      resourceId,
    );
  }

  function commitSubResourceDaySplit(
    resourceId: string,
    assignments: SubResourceDayAssignment[],
  ) {
    const current = planRef.current;
    const schedule = current?.generatedSchedule;
    const found = findResource(resourceId);
    if (!current || !schedule || !found) return;
    if (assignments.every((a) => !a.date)) {
      setStatus("Keep at least one sub-resource on a day.");
      return;
    }
    const nextSchedule = applySubResourceDaySplit(
      schedule,
      found.resource,
      assignments,
    );
    persistScheduleEdit(nextSchedule, resourceId);
    // Drop extra empty dates that now have sessions.
    const used = new Set(
      assignments.map((a) => a.date).filter((d): d is string => Boolean(d)),
    );
    setSplitExtraDates((prev) => prev.filter((d) => !used.has(d)));
    // Keep editor / split anchor on a remaining session for this resource.
    const nextParts = collectResourceSplit(nextSchedule.days, resourceId);
    const stillAnchored = nextParts.some(
      (p) => p.sessionId === splitEditorAnchorSessionId,
    );
    const stillEditing = nextParts.some(
      (p) => p.sessionId === editingSessionId,
    );
    if (!stillAnchored || !stillEditing) {
      const nextId = nextParts[0]?.sessionId ?? null;
      if (!stillAnchored) setSplitEditorAnchorSessionId(nextId);
      if (!stillEditing && editingSessionId) setEditingSessionId(nextId);
    }
  }

  function setSplitPartMinutes(
    resourceId: string,
    sessionId: string,
    minutes: number,
  ) {
    const parts = currentSplitParts(resourceId).map((part) =>
      part.sessionId === sessionId
        ? { ...part, minutes: Math.max(0, Math.round(minutes)) }
        : part,
    );
    commitResourceSplit(resourceId, parts);
  }

  function setSplitTotalMinutes(resourceId: string, totalMinutes: number) {
    const parts = scaleSplitParts(
      currentSplitParts(resourceId),
      totalMinutes,
    );
    commitResourceSplit(resourceId, parts);
  }

  function removeSplitPart(resourceId: string, sessionId: string) {
    const parts = currentSplitParts(resourceId);
    if (parts.length <= 1) return;
    const next = parts.filter((part) => part.sessionId !== sessionId);
    commitResourceSplit(resourceId, next);
    if (splitEditorAnchorSessionId === sessionId) {
      setSplitEditorAnchorSessionId(next[0]?.sessionId ?? null);
    }
  }

  function removeSplitDay(resourceId: string, date: string) {
    if (resourceHasSubs(resourceId)) {
      const found = findResource(resourceId);
      const days = planRef.current?.generatedSchedule?.days ?? [];
      const splitDays = collectResourceSplitDays(days, resourceId);
      const allDates = new Set([
        ...splitDays.map((d) => d.date),
        ...splitExtraDates,
      ]);
      if (allDates.size <= 1) return;
      const assignments = collectSubResourceDayAssignments(
        days,
        resourceId,
        found?.resource.subResources ?? [],
      ).map((a) => (a.date === date ? { ...a, date: null } : a));
      setSplitExtraDates((prev) => prev.filter((d) => d !== date));
      commitSubResourceDaySplit(resourceId, assignments);
      return;
    }
    const parts = currentSplitParts(resourceId);
    const onDay = parts.filter((part) => part.date === date);
    if (onDay.length === 0 || parts.length - onDay.length < 1) return;
    const next = parts.filter((part) => part.date !== date);
    commitResourceSplit(resourceId, next);
    if (
      splitEditorAnchorSessionId &&
      onDay.some((part) => part.sessionId === splitEditorAnchorSessionId)
    ) {
      setSplitEditorAnchorSessionId(next[0]?.sessionId ?? null);
    }
  }

  function toggleSubOnSplitDay(
    resourceId: string,
    subId: string,
    date: string,
    checked: boolean,
  ) {
    const found = findResource(resourceId);
    const days = planRef.current?.generatedSchedule?.days ?? [];
    const assignments = collectSubResourceDayAssignments(
      days,
      resourceId,
      found?.resource.subResources ?? [],
    ).map((a) => {
      if (a.subId !== subId) return a;
      if (checked) return { ...a, date };
      if (a.date === date) return { ...a, date: null };
      return a;
    });
    commitSubResourceDaySplit(resourceId, assignments);
  }

  function addSplitDay(resourceId: string, date: string) {
    const iso = date.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return;

    if (resourceHasSubs(resourceId)) {
      const days = planRef.current?.generatedSchedule?.days ?? [];
      const existing = collectResourceSplitDays(days, resourceId);
      if (
        existing.some((d) => d.date === iso) ||
        splitExtraDates.includes(iso)
      ) {
        setStatus("That day already has this resource.");
        return;
      }
      setSplitExtraDates((prev) => [...prev, iso].sort());
      setSplitAddDate("");
      setScheduleDayOpenOverrides((prev) => ({ ...prev, [iso]: true }));
      return;
    }

    const parts = currentSplitParts(resourceId);
    if (parts.some((part) => part.date === iso)) {
      setStatus("That day already has this resource.");
      return;
    }
    const total = resourceSplitTotal(parts);
    const share =
      parts.length === 0
        ? Math.max(15, Math.round(total || 60))
        : Math.max(15, Math.round(total / (parts.length + 1)));
    const nextParts =
      parts.length === 0
        ? [
            {
              date: iso,
              sessionId: createId("sess"),
              minutes: share,
            },
          ]
        : scaleSplitParts(
            [
              ...parts,
              {
                date: iso,
                sessionId: createId("sess"),
                minutes: share,
              },
            ],
            total > 0 ? total : share * (parts.length + 1),
          );
    commitResourceSplit(resourceId, nextParts);
    setSplitAddDate("");
    setScheduleDayOpenOverrides((prev) => ({ ...prev, [iso]: true }));
  }

  /** Create a blank subject resource and schedule it on `date`. */
  function addResourceToScheduleDay(date: string, subjectId: string) {
    const current = planRef.current;
    const schedule = current?.generatedSchedule;
    if (!current || !schedule) return;
    const subject = current.subjects.find((s) => s.id === subjectId);
    if (!subject) return;

    const minutes = Math.max(
      15,
      Math.round(
        current.settings.sessionMinutes ?? SETTINGS_FALLBACKS.sessionMinutes,
      ),
    );
    const resource: Resource = {
      id: createId("res"),
      title: "",
      hours: minutes / 60,
    };
    const session: ScheduleSession = {
      id: createId("sess"),
      subjectId: subject.id,
      resourceId: resource.id,
      subjectName: subject.name,
      title: "",
      minutes,
    };

    let days = schedule.days.map((day) =>
      day.date === date
        ? { ...day, sessions: [...day.sessions, session] }
        : day,
    );
    if (!days.some((day) => day.date === date)) {
      days = [...days, { date, sessions: [session] }].sort((a, b) =>
        a.date.localeCompare(b.date),
      );
    }

    persist({
      ...current,
      subjects: current.subjects.map((s) =>
        s.id === subjectId
          ? { ...s, resources: [...s.resources, resource] }
          : s,
      ),
      generatedSchedule: { ...schedule, days },
    });

    setAddingScheduleDate(null);
    setScheduleMoving(false);
    clearScheduleDrag();
    setScheduleEditing(true);
    setEditingSessionId(session.id);
    setScheduleDayOpenOverrides((prev) => ({ ...prev, [date]: true }));
  }

  function beginAddResourceToScheduleDay(date: string) {
    const subjects = planRef.current?.subjects ?? [];
    if (subjects.length === 0) {
      setStatus("Add a subject first, then you can schedule resources.");
      return;
    }
    if (subjects.length === 1) {
      addResourceToScheduleDay(date, subjects[0].id);
      return;
    }
    setAddingScheduleDate((prev) => (prev === date ? null : date));
  }

  function moveScheduleSession(fromId: string, toId: string, edge: DropEdge) {
    const current = planRef.current;
    const schedule = current?.generatedSchedule;
    if (!current || !schedule) return;

    let moved: ScheduleSession | null = null;
    let days = schedule.days.map((day) => ({
      ...day,
      sessions: day.sessions.filter((session) => {
        if (session.id !== fromId) return true;
        moved = session;
        return false;
      }),
    }));
    if (!moved) return;

    const emptyDate = parseEmptyDayRowId(toId);
    if (emptyDate) {
      const existing = days.find((day) => day.date === emptyDate);
      if (existing) {
        days = days.map((day) =>
          day.date === emptyDate
            ? { ...day, sessions: [...day.sessions, moved!] }
            : day,
        );
      } else {
        days = [...days, { date: emptyDate, sessions: [moved] }];
      }
    } else {
      const targetDay = days.find((day) =>
        day.sessions.some((session) => session.id === toId),
      );
      if (!targetDay) return;
      const sessions = [...targetDay.sessions];
      let insertIdx = sessions.findIndex((session) => session.id === toId);
      if (insertIdx < 0) return;
      if (edge === "after") insertIdx += 1;
      sessions.splice(insertIdx, 0, moved);
      days = days.map((day) =>
        day.date === targetDay.date ? { ...day, sessions } : day,
      );
    }

    days = days
      .filter((day) => day.sessions.length > 0)
      .sort((a, b) => a.date.localeCompare(b.date));

    persist({
      ...current,
      generatedSchedule: { ...schedule, days },
    });
  }

  const scheduleListDays = useMemo(() => {
    const days = plan?.generatedSchedule?.days ?? [];
    if (!days.length) return [];
    const byDate = new Map(days.map((day) => [day.date, day.sessions]));
    return eachIsoDate(days[0].date, days[days.length - 1].date).map(
      (date) => ({
        date,
        sessions: byDate.get(date) ?? [],
      }),
    );
  }, [plan?.generatedSchedule]);

  const scheduleToday = todayIso();

  function isScheduleDayOpen(
    date: string,
    sessions: ScheduleSession[],
  ): boolean {
    const override = scheduleDayOpenOverrides[date];
    if (override !== undefined) return override;
    return defaultScheduleDayOpen(date, sessions, scheduleToday);
  }

  function toggleScheduleDayOpen(
    date: string,
    sessions: ScheduleSession[],
  ): void {
    setScheduleDayOpenOverrides((prev) => ({
      ...prev,
      [date]: !isScheduleDayOpen(date, sessions),
    }));
  }

  const sessionDayById = useMemo(() => {
    const map = new Map<string, string>();
    for (const day of plan?.generatedSchedule?.days ?? []) {
      for (const session of day.sessions) {
        if (session.id) map.set(session.id, day.date);
      }
    }
    return map;
  }, [plan?.generatedSchedule]);

  const scheduleOrderedIds = useMemo(() => {
    const ids: string[] = [];
    for (const day of scheduleListDays) {
      if (day.sessions.length === 0) {
        ids.push(emptyDayRowId(day.date));
        continue;
      }
      for (const session of day.sessions) {
        if (session.id) ids.push(session.id);
      }
    }
    return ids;
  }, [scheduleListDays]);

  const scheduleCheckNoOp = useCallback(
    (
      _orderedIds: string[],
      fromId: string,
      toId: string,
      edge: DropEdge,
    ): boolean => {
      if (parseEmptyDayRowId(toId)) return false;
      const fromDay = sessionDayById.get(fromId);
      const toDay = sessionDayById.get(toId);
      if (!fromDay || !toDay) return true;
      if (fromDay !== toDay) return false;
      const dayIds =
        scheduleListDays
          .find((day) => day.date === fromDay)
          ?.sessions.map((session) => session.id)
          .filter(Boolean) ?? [];
      return isNoOpDrop(dayIds, fromId, toId, edge);
    },
    [scheduleListDays, sessionDayById],
  );

  function commitSessionEditDraft(
    session: ScheduleSession,
    draft: SessionEditCommit,
  ) {
    const linked = findResource(session.resourceId);
    const resource = linked?.resource;
    const hasSubs = Boolean(resource?.subResources?.length);
    const current = planRef.current;
    if (!current) {
      setEditingSessionId(null);
      closeSplitEditor();
      return;
    }

    let next: Plan = current;
    let schedule = next.generatedSchedule;
    let touched = false;

    const patchResource = (
      resourceId: string,
      patch: Partial<Pick<Resource, "title" | "url" | "dividable">>,
      opts?: { preserveSubChunkTitles?: boolean },
    ) => {
      const textPatch =
        patch.title !== undefined || patch.url !== undefined
          ? {
              ...(patch.title !== undefined ? { title: patch.title } : {}),
              ...(patch.url !== undefined
                ? { url: patch.url ?? null }
                : {}),
            }
          : null;
      if (schedule && textPatch) {
        const subsForTitle =
          opts?.preserveSubChunkTitles && patch.title !== undefined
            ? resourceId === session.resourceId
              ? (resource?.subResources ?? [])
              : (findResource(resourceId)?.resource.subResources ?? [])
            : undefined;
        schedule = updateScheduledResourceText(
          schedule,
          resourceId,
          textPatch,
          subsForTitle,
        );
      }
      next = {
        ...next,
        subjects: next.subjects.map((subject) => ({
          ...subject,
          resources: subject.resources.map((r) => {
            if (r.id !== resourceId) return r;
            const updated = { ...r, ...patch };
            if (patch.url !== undefined) {
              const trimmed = patch.url?.trim() ?? "";
              if (trimmed) updated.url = trimmed;
              else delete updated.url;
            }
            return updated;
          }),
        })),
        generatedSchedule: schedule,
      };
      touched = true;
    };

    const matchedSub =
      hasSubs && resource
        ? matchSessionToSubResource(session, resource.subResources ?? [])
        : undefined;
    // Title field is the parent resource name when sub-resources exist — never
    // rename the resource to "Quiz 1" just because this row is a chunk session.
    const currentParentTitle = hasSubs
      ? (resource?.title ?? session.title)
      : session.title;

    if (draft.title !== currentParentTitle) {
      patchResource(
        session.resourceId,
        { title: draft.title },
        { preserveSubChunkTitles: hasSubs },
      );
    } else if (
      !matchedSub &&
      resource &&
      draft.title.trim() !== resource.title.trim()
    ) {
      // Heal a drifted parent session title (old bug) into the resource.
      patchResource(
        session.resourceId,
        { title: draft.title },
        { preserveSubChunkTitles: true },
      );
    }

    const prevUrl = (session.url ?? "").trim();
    const nextUrl = draft.url.trim();
    if (nextUrl !== prevUrl) {
      patchResource(session.resourceId, { url: nextUrl || undefined });
    }

    if (resource && draft.dividable !== Boolean(resource.dividable)) {
      patchResource(session.resourceId, { dividable: draft.dividable });
    }

    if (resource && linked) {
      const raw = draft.priority.trim();
      const nextPri = raw === "" ? undefined : Number(raw);
      if (
        nextPri !== resource.priority &&
        (nextPri === undefined || (!Number.isNaN(nextPri) && nextPri >= 1))
      ) {
        const subjectNow = next.subjects.find((s) => s.id === linked.subjectId);
        if (subjectNow) {
          const snapshot = snapshotPriorities(subjectNow.resources);
          const resources = applyResourcePriority(
            subjectNow.resources,
            session.resourceId,
            nextPri,
          );
          if (resources !== subjectNow.resources) {
            priorityUndoRef.current = {
              subjectId: linked.subjectId,
              snapshot,
            };
            next = {
              ...next,
              subjects: next.subjects.map((s) =>
                s.id === linked.subjectId ? { ...s, resources } : s,
              ),
            };
            touched = true;
          }
        }
      }
    }

    if (linked && resource?.subResources?.length) {
      const titleById = new Map<string, { prev: string; next: string }>();
      let hoursChanged = false;
      for (const sub of resource.subResources) {
        const nextTitle = draft.subTitles[sub.id];
        if (nextTitle !== undefined && nextTitle !== sub.title) {
          titleById.set(sub.id, { prev: sub.title, next: nextTitle });
        }
        if (
          Object.prototype.hasOwnProperty.call(draft.subHours, sub.id) &&
          draft.subHours[sub.id] !== sub.hours
        ) {
          hoursChanged = true;
        }
      }
      if (titleById.size > 0 || hoursChanged) {
        next = {
          ...next,
          subjects: next.subjects.map((subject) =>
            subject.id !== linked.subjectId
              ? subject
              : {
                  ...subject,
                  resources: subject.resources.map((r) => {
                    if (r.id !== session.resourceId) return r;
                    return withSubResourceHoursRollup({
                      ...r,
                      subResources: (r.subResources ?? []).map((sub) => {
                        const titleChange = titleById.get(sub.id);
                        const nextSub = titleChange
                          ? { ...sub, title: titleChange.next }
                          : { ...sub };
                        if (
                          Object.prototype.hasOwnProperty.call(
                            draft.subHours,
                            sub.id,
                          )
                        ) {
                          const hours = draft.subHours[sub.id];
                          if (hours == null || !(hours > 0)) {
                            delete nextSub.hours;
                          } else {
                            nextSub.hours = hours;
                          }
                        }
                        return nextSub;
                      }),
                    });
                  }),
                },
          ),
        };
        if (schedule && titleById.size > 0) {
          let days = schedule.days;
          for (const [subId, { prev, next: nextTitle }] of titleById) {
            if (nextTitle === prev) continue;
            days = days.map((day) => ({
              ...day,
              sessions: day.sessions.map((s) => {
                if (s.resourceId !== session.resourceId) return s;
                if (s.subResourceId === subId) {
                  return { ...s, title: nextTitle };
                }
                if (
                  !s.subResourceId &&
                  prev.trim() &&
                  s.title === prev
                ) {
                  return {
                    ...s,
                    title: nextTitle,
                    subResourceId: subId,
                  };
                }
                return s;
              }),
            }));
          }
          schedule = { ...schedule, days };
          next = { ...next, generatedSchedule: schedule };
        }
        touched = true;
      }
    }

    const nextMinutes = Math.max(0, Math.round(draft.minutes));
    if (schedule && nextMinutes !== session.minutes && nextMinutes > 0) {
      schedule = updateSessionMinutes(schedule, session.id, nextMinutes);
      next = { ...next, generatedSchedule: schedule };
      // Keep resource hours in sync when this isn't a sub-resource rollup.
      if (!resource?.subResources?.length) {
        const parts = collectResourceSplit(schedule.days, session.resourceId);
        next = syncResourceHours(
          next,
          session.resourceId,
          resourceSplitTotal(parts),
        );
      }
      touched = true;
    }

    if (touched) persist(next);

    setEditingSessionId(null);
    closeSplitEditor();
  }

  function sessionBody(session: ScheduleSession) {
    const color = subjectColorById.get(session.subjectId);
    const done = Boolean(session.done);
    const linked = findResource(session.resourceId);
    const resource = linked?.resource;
    const storedSubs = (plan?.resourceSubboxes?.[session.resourceId] ??
      []) as SubBox[];
    const scheduleDays = plan?.generatedSchedule?.days ?? [];
    const sessionDate =
      scheduleDays.find((day) =>
        day.sessions.some((item) => item.id === session.id),
      )?.date ?? "";
    const daySessions = sessionDate
      ? (scheduleDays
          .find((day) => day.date === sessionDate)
          ?.sessions.filter(
            (item) => item.resourceId === session.resourceId,
          ) ?? [])
      : [session];
    const hasSubs = Boolean(resource?.subResources?.length);
    const resourceSubs = resource?.subResources ?? [];
    const sessionIsSubChunk =
      hasSubs && Boolean(matchSessionToSubResource(session, resourceSubs));
    const dayHasSubSessions = daySessions.some((item) =>
      Boolean(matchSessionToSubResource(item, resourceSubs)),
    );
    const fromDay = hasSubs
      ? subBoxesForDay(resource, daySessions, storedSubs)
      : [];
    // Chunk sessions keyed by session id so checklist toggles mark the
    // scheduled session done (same as nestedResourceRow).
    const chunkDaySubs: SubBox[] = dayHasSubSessions
      ? daySessions.flatMap((item) => {
          const sub = matchSessionToSubResource(item, resourceSubs);
          if (!sub) return [];
          return [
            {
              id: item.id,
              text: sub.title.trim() || item.title,
              done: Boolean(item.done),
              ...(item.minutes > 0
                ? { estimateMinutes: item.minutes }
                : {}),
            },
          ];
        })
      : [];
    const isExpanded =
      scheduleEditing && editingSessionId === session.id;
    // Day-split: only show subs scheduled that day. Parent-only day: full
    // checklist. While editing a chunk row, still show that day's nested
    // quizzes under the parent editor (don't flatten to a bare Quiz 1 title).
    const fromSubResources = hasSubs
      ? sessionIsSubChunk && !isExpanded
        ? []
        : dayHasSubSessions
          ? isExpanded
            ? chunkDaySubs
            : fromDay
          : subBoxesFromSubResources(resource, storedSubs)
      : subBoxesFromSubResources(resource, storedSubs);
    const subs =
      fromSubResources.length > 0
        ? fromSubResources
        : hasSubs
          ? []
          : storedSubs;
    const chunkSubIds = new Set(chunkDaySubs.map((sub) => sub.id));
    const splitParts = isExpanded
      ? collectResourceSplit(scheduleDays, session.resourceId)
      : [];
    const scheduledSplitDays = isExpanded
      ? collectResourceSplitDays(scheduleDays, session.resourceId)
      : [];
    const extraDays: ResourceSplitDay[] =
      isExpanded && splitEditorResourceId === session.resourceId
        ? splitExtraDates
            .filter(
              (date) => !scheduledSplitDays.some((day) => day.date === date),
            )
            .map((date) => ({ date, minutes: 0, sessionIds: [] }))
        : [];
    const splitDays = [...scheduledSplitDays, ...extraDays].sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    const subAssignments =
      isExpanded && hasSubs
        ? collectSubResourceDayAssignments(
            scheduleDays,
            session.resourceId,
            resource?.subResources ?? [],
          )
        : [];
    const splitCount = hasSubs
      ? Math.max(splitDays.length, scheduledSplitDays.length)
      : splitParts.length;
    const splitOpen =
      splitEditorResourceId === session.resourceId &&
      splitEditorAnchorSessionId === session.id;
    const showSplitPanel =
      isExpanded &&
      splitOpen &&
      (hasSubs ? splitDays.length > 0 : splitParts.length > 0);
    const totalMinutes = hasSubs
      ? (resource?.subResources ?? []).reduce((sum, sub) => {
          if (
            typeof sub.hours !== "number" ||
            !Number.isFinite(sub.hours) ||
            sub.hours <= 0
          ) {
            return sum;
          }
          return sum + Math.round(sub.hours * 60);
        }, 0)
      : splitParts.length > 0
        ? resourceSplitTotal(splitParts)
        : session.minutes;

    if (isExpanded) {
      const groupSessions = dayHasSubSessions ? daySessions : [session];
      const groupDone =
        groupSessions.length > 0 &&
        groupSessions.every((item) => Boolean(item.done));
      return (
        <div className="py-2 text-sm">
          <div className="flex items-start gap-2">
            <Checkbox
              checked={groupDone}
              onCheckedChange={() => {
                const nextDone = !groupDone;
                if (groupSessions.length > 1) {
                  setSessionsDone(
                    groupSessions.map((item) => ({
                      sessionId: item.id,
                      done: nextDone,
                    })),
                  );
                } else {
                  toggleSessionDone(session.id);
                }
              }}
              className="mt-2.5"
              aria-label={`Mark ${session.subjectName}: ${resource?.title ?? session.title} complete`}
            />
            <ScheduleSessionEditCard
              session={session}
              color={color}
              resource={resource}
              linkedSubjectId={linked?.subjectId}
              splitParts={splitParts}
              splitDays={splitDays}
              subAssignments={subAssignments}
              splitCount={splitCount}
              splitOpen={splitOpen}
              showSplitPanel={showSplitPanel}
              totalMinutes={totalMinutes}
              splitEditorActive={
                splitEditorResourceId === session.resourceId
              }
              splitAddDate={splitAddDate}
              onSplitAddDateChange={setSplitAddDate}
              onCommit={(draft) => commitSessionEditDraft(session, draft)}
              onCancel={() => {
                setEditingSessionId(null);
                closeSplitEditor();
              }}
              onSetSplitTotal={(minutes) =>
                setSplitTotalMinutes(session.resourceId, minutes)
              }
              onSetSplitPartMinutes={(partSessionId, minutes) =>
                setSplitPartMinutes(
                  session.resourceId,
                  partSessionId,
                  minutes,
                )
              }
              onRemoveSplitPart={(partSessionId) =>
                removeSplitPart(session.resourceId, partSessionId)
              }
              onRemoveSplitDay={(date) =>
                removeSplitDay(session.resourceId, date)
              }
              onAddSplitDay={(date) =>
                addSplitDay(session.resourceId, date)
              }
              onToggleSubOnDay={(subId, date, checked) =>
                toggleSubOnSplitDay(
                  session.resourceId,
                  subId,
                  date,
                  checked,
                )
              }
              onOpenSplitEditor={() =>
                openSplitEditor(session.resourceId, session.id)
              }
              onUndoPriority={undoResourcePriority}
              onAddSubResource={() => {
                if (!linked) return;
                addSubResource(linked.subjectId, session.resourceId);
              }}
              onRemoveSubResource={(subId) => {
                if (!linked) return;
                removeSubResource(
                  linked.subjectId,
                  session.resourceId,
                  subId,
                );
              }}
            />
          </div>
          {subs.length > 0 ? (
            <div className="mt-1.5 ml-9 border-l border-seafoam/40 pl-2.5">
              <SubBoxList
                listKey={`study:${plan?.id ?? ""}:${session.resourceId}:${session.id}`}
                items={subs}
                onChange={(next) => {
                  if (chunkSubIds.size > 0) {
                    const updates = next
                      .filter((sub) => chunkSubIds.has(sub.id))
                      .map((sub) => ({
                        sessionId: sub.id,
                        done: sub.done,
                      }))
                      .filter((update) => {
                        const prev = daySessions.find(
                          (item) => item.id === update.sessionId,
                        );
                        return Boolean(prev) && prev!.done !== update.done;
                      });
                    if (updates.length > 0) setSessionsDone(updates);
                    const manualNext = next.filter(
                      (sub) => !chunkSubIds.has(sub.id),
                    );
                    setSessionResourceSubboxes(
                      session.resourceId,
                      manualNext,
                    );
                    return;
                  }
                  setSessionResourceSubboxes(session.resourceId, next);
                }}
              />
            </div>
          ) : null}
        </div>
      );
    }

    const canOpenEditor = scheduleEditing;
    return (
      <div className="py-2 text-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2">
            <Checkbox
              checked={done}
              onCheckedChange={() => toggleSessionDone(session.id)}
              className="mt-0.5"
              aria-label={`Mark ${session.subjectName}: ${session.title} complete`}
            />
            <div
              role={canOpenEditor ? "button" : undefined}
              tabIndex={canOpenEditor ? 0 : undefined}
              onClick={
                canOpenEditor
                  ? (event) => {
                      const target = event.target as HTMLElement;
                      if (target.closest("a")) return;
                      setEditingSessionId(session.id);
                    }
                  : undefined
              }
              onKeyDown={
                canOpenEditor
                  ? (event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setEditingSessionId(session.id);
                      }
                    }
                  : undefined
              }
              className={`flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 rounded-sm ${
                done ? "text-muted-foreground line-through" : "text-ink"
              } ${
                canOpenEditor
                  ? "cursor-text outline-none hover:bg-secondary/40 focus-visible:bg-secondary/40"
                  : ""
              }`}
            >
              <strong style={!done && color ? { color } : undefined}>
                {session.subjectName}
              </strong>
              <span aria-hidden>·</span>
              <span>{session.title}</span>
              {session.isReview && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 no-underline">
                  review
                </span>
              )}
              {session.url && (
                <a
                  href={session.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open link"
                  title="Open link"
                  className="inline-flex shrink-0 text-seafoam no-underline hover:opacity-80"
                  onClick={(event) => event.stopPropagation()}
                >
                  <ExternalLink className="size-3.5" />
                </a>
              )}
            </div>
          </div>
          <span className="shrink-0 text-muted-foreground">
            {formatDuration(session.minutes)}
          </span>
        </div>
        {subs.length > 0 ? (
          <div className="mt-1.5 ml-7 border-l border-seafoam/40 pl-2.5">
            <SubBoxList
              listKey={`study:${plan?.id ?? ""}:${session.resourceId}:${session.id}`}
              items={subs}
              onChange={(next) =>
                setSessionResourceSubboxes(session.resourceId, next)
              }
            />
          </div>
        ) : null}
      </div>
    );
  }

  function sessionRow(session: ScheduleSession, key: string) {
    if (!scheduleMoving) {
      return (
        <li
          key={key}
          className="list-none border-t border-border/50 first:border-t-0"
        >
          {sessionBody(session)}
        </li>
      );
    }
    return (
      <ReorderRow
        key={key}
        rowId={session.id}
        label={`${session.subjectName}: ${session.title}`}
        isMoving={scheduleMoving}
        dragId={scheduleDragId}
        dragHeight={scheduleDragHeight}
        dropIndicator={scheduleDropIndicator}
        orderedIds={scheduleOrderedIds}
        setDragId={setScheduleDragId}
        setDragHeight={setScheduleDragHeight}
        setDropIndicator={setScheduleDropIndicator}
        onReorder={moveScheduleSession}
        checkNoOp={scheduleCheckNoOp}
        className="border-t border-border/50 first:border-t-0"
        draggingClassName="border-t border-border/50 bg-transparent opacity-35 first:border-t-0"
      >
        {sessionBody(session)}
      </ReorderRow>
    );
  }

  function nestedResourceRow(box: StudyBoardBox) {
    const children = box.sessionChildren ?? [];
    const derivedSubs: SubBox[] = children.map((child) => ({
      id: child.sessionId,
      text: child.text,
      done: child.done,
      ...(child.estimateMinutes > 0
        ? { estimateMinutes: child.estimateMinutes }
        : {}),
    }));
    const stored = (plan?.resourceSubboxes?.[box.resourceId] ??
      []) as SubBox[];
    const resource = findResource(box.resourceId)?.resource;
    const subIds = new Set(
      (resource?.subResources ?? []).map((sub) => sub.id),
    );
    const derivedIds = new Set(derivedSubs.map((sub) => sub.id));
    // Session children already express that day's sub-resources — only keep
    // truly manual extras, never re-add every sub-resource.
    const extras = stored.filter(
      (sub) => !derivedIds.has(sub.id) && !subIds.has(sub.id),
    );
    const subs = [...derivedSubs, ...extras];
    const firstSession = plan?.generatedSchedule?.days
      .flatMap((day) => day.sessions)
      .find((session) => session.id === box.sessionId);
    const subjectName = firstSession?.subjectName ?? "";
    const color = firstSession
      ? subjectColorById.get(firstSession.subjectId)
      : undefined;
    const parentTitle = box.tags.some((id) => id !== "optional")
      ? box.text
      : box.text.includes(":")
        ? box.text.slice(box.text.indexOf(":") + 1).trim() || box.text
        : box.text;
    const rowId = box.id;
    const subOpen = openScheduleSubs[rowId] !== false;
    const canOpenEditor = scheduleEditing && Boolean(firstSession);
    const openGroupEditor = () => {
      if (!firstSession) return;
      setEditingSessionId(firstSession.id);
    };
    return (
      <li
        key={rowId}
        className="list-none border-t border-border/50 first:border-t-0"
      >
        <div className="py-2 text-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2">
              <SubBoxToggle
                count={subs.length}
                open={subOpen}
                onToggle={() =>
                  setOpenScheduleSubs((cur) => ({
                    ...cur,
                    [rowId]: !subOpen,
                  }))
                }
              />
              <Checkbox
                checked={box.done}
                onCheckedChange={() => {
                  const nextDone = !box.done;
                  setSessionsDone(
                    children.map((child) => ({
                      sessionId: child.sessionId,
                      done: nextDone,
                    })),
                  );
                }}
                className="mt-0.5"
                aria-label={`Mark ${subjectName}: ${parentTitle} complete`}
              />
              <div
                role={canOpenEditor ? "button" : undefined}
                tabIndex={canOpenEditor ? 0 : undefined}
                onClick={
                  canOpenEditor
                    ? (event) => {
                        const target = event.target as HTMLElement;
                        if (target.closest("a")) return;
                        openGroupEditor();
                      }
                    : undefined
                }
                onKeyDown={
                  canOpenEditor
                    ? (event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          openGroupEditor();
                        }
                      }
                    : undefined
                }
                className={`flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 rounded-sm ${
                  box.done ? "text-muted-foreground line-through" : "text-ink"
                } ${
                  canOpenEditor
                    ? "cursor-text outline-none hover:bg-secondary/40 focus-visible:bg-secondary/40"
                    : ""
                }`}
              >
                {subjectName ? (
                  <>
                    <strong
                      style={!box.done && color ? { color } : undefined}
                    >
                      {subjectName}
                    </strong>
                    <span aria-hidden>·</span>
                  </>
                ) : null}
                <span>{parentTitle}</span>
                {box.url ? (
                  <a
                    href={box.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open link"
                    title="Open link"
                    className="inline-flex shrink-0 text-seafoam no-underline hover:opacity-80"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <ExternalLink className="size-3.5" />
                  </a>
                ) : null}
              </div>
            </div>
            <span className="shrink-0 text-muted-foreground">
              {formatDuration(box.estimateMinutes)}
            </span>
          </div>
          {subs.length > 0 && subOpen ? (
            <div className="mt-1.5 ml-7 border-l border-seafoam/40 pl-2.5">
              <SubBoxList
                listKey={`study-group:${plan?.id ?? ""}:${box.resourceId}:${box.date}`}
                items={subs}
                onChange={(next) => {
                  const updates = next
                    .filter((sub) => derivedIds.has(sub.id))
                    .map((sub) => ({
                      sessionId: sub.id,
                      done: sub.done,
                    }))
                    .filter((update) => {
                      const prev = children.find(
                        (child) => child.sessionId === update.sessionId,
                      );
                      return Boolean(prev) && prev!.done !== update.done;
                    });
                  if (updates.length > 0) setSessionsDone(updates);
                  const manualNext = next.filter(
                    (sub) => !derivedIds.has(sub.id),
                  );
                  setSessionResourceSubboxes(box.resourceId, manualNext);
                }}
              />
            </div>
          ) : null}
        </div>
      </li>
    );
  }

  function daySessionRows(date: string, sessions: ScheduleSession[]) {
    // Move mode stays flat so individual chunks can be reordered. Edit mode
    // keeps sub-resource nesting under the parent title (Missed Quizzes, etc.).
    if (scheduleMoving || !plan) {
      return sessions.map((session, idx) =>
        sessionRow(session, session.id || `${session.resourceId}-${idx}`),
      );
    }
    const groups = groupDaySessionsForSubResources(plan, sessions, date);
    return groups.map((box) => {
      if (!box.sessionChildren?.length) {
        const session =
          sessions.find((item) => item.id === box.sessionId) ??
          sessions.find((item) => item.resourceId === box.resourceId);
        if (!session) return null;
        return sessionRow(
          session,
          session.id || `${session.resourceId}-solo`,
        );
      }
      if (
        scheduleEditing &&
        editingSessionId &&
        (box.sessionId === editingSessionId ||
          box.sessionChildren.some(
            (child) => child.sessionId === editingSessionId,
          ))
      ) {
        const session =
          sessions.find((item) => item.id === editingSessionId) ??
          sessions.find((item) => item.id === box.sessionId);
        if (session) {
          return sessionRow(session, box.id);
        }
      }
      return nestedResourceRow(box);
    });
  }

  function dayAddResourceControl(date: string, empty = false) {
    const subjects = plan?.subjects ?? [];
    const picking = addingScheduleDate === date && subjects.length > 1;

    if (subjects.length === 0) {
      return (
        <p className="py-2 text-sm text-muted-foreground">
          {empty
            ? "Nothing scheduled. Add a subject first to create resources."
            : "Add a subject first to create resources."}
        </p>
      );
    }

    if (picking) {
      return (
        <div className="py-2">
          <p className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Subject
          </p>
          <div className="flex flex-wrap gap-2">
            {subjects.map((subject) => {
              const color = subjectColorById.get(subject.id);
              return (
                <button
                  key={subject.id}
                  type="button"
                  className={btnClass}
                  style={
                    color
                      ? {
                          color,
                          borderColor: `${color}55`,
                          backgroundColor: `${color}14`,
                        }
                      : undefined
                  }
                  onClick={() => addResourceToScheduleDay(date, subject.id)}
                >
                  {subject.name.trim() || "Untitled"}
                </button>
              );
            })}
            <button
              type="button"
              className={btnGhostClass}
              onClick={() => setAddingScheduleDate(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className={empty ? "py-2" : "pt-1 pb-0.5"}>
        <button
          type="button"
          className={`${btnGhostClass} gap-1.5 !px-2`}
          aria-label={`Add resource on ${formatShort(date)}`}
          title="Add a resource to this day"
          onClick={() => beginAddResourceToScheduleDay(date)}
        >
          <Plus className="size-3.5" aria-hidden />
          {empty ? "Add resource" : null}
          <span className="sr-only">{empty ? "" : "Add resource"}</span>
        </button>
      </div>
    );
  }

  function emptyDayDropRow(date: string) {
    if (!scheduleMoving) {
      if (!scheduleEditing) {
        return (
          <li className="list-none py-2 text-sm text-muted-foreground">
            Nothing scheduled.
          </li>
        );
      }
      return (
        <li className="list-none">{dayAddResourceControl(date, true)}</li>
      );
    }
    return (
      <ReorderRow
        rowId={emptyDayRowId(date)}
        label={`Empty ${formatShort(date)}`}
        isMoving={scheduleMoving}
        dragId={scheduleDragId}
        dragHeight={scheduleDragHeight}
        dropIndicator={scheduleDropIndicator}
        orderedIds={scheduleOrderedIds}
        setDragId={setScheduleDragId}
        setDragHeight={setScheduleDragHeight}
        setDropIndicator={setScheduleDropIndicator}
        onReorder={moveScheduleSession}
        checkNoOp={scheduleCheckNoOp}
        className="rounded-md"
        draggingClassName="rounded-md border-2 border-ink/70 bg-transparent opacity-35"
      >
        <p className="px-1 py-3 text-sm text-muted-foreground">
          Drop a session here
        </p>
      </ReorderRow>
    );
  }

  const weekChunks = useMemo(() => {
    const days = plan?.generatedSchedule?.days ?? [];
    if (!days.length) return [];
    const byDate = new Map(days.map((d) => [d.date, d]));
    const start = new Date(days[0].date + "T12:00:00");
    start.setDate(start.getDate() - start.getDay());
    const end = new Date(days[days.length - 1].date + "T12:00:00");
    const chunks: {
      date: string;
      label: string;
      sessions: (typeof days)[0]["sessions"];
    }[][] = [];
    const cursor = new Date(start);
    while (cursor <= end || chunks.length === 0) {
      const week: (typeof chunks)[number] = [];
      for (let i = 0; i < 7; i++) {
        const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`;
        const found = byDate.get(iso);
        week.push({
          date: iso,
          label: String(cursor.getDate()),
          sessions: found?.sessions ?? [],
        });
        cursor.setDate(cursor.getDate() + 1);
      }
      chunks.push(week);
      if (cursor > end && chunks.length > 0) break;
      if (chunks.length > 16) break;
    }
    return chunks;
  }, [plan?.generatedSchedule]);

  const weekDayDetailSessions = useMemo(() => {
    if (!weekDayDetailDate || !plan?.generatedSchedule) return [];
    return (
      plan.generatedSchedule.days.find((day) => day.date === weekDayDetailDate)
        ?.sessions ?? []
    );
  }, [plan?.generatedSchedule, weekDayDetailDate]);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading text-3xl font-semibold tracking-tight text-ink">
            Study Planner
          </h1>
          <HelperText className="mt-1 text-sm text-muted-foreground">
            Balanced plans from your resources and exam dates
          </HelperText>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {view !== "home" && (
            <button
              type="button"
              className={btnGhostClass}
              onClick={() => {
                cancelEditSubject();
                setView("home");
                void refreshHome();
              }}
            >
              All plans
            </button>
          )}
        </div>
      </div>

      {(status || generateProgress) && (
        <div className="mb-4 rounded-lg border border-seafoam/30 bg-seafoam/10 px-4 py-3 text-sm text-ink">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{status ?? generateProgress?.message}</span>
            {busy && generateProgress?.total != null && generateProgress.total > 0 && (
              <span className="tabular-nums text-xs text-muted-foreground">
                {Math.min(
                  100,
                  Math.round(
                    ((generateProgress.current ?? 0) / generateProgress.total) *
                      100,
                  ),
                )}
                %
              </span>
            )}
          </div>
          {busy && generateProgress && (
            <div
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-seafoam/25"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={
                generateProgress.total
                  ? Math.min(
                      100,
                      Math.round(
                        ((generateProgress.current ?? 0) /
                          generateProgress.total) *
                          100,
                      ),
                    )
                  : undefined
              }
              aria-label={generateProgress.message}
            >
              <div
                className="h-full rounded-full bg-seafoam transition-[width] duration-200 ease-out"
                style={{
                  width: `${
                    generateProgress.total
                      ? Math.min(
                          100,
                          Math.round(
                            ((generateProgress.current ?? 0) /
                              generateProgress.total) *
                              100,
                          ),
                        )
                      : 15
                  }%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {view === "home" && (
        <section className={panelClass}>
          <h2 className="font-heading text-xl font-semibold text-ink">
            Your plans
          </h2>
          <HelperText className="mt-1 text-sm text-muted-foreground">
            Create a plan, paste resources per subject, then generate a
            schedule.
          </HelperText>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <input
              className={`${fieldClass} min-w-[220px] max-w-sm`}
              placeholder="Plan name"
              value={newPlanName}
              onChange={(e) => setNewPlanName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleCreate();
              }}
            />
            <button
              type="button"
              className={btnPrimaryClass}
              onClick={() => void handleCreate()}
            >
              New plan
            </button>
          </div>
          <div className="mt-5 space-y-3">
            {summaries.length === 0 && (
              <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                No plans yet. Start with a name above.
              </div>
            )}
            {summaries.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/80 bg-background/80 px-4 py-3"
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => void openPlan(s.id)}
                >
                  <strong className="block text-ink">{s.name}</strong>
                  <span className="text-sm text-muted-foreground">
                    {s.subjectCount} subject{s.subjectCount === 1 ? "" : "s"}
                    {s.examSoonest ? ` · next exam ${s.examSoonest}` : ""}
                    {` · updated ${new Date(s.updatedAt).toLocaleDateString()}`}
                  </span>
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={btnClass}
                    onClick={() => void openPlan(s.id)}
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    className={btnDangerClass}
                    onClick={() => void handleDelete(s.id)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {view === "editor" && plan && (
        <>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-[260px] flex-1">
              <label className={labelClass}>Plan name</label>
              <input
                className={fieldClass}
                value={planNameDraft}
                onChange={(e) => setPlanNameDraft(e.target.value)}
                onBlur={() => {
                  const current = planRef.current;
                  if (!current) return;
                  const name = planNameDraft.trim() || "Untitled plan";
                  if (name === current.name) return;
                  persist({ ...current, name });
                }}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={btnPrimaryClass}
                disabled={busy}
                onClick={() => void generate()}
              >
                {busy ? "Generating…" : "Generate"}
              </button>
            </div>
          </div>

          <div className="mb-4 flex flex-wrap gap-1 rounded-lg border border-border/70 bg-card/60 p-1 backdrop-blur-sm">
            {(
              [
                ["subjects", "Subjects"],
                ["plan-settings", "Plan settings"],
                ["balancer", "Balancer"],
                ["schedule", "Schedule"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                  tab === id
                    ? "bg-ink text-primary-foreground"
                    : "text-muted-foreground hover:text-ink"
                }`}
                onClick={() => {
                  if (id !== "subjects") cancelEditSubject();
                  setTab(id);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "subjects" && (
            <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
              <aside className={panelClass}>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="font-heading m-0 text-lg font-semibold text-ink">
                    Subjects
                  </h2>
                  <button type="button" className={btnClass} onClick={addSubject}>
                    Add
                  </button>
                </div>
                <div className="space-y-2">
                  {plan.subjects.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      Add a subject to start pasting resources.
                    </p>
                  )}
                  {plan.subjects.map((s) => {
                    const color = subjectTagColor(s.tagId);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                          selectedSubjectId === s.id
                            ? "border-seafoam/40 bg-seafoam/10"
                            : "border-border/70 bg-card/60 hover:bg-card"
                        }`}
                        onClick={() => selectSubject(s.id)}
                      >
                        <strong
                          className="block text-sm text-ink"
                          style={color ? { color } : undefined}
                        >
                          {s.name}
                        </strong>
                        <div className="text-xs text-muted-foreground">
                          Exam {s.examDate}
                          {s.examTime ? ` · ${formatClockTime(s.examTime)}` : ""}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </aside>

              <section className={panelClass}>
                {!selectedSubject && (
                  <div className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
                    Select or add a subject.
                  </div>
                )}
                {selectedSubject && !subjectEditing && (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2
                          className="font-heading m-0 text-xl font-semibold text-ink"
                          style={{
                            color:
                              subjectTagColor(selectedSubject.tagId) ??
                              undefined,
                          }}
                        >
                          {selectedSubject.name}
                        </h2>
                        <p className="mt-1 text-sm text-muted-foreground">
                          Exam {formatShort(selectedSubject.examDate)}
                          {selectedSubject.examTime
                            ? ` · ${formatClockTime(selectedSubject.examTime)}`
                            : ""}
                          {selectedSubject.tagId
                            ? ` · ${
                                courseTags.find(
                                  (t) => t.id === selectedSubject.tagId,
                                )?.label ?? "Tagged"
                              }`
                            : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        className={btnPrimaryClass}
                        onClick={() => beginEditSubject(selectedSubject)}
                      >
                        Edit
                      </button>
                    </div>

                    <div className="mt-5">
                      <h3 className="m-0 text-sm font-semibold tracking-wide text-muted-foreground uppercase">
                        Resources
                        <span className="ml-2 font-medium normal-case text-muted-foreground/80">
                          {selectedSubject.resources.length}
                        </span>
                      </h3>
                      {selectedSubject.resources.length === 0 ? (
                        <p className="mt-2 text-sm text-muted-foreground">
                          No resources yet.
                        </p>
                      ) : (
                        <ul className="mt-2 divide-y divide-border/60">
                          {[...selectedSubject.resources]
                            .sort((a, b) => {
                              const ap = a.priority ?? Number.POSITIVE_INFINITY;
                              const bp = b.priority ?? Number.POSITIVE_INFINITY;
                              if (ap !== bp) return ap - bp;
                              return a.title.localeCompare(b.title);
                            })
                            .map((r) => (
                              <li
                                key={r.id}
                                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-sm"
                              >
                                <div className="flex min-w-0 items-center gap-2 text-ink">
                                  {r.priority != null && (
                                    <span className="text-xs font-medium text-muted-foreground">
                                      #{r.priority}
                                    </span>
                                  )}
                                  <span className="font-medium">
                                    {r.title.trim() || "Untitled"}
                                  </span>
                                  {r.dividable ? (
                                    <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs text-sky-900">
                                      dividable
                                    </span>
                                  ) : null}
                                  {r.url ? (
                                    <a
                                      href={r.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      aria-label="Open link"
                                      title="Open link"
                                      className="inline-flex shrink-0 text-seafoam hover:opacity-80"
                                    >
                                      <ExternalLink className="size-3.5" />
                                    </a>
                                  ) : null}
                                </div>
                                <span className="shrink-0 text-muted-foreground">
                                  {r.hours != null && r.hours > 0
                                    ? formatDuration(Math.round(r.hours * 60))
                                    : "—"}
                                </span>
                              </li>
                            ))}
                        </ul>
                      )}
                    </div>

                    <div className="mt-5 border-t border-border/70 pt-4">
                      <h3 className="m-0 text-sm font-semibold tracking-wide text-muted-foreground uppercase">
                        Miscellaneous
                        <span className="ml-2 font-medium normal-case text-muted-foreground/80">
                          {(selectedSubject.miscResources ?? []).length}
                        </span>
                      </h3>
                      {(selectedSubject.miscResources ?? []).length === 0 ? (
                        <p className="mt-2 text-sm text-muted-foreground">
                          No miscellaneous links.
                        </p>
                      ) : (
                        <ul className="mt-2 divide-y divide-border/60">
                          {(selectedSubject.miscResources ?? []).map((m) => (
                            <li
                              key={m.id}
                              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2.5 text-sm"
                            >
                              <span className="font-medium text-ink">
                                {m.title.trim() || "Untitled"}
                              </span>
                              {m.url.trim() ? (
                                <a
                                  href={m.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-seafoam underline-offset-2 hover:underline"
                                >
                                  Open
                                </a>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </>
                )}

                {selectedSubject && subjectEditing && editingSubject && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="font-heading m-0 text-lg font-semibold text-ink">
                        Edit subject
                      </h2>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={btnGhostClass}
                          onClick={cancelEditSubject}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className={btnPrimaryClass}
                          onClick={saveEditSubject}
                        >
                          Save
                        </button>
                      </div>
                    </div>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className={labelClass}>Subject name</label>
                        <input
                          className={fieldClass}
                          value={editingSubject.name}
                          onChange={(e) =>
                            updateSubject(editingSubject.id, {
                              name: e.target.value,
                            })
                          }
                          style={{
                            color:
                              subjectTagColor(editingSubject.tagId) ??
                              undefined,
                          }}
                        />
                      </div>
                      <div>
                        <label className={labelClass}>Exam date</label>
                        <DateField
                          value={editingSubject.examDate}
                          onChange={(examDate) =>
                            updateSubject(editingSubject.id, { examDate })
                          }
                        />
                      </div>
                      <div>
                        <label className={labelClass}>Exam time</label>
                        <ExamTimeField
                          value={editingSubject.examTime}
                          onChange={(examTime) =>
                            updateSubject(editingSubject.id, { examTime })
                          }
                        />
                        <HelperText className="mt-1 text-xs text-muted-foreground">
                          Study on exam day ends 2 hours before this time. If
                          that is before your wake/start time, that day is
                          skipped.
                        </HelperText>
                      </div>
                    </div>

                    <div className="mt-3">
                      <label className={labelClass}>Course tag</label>
                      <HelperText className="mb-2 text-sm text-muted-foreground">
                        Pick a tag to colour this course wherever its name
                        appears.
                      </HelperText>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          aria-pressed={!editingSubject.tagId}
                          onClick={() =>
                            updateSubject(editingSubject.id, {
                              tagId: null,
                            })
                          }
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                            !editingSubject.tagId
                              ? "border-ink/30 bg-ink/5 text-ink"
                              : "border-border/70 bg-card/50 text-muted-foreground hover:bg-card hover:text-ink"
                          }`}
                        >
                          None
                        </button>
                        {courseTags.map((meta) => {
                          const on = editingSubject.tagId === meta.id;
                          return (
                            <button
                              key={meta.id}
                              type="button"
                              aria-pressed={on}
                              onClick={() => {
                                const patch: Partial<Subject> = {
                                  tagId: meta.id,
                                };
                                const name = editingSubject.name.trim();
                                if (
                                  !name ||
                                  name === "New subject" ||
                                  courseTags.some(
                                    (t) =>
                                      t.id === editingSubject.tagId &&
                                      t.label === name,
                                  )
                                ) {
                                  patch.name = meta.label;
                                }
                                updateSubject(editingSubject.id, patch);
                              }}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                                on
                                  ? "text-ink"
                                  : "border-border/70 bg-card/50 text-muted-foreground hover:bg-card hover:text-ink"
                              }`}
                              style={
                                on
                                  ? {
                                      borderColor: meta.color,
                                      backgroundColor: `${meta.color}22`,
                                      color: meta.color,
                                    }
                                  : undefined
                              }
                            >
                              <span
                                className="size-1.5 rounded-full"
                                style={{ backgroundColor: meta.color }}
                              />
                              {meta.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <HelperText className="mt-3 text-sm text-muted-foreground">
                      Only the title is required. Link, hours (`2.5h`, `2h
                      30m`, `150m`), and priority (1 = highest) are optional.
                      Claiming a taken rank shifts the rest down — Ctrl+Z
                      undoes. Add sub-resources to break a resource into
                      pieces — total hours is their sum. Dividable splits
                      across days by whole sub-resources when present,
                      otherwise in 15m chunks (off by default).
                    </HelperText>

                    {editingSubject.resources.map((r) => {
                      const hasSubs = (r.subResources?.length ?? 0) > 0;
                      return (
                      <div
                        key={r.id}
                        className="mt-3 rounded-lg border border-border/70 bg-background/80 p-3"
                      >
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_7rem_5rem_auto]">
                          <div>
                            <label className={labelClass}>Title</label>
                            <input
                              className={fieldClass}
                              placeholder="—"
                              value={r.title}
                              onChange={(e) =>
                                updateResource(editingSubject.id, r.id, {
                                  title: e.target.value,
                                })
                              }
                            />
                          </div>
                          <div>
                            <label className={labelClass}>Link</label>
                            <input
                              className={fieldClass}
                              placeholder="—"
                              value={r.url ?? ""}
                              onChange={(e) =>
                                updateResource(editingSubject.id, r.id, {
                                  url: e.target.value || undefined,
                                })
                              }
                            />
                          </div>
                          <div>
                            <label className={labelClass}>
                              {hasSubs ? "Total hours" : "Hours"}
                            </label>
                            {hasSubs ? (
                              <input
                                className={`${fieldClass} text-muted-foreground`}
                                readOnly
                                value={hoursToDisplay(r.hours)}
                                placeholder="—"
                                aria-label={`Total hours for ${r.title || "resource"} (sum of sub-resources)`}
                                title="Sum of sub-resource hours"
                              />
                            ) : (
                              <HoursDurationField
                                value={r.hours}
                                placeholder="—"
                                aria-label={`Hours for ${r.title || "resource"}`}
                                onChange={(hours) =>
                                  updateResource(editingSubject.id, r.id, {
                                    hours,
                                  })
                                }
                              />
                            )}
                          </div>
                          <div>
                            <label className={labelClass}>Priority</label>
                            <input
                              className={fieldClass}
                              type="number"
                              min={1}
                              placeholder="—"
                              value={r.priority ?? ""}
                              onChange={(e) => {
                                const raw = e.target.value;
                                updateResourcePriority(
                                  editingSubject.id,
                                  r.id,
                                  raw === "" ? undefined : Number(raw),
                                );
                              }}
                              onKeyDown={(e) => {
                                if (
                                  (e.ctrlKey || e.metaKey) &&
                                  !e.altKey &&
                                  !e.shiftKey &&
                                  (e.key === "z" || e.key === "Z")
                                ) {
                                  if (undoResourcePriority()) {
                                    e.preventDefault();
                                  }
                                }
                              }}
                            />
                          </div>
                          <button
                            type="button"
                            className={`${btnDangerClass} self-end`}
                            onClick={() =>
                              removeResource(editingSubject.id, r.id)
                            }
                          >
                            Remove
                          </button>
                        </div>
                        <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-ink">
                          <Checkbox
                            checked={Boolean(r.dividable)}
                            onCheckedChange={(checked) =>
                              updateResource(editingSubject.id, r.id, {
                                dividable: checked === true,
                              })
                            }
                            aria-label={`Dividable for ${r.title || "resource"}`}
                          />
                          <span>
                            Dividable across days
                            {hasSubs
                              ? " (by sub-resource)"
                              : ""}
                          </span>
                        </label>

                        <div className="mt-3 border-t border-border/50 pt-3">
                          <div className="flex items-center justify-between gap-2">
                            <p className="m-0 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                              Sub-resources
                            </p>
                            <button
                              type="button"
                              className={`${btnClass} !px-2 !py-1 text-xs`}
                              onClick={() =>
                                addSubResource(editingSubject.id, r.id)
                              }
                            >
                              <Plus className="size-3.5" aria-hidden />
                              Add
                            </button>
                          </div>
                          {(r.subResources ?? []).map((sub) => (
                            <div
                              key={sub.id}
                              className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_auto]"
                            >
                              <div>
                                <label className={labelClass}>Title</label>
                                <input
                                  className={fieldClass}
                                  placeholder="—"
                                  value={sub.title}
                                  onChange={(e) =>
                                    updateSubResource(
                                      editingSubject.id,
                                      r.id,
                                      sub.id,
                                      { title: e.target.value },
                                    )
                                  }
                                />
                              </div>
                              <div>
                                <label className={labelClass}>Time</label>
                                <HoursDurationField
                                  value={sub.hours}
                                  placeholder="—"
                                  aria-label={`Time for ${sub.title || "sub-resource"}`}
                                  onChange={(hours) =>
                                    updateSubResource(
                                      editingSubject.id,
                                      r.id,
                                      sub.id,
                                      { hours },
                                    )
                                  }
                                />
                              </div>
                              <button
                                type="button"
                                className={`${btnDangerClass} self-end`}
                                onClick={() =>
                                  removeSubResource(
                                    editingSubject.id,
                                    r.id,
                                    sub.id,
                                  )
                                }
                              >
                                Remove
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                      );
                    })}

                    <div className="mt-3">
                      <button
                        type="button"
                        className={btnClass}
                        onClick={() => addResource(editingSubject.id)}
                      >
                        Add resource
                      </button>
                    </div>

                    <div className="mt-6 border-t border-border/70 pt-4">
                      <h3 className="m-0 text-base font-semibold text-ink">
                        Miscellaneous
                      </h3>
                      <HelperText className="mt-1 text-sm text-muted-foreground">
                        Reference links that aren&apos;t scheduled —
                        textbooks, syllabi, drive folders.
                      </HelperText>
                    </div>

                    {(editingSubject.miscResources ?? []).map((m) => (
                      <div
                        key={m.id}
                        className="mt-3 rounded-lg border border-border/70 bg-background/80 p-3"
                      >
                        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto_auto]">
                          <div>
                            <label className={labelClass}>Title</label>
                            <input
                              className={fieldClass}
                              placeholder="—"
                              value={m.title}
                              onChange={(e) =>
                                updateMiscResource(editingSubject.id, m.id, {
                                  title: e.target.value,
                                })
                              }
                            />
                          </div>
                          <div>
                            <label className={labelClass}>Link</label>
                            <input
                              className={fieldClass}
                              placeholder="—"
                              value={m.url}
                              onChange={(e) =>
                                updateMiscResource(editingSubject.id, m.id, {
                                  url: e.target.value,
                                })
                              }
                            />
                          </div>
                          {m.url.trim() ? (
                            <a
                              className={`${btnClass} self-end text-center no-underline`}
                              href={m.url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Open
                            </a>
                          ) : (
                            <span
                              className={`${btnClass} self-end opacity-45`}
                              aria-disabled
                            >
                              Open
                            </span>
                          )}
                          <button
                            type="button"
                            className={`${btnDangerClass} self-end`}
                            onClick={() =>
                              removeMiscResource(editingSubject.id, m.id)
                            }
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        className={btnClass}
                        onClick={() => addMiscResource(editingSubject.id)}
                      >
                        Add miscellaneous
                      </button>
                      <button
                        type="button"
                        className={btnDangerClass}
                        onClick={() => removeSubject(editingSubject.id)}
                      >
                        Remove subject
                      </button>
                    </div>
                  </>
                )}
              </section>
            </div>
          )}

          {tab === "plan-settings" && (
            <section className={panelClass}>
              <h2 className="font-heading text-xl font-semibold text-ink">
                Plan settings
              </h2>
              <HelperText className="mt-1 text-sm text-muted-foreground">
                All optional. Leave blank to generate from the balancer and
                resource priorities — soft fallbacks fill gaps only when needed.
              </HelperText>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className={labelClass}>
                    Daily study hours (optional)
                  </label>
                  <HoursDurationField
                    value={plan.settings.dailyHours ?? undefined}
                    allowEmpty
                    placeholder="full window"
                    aria-label="Daily study hours"
                    onChange={(hours) =>
                      updateSettings({
                        dailyHours: hours ?? null,
                      })
                    }
                  />
                </div>
                <div>
                  <label className={labelClass}>
                    Session length (minutes, optional)
                  </label>
                  <input
                    className={fieldClass}
                    type="number"
                    min={15}
                    step={5}
                    value={plan.settings.sessionMinutes ?? ""}
                    placeholder="50"
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      updateSettings({
                        sessionMinutes: raw === "" ? null : Number(raw) || null,
                      });
                    }}
                  />
                </div>
                <div>
                  <label className={labelClass}>
                    Safety buffer (days before exam, optional)
                  </label>
                  <input
                    className={fieldClass}
                    type="number"
                    min={0}
                    value={plan.settings.safetyBufferDays ?? ""}
                    placeholder="0"
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      updateSettings({
                        safetyBufferDays:
                          raw === "" ? null : Number(raw) || 0,
                      });
                    }}
                  />
                </div>
                <div>
                  <label className={labelClass}>Complete by (optional)</label>
                  <DateField
                    value={plan.settings.completeBy ?? ""}
                    onChange={(v) =>
                      updateSettings({ completeBy: v || null })
                    }
                  />
                </div>
                <div>
                  <label className={labelClass}>Start date (optional)</label>
                  <DateField
                    value={plan.settings.startDate ?? ""}
                    onChange={(v) => updateSettings({ startDate: v || null })}
                  />
                </div>
                <div>
                  <label className={labelClass}>
                    Default day start (optional)
                  </label>
                  <input
                    className={fieldClass}
                    defaultValue={
                      plan.settings.defaultDayStart
                        ? formatClockTime(plan.settings.defaultDayStart)
                        : ""
                    }
                    key={`start-${plan.settings.defaultDayStart ?? "empty"}`}
                    placeholder="1:30 PM"
                    aria-label="Default day start"
                    onBlur={(e) => {
                      const trimmed = e.target.value.trim();
                      if (!trimmed) {
                        updateSettings({ defaultDayStart: null });
                        e.target.value = "";
                        return;
                      }
                      const normalized = normalizeClockTime(trimmed);
                      if (normalized) {
                        updateSettings({ defaultDayStart: normalized });
                      } else {
                        e.target.value = plan.settings.defaultDayStart
                          ? formatClockTime(plan.settings.defaultDayStart)
                          : "";
                      }
                    }}
                  />
                </div>
                <div>
                  <label className={labelClass}>
                    Default day end (optional)
                  </label>
                  <input
                    className={fieldClass}
                    defaultValue={
                      plan.settings.defaultDayEnd
                        ? formatClockTime(plan.settings.defaultDayEnd)
                        : ""
                    }
                    key={`end-${plan.settings.defaultDayEnd ?? "empty"}`}
                    placeholder="10:30 PM"
                    aria-label="Default day end"
                    onBlur={(e) => {
                      const trimmed = e.target.value.trim();
                      if (!trimmed) {
                        updateSettings({ defaultDayEnd: null });
                        e.target.value = "";
                        return;
                      }
                      const normalized = normalizeClockTime(trimmed);
                      if (normalized) {
                        updateSettings({ defaultDayEnd: normalized });
                      } else {
                        e.target.value = plan.settings.defaultDayEnd
                          ? formatClockTime(plan.settings.defaultDayEnd)
                          : "";
                      }
                    }}
                  />
                </div>
              </div>
              <div className="mt-4">
                <label className={labelClass}>Rest days (optional)</label>
                <div className="flex flex-wrap gap-3">
                  {WEEKDAYS.map((d) => {
                    const restDays = plan.settings.restWeekdays ?? [];
                    const checked = restDays.includes(d.value);
                    return (
                      <label
                        key={d.value}
                        className="inline-flex items-center gap-2 text-sm text-ink"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const rest = checked
                              ? restDays.filter((x) => x !== d.value)
                              : [...restDays, d.value];
                            updateSettings({
                              restWeekdays: rest as Weekday[],
                            });
                          }}
                        />
                        {d.label}
                      </label>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {tab === "balancer" && (
            <section className={panelClass}>
              <EffortBalancer
                plan={plan}
                subjectColors={subjectColorById}
                onChange={updateBalancer}
              />
            </section>
          )}

          {tab === "schedule" && (
            <section className={panelClass}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-heading m-0 text-xl font-semibold text-ink">
                    Schedule
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {plan.generatedSchedule
                      ? scheduleEditing
                        ? "Click a session to edit. Press Enter to save and collapse, Esc to cancel."
                        : scheduleMoving
                          ? "Drag the grips to reorder or move sessions between days."
                          : `${plan.generatedSchedule.mode === "ai" ? "AI-enhanced" : "Rule-based"} · ${new Date(plan.generatedSchedule.generatedAt).toLocaleString()}`
                      : "Generate a plan to see your day list and week view."}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={
                      scheduleMode === "list" ? btnPrimaryClass : btnClass
                    }
                    onClick={() => setScheduleMode("list")}
                  >
                    Day list
                  </button>
                  <button
                    type="button"
                    className={
                      scheduleMode === "week" ? btnPrimaryClass : btnClass
                    }
                    onClick={() => setScheduleMode("week")}
                  >
                    Week
                  </button>
                  {plan.generatedSchedule ? (
                    <>
                      <button
                        type="button"
                        className={
                          scheduleEditing ? btnPrimaryClass : btnClass
                        }
                        aria-pressed={scheduleEditing}
                        onClick={() => {
                          setScheduleEditing((v) => {
                            const next = !v;
                            if (next) {
                              setScheduleMoving(false);
                              clearScheduleDrag();
                            } else {
                              setEditingSessionId(null);
                              setAddingScheduleDate(null);
                              closeSplitEditor();
                            }
                            return next;
                          });
                        }}
                        title={
                          scheduleEditing
                            ? "Finish editing sessions"
                            : "Click a session to edit fields"
                        }
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Pencil className="size-3.5" aria-hidden />
                          {scheduleEditing ? "Done" : "Edit"}
                        </span>
                      </button>
                      <button
                        type="button"
                        className={
                          scheduleMoving ? btnPrimaryClass : btnClass
                        }
                        aria-pressed={scheduleMoving}
                        onClick={() => {
                          setScheduleMoving((v) => {
                            const next = !v;
                            if (next) {
                              setWeekDayDetailDate(null);
                              setScheduleEditing(false);
                              setEditingSessionId(null);
                              setAddingScheduleDate(null);
                              closeSplitEditor();
                            }
                            return next;
                          });
                          clearScheduleDrag();
                        }}
                        title={
                          scheduleMoving
                            ? "Finish rearranging sessions"
                            : "Drag sessions to tweak the plan"
                        }
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Move className="size-3.5" aria-hidden />
                          {scheduleMoving ? "Done" : "Move"}
                        </span>
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    className={
                      plan.showOnBoard ? btnPrimaryClass : btnClass
                    }
                    disabled={!plan.generatedSchedule}
                    onClick={toggleShowOnBoard}
                    title={
                      plan.showOnBoard
                        ? "Remove linked schedule boxes from the weekly board"
                        : "Add every scheduled session as a linked box on the weekly board"
                    }
                  >
                    {plan.showOnBoard ? "On board" : "Add to board"}
                  </button>
                  <div className="relative" ref={exportMenuRef}>
                    <button
                      type="button"
                      className={btnClass}
                      disabled={!plan.generatedSchedule}
                      aria-expanded={exportMenuOpen}
                      aria-haspopup="menu"
                      onClick={() => setExportMenuOpen((open) => !open)}
                    >
                      Export
                    </button>
                    {exportMenuOpen && plan.generatedSchedule ? (
                      <div
                        role="menu"
                        className="absolute right-0 z-20 mt-1 min-w-[10.5rem] overflow-hidden rounded-md border border-border bg-background py-1 shadow-md"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className="block w-full px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-muted"
                          onClick={() => void exportMd()}
                        >
                          Markdown (.md)
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="block w-full px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-muted"
                          onClick={() => void exportIcs()}
                        >
                          Calendar (.ics)
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>

              {plan.generatedSchedule?.aiWarning && (
                <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                  {plan.generatedSchedule.aiWarning}
                </div>
              )}
              {plan.generatedSchedule?.rationale && (
                <div className="mt-4 rounded-lg border border-seafoam/30 bg-seafoam/10 px-4 py-3 text-sm text-ink">
                  {plan.generatedSchedule.rationale}
                </div>
              )}
              {!!plan.generatedSchedule?.clarifications?.length && (
                <div className="mt-4 rounded-lg border border-border/70 bg-background/80 px-4 py-3">
                  <strong className="text-ink">Clarifications</strong>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink">
                    {plan.generatedSchedule.clarifications.map((q) => (
                      <li key={q}>{q}</li>
                    ))}
                  </ul>
                </div>
              )}

              {!plan.generatedSchedule && (
                <div className="mt-6 rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
                  No schedule yet.
                </div>
              )}

              {plan.generatedSchedule && scheduleMode === "list" && (
                <div className="mt-4 space-y-3">
                  {scheduleListDays.map((day) => {
                    const total = day.sessions.reduce(
                      (s, x) => s + x.minutes,
                      0,
                    );
                    const open = isScheduleDayOpen(day.date, day.sessions);
                    const doneCount = day.sessions.filter((s) =>
                      Boolean(s.done),
                    ).length;
                    return (
                      <div
                        key={day.date}
                        className={`rounded-lg border p-4 ${
                          day.sessions.length
                            ? "border-border/70 bg-background/80"
                            : "border-dashed border-border/50 bg-card/40"
                        }`}
                      >
                        <button
                          type="button"
                          className="mb-0 flex w-full items-center gap-2 text-left text-base font-semibold text-ink"
                          aria-expanded={open}
                          onClick={() =>
                            toggleScheduleDayOpen(day.date, day.sessions)
                          }
                        >
                          <ChevronDown
                            className={`size-4 shrink-0 text-muted-foreground transition-transform ${
                              open ? "" : "-rotate-90"
                            }`}
                            aria-hidden
                          />
                          <span className="min-w-0 flex-1">
                            {formatShort(day.date)}
                          </span>
                          {day.sessions.length > 0 ? (
                            <span className="rounded-full bg-seafoam/15 px-2 py-0.5 text-xs font-medium text-seafoam">
                              {(total / 60).toFixed(1)}h
                            </span>
                          ) : null}
                          {!open && day.sessions.length > 0 ? (
                            <span className="text-xs font-normal text-muted-foreground">
                              {doneCount}/{day.sessions.length} done
                            </span>
                          ) : null}
                        </button>
                        {open ? (
                          day.sessions.length === 0 ? (
                            <ul className="m-0 mt-2 list-none p-0">
                              {emptyDayDropRow(day.date)}
                            </ul>
                          ) : (
                            <ul className="m-0 mt-2 list-none p-0">
                              {daySessionRows(day.date, day.sessions)}
                              {scheduleEditing && !scheduleMoving ? (
                                <li className="list-none border-t border-border/50">
                                  {dayAddResourceControl(day.date)}
                                </li>
                              ) : null}
                            </ul>
                          )
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}

              {plan.generatedSchedule && scheduleMode === "week" && (
                <div className="mt-4 space-y-4">
                  {weekChunks.map((week, wi) => (
                    <div key={wi}>
                      <div className="mb-2 text-sm text-muted-foreground">
                        Week of {formatShort(week[0].date)}
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-7">
                        {week.map((cell) => {
                          const selected = weekDayDetailDate === cell.date;
                          const inRange = scheduleListDays.some(
                            (day) => day.date === cell.date,
                          );
                          return (
                            <div
                              key={cell.date}
                              role="button"
                              tabIndex={0}
                              aria-label={`Open ${formatShort(cell.date)} schedule`}
                              aria-pressed={selected}
                              onClick={() => setWeekDayDetailDate(cell.date)}
                              onKeyDown={(event) => {
                                if (
                                  event.key === "Enter" ||
                                  event.key === " "
                                ) {
                                  event.preventDefault();
                                  setWeekDayDetailDate(cell.date);
                                }
                              }}
                              className={`min-h-24 cursor-pointer rounded-lg border p-2 text-left text-xs transition-colors hover:border-ink/30 hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/30 ${
                                selected
                                  ? "border-ink/40 bg-background shadow-sm"
                                  : cell.sessions.length
                                    ? "border-border/70 bg-background/80"
                                    : "border-dashed border-border/50 bg-card/40 text-muted-foreground"
                              }`}
                            >
                              <strong className="block text-ink">
                                {
                                  WEEKDAYS[
                                    new Date(cell.date + "T12:00:00").getDay()
                                  ].label
                                }{" "}
                                {cell.label}
                              </strong>
                              {scheduleMoving && inRange ? (
                                <ul className="mt-2 m-0 list-none space-y-1 p-0">
                                  {cell.sessions.length === 0
                                    ? emptyDayDropRow(cell.date)
                                    : cell.sessions.map((s, i) => {
                                        const color = subjectColorById.get(
                                          s.subjectId,
                                        );
                                        const done = Boolean(s.done);
                                        return (
                                          <ReorderRow
                                            key={s.id || i}
                                            rowId={s.id}
                                            label={`${s.subjectName}: ${s.title}`}
                                            isMoving={scheduleMoving}
                                            dragId={scheduleDragId}
                                            dragHeight={scheduleDragHeight}
                                            dropIndicator={
                                              scheduleDropIndicator
                                            }
                                            orderedIds={scheduleOrderedIds}
                                            setDragId={setScheduleDragId}
                                            setDragHeight={
                                              setScheduleDragHeight
                                            }
                                            setDropIndicator={
                                              setScheduleDropIndicator
                                            }
                                            onReorder={moveScheduleSession}
                                            checkNoOp={scheduleCheckNoOp}
                                            className="rounded px-0 py-0"
                                            draggingClassName="rounded border-2 border-ink/70 bg-transparent opacity-35"
                                          >
                                            <div
                                              className={`truncate rounded px-1.5 py-0.5 ${
                                                done
                                                  ? "bg-muted/60 text-muted-foreground line-through"
                                                  : color
                                                    ? ""
                                                    : "bg-seafoam/10 text-ink"
                                              }`}
                                              style={
                                                !done && color
                                                  ? {
                                                      color,
                                                      backgroundColor: `${color}22`,
                                                    }
                                                  : undefined
                                              }
                                              title={`${s.subjectName}: ${s.title}`}
                                            >
                                              {s.title}{" "}
                                              {formatDuration(s.minutes)}
                                            </div>
                                          </ReorderRow>
                                        );
                                      })}
                                </ul>
                              ) : (
                                <div className="mt-2 space-y-1">
                                  {cell.sessions.slice(0, 4).map((s, i) => {
                                    const color = subjectColorById.get(
                                      s.subjectId,
                                    );
                                    const done = Boolean(s.done);
                                    return (
                                      <button
                                        key={s.id || i}
                                        type="button"
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          toggleSessionDone(s.id);
                                        }}
                                        className={`block w-full truncate rounded px-1.5 py-0.5 text-left ${
                                          done
                                            ? "bg-muted/60 text-muted-foreground line-through"
                                            : color
                                              ? ""
                                              : "bg-seafoam/10 text-ink"
                                        }`}
                                        style={
                                          !done && color
                                            ? {
                                                color,
                                                backgroundColor: `${color}22`,
                                              }
                                            : undefined
                                        }
                                        title={`${done ? "Completed · " : ""}${s.subjectName}: ${s.title} (click to toggle)`}
                                      >
                                        {s.title} {formatDuration(s.minutes)}
                                      </button>
                                    );
                                  })}
                                  {cell.sessions.length > 4 && (
                                    <span className="text-muted-foreground">
                                      +{cell.sessions.length - 4} more
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {plan.generatedSchedule &&
                scheduleMode === "week" &&
                weekDayDetailDate &&
                !scheduleMoving && (
                  <div
                    className="fixed inset-0 z-40 flex items-end justify-center bg-ink/25 p-4 sm:items-center"
                    role="presentation"
                    onClick={() => setWeekDayDetailDate(null)}
                  >
                    <div
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="week-day-detail-title"
                      className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border/70 bg-card p-4 shadow-lg sm:p-5"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div className="mb-3 flex items-start justify-between gap-3">
                        <div>
                          <h3
                            id="week-day-detail-title"
                            className="m-0 flex flex-wrap items-center gap-2 text-base font-semibold text-ink"
                          >
                            {formatShort(weekDayDetailDate)}
                            {weekDayDetailSessions.length > 0 && (
                              <span className="rounded-full bg-seafoam/15 px-2 py-0.5 text-xs font-medium text-seafoam">
                                {(
                                  weekDayDetailSessions.reduce(
                                    (s, x) => s + x.minutes,
                                    0,
                                  ) / 60
                                ).toFixed(1)}
                                h
                              </span>
                            )}
                          </h3>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Check items off or open resource links. Use Edit for
                            title, link, time, and splits, or Move to drag
                            sessions between days.
                          </p>
                        </div>
                        <button
                          type="button"
                          className={btnGhostClass}
                          onClick={() => setWeekDayDetailDate(null)}
                        >
                          Close
                        </button>
                      </div>
                      {weekDayDetailSessions.length === 0 ? (
                        scheduleEditing ? (
                          <div className="py-4">
                            {dayAddResourceControl(weekDayDetailDate, true)}
                          </div>
                        ) : (
                          <p className="py-6 text-center text-sm text-muted-foreground">
                            Nothing scheduled this day.
                          </p>
                        )
                      ) : (
                        <ul className="m-0 list-none p-0">
                          {weekDayDetailSessions.map((session, idx) =>
                            sessionRow(
                              session,
                              session.id || `${session.resourceId}-${idx}`,
                            ),
                          )}
                          {scheduleEditing ? (
                            <li className="list-none border-t border-border/50">
                              {dayAddResourceControl(weekDayDetailDate)}
                            </li>
                          ) : null}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
