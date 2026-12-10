"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { HelperText } from "@/components/helper-text";
import {
  listDueEvents,
  peekDueEvents,
  reloadDueEventsStoreFromDisk,
  subscribeDueEvents,
  type DueEvent,
} from "@/lib/due-events";
import {
  applyCalendarAvailability,
  asManualAvailability,
  computeCalendarDayAvailability,
  listCalendarBusyBlocks,
} from "@/lib/study-planner/calendar-availability";
import {
  dayCapacityMinutes,
  planDateRange,
  removeKeyframe,
  seedEffortCurves,
  setKeyframe,
  setKeyframes,
  subjectLastStudyDate,
  subjectWeightOnDay,
  syncEffortCurves,
} from "@/lib/study-planner/effort";
import type {
  DayAvailability,
  Plan,
  Subject,
  SubjectEffortCurve,
  Weekday,
} from "@/lib/study-planner/types";
import {
  formatClockTime,
  formatTimeRange,
  normalizeClockTime,
} from "@/lib/task-time";

const DRAG_MOVE_THRESHOLD_PX = 3;
const WEIGHT_SNAP = 0.05;

const AXIS_MAX = 1;

function snapWeight(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  const snapped = Math.round(n / WEIGHT_SNAP) * WEIGHT_SNAP;
  return Math.min(AXIS_MAX, Math.max(0, snapped));
}

function datesBetween(all: string[], a: string, b: string): string[] {
  const i = all.indexOf(a);
  const j = all.indexOf(b);
  if (i < 0 && j < 0) return [];
  if (i < 0) return [b];
  if (j < 0) return [a];
  const lo = Math.min(i, j);
  const hi = Math.max(i, j);
  return all.slice(lo, hi + 1);
}

function clientToSvg(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const p = pt.matrixTransform(ctm.inverse());
  return { x: p.x, y: p.y };
}

const fieldClass =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-ink placeholder:text-muted-foreground";
const labelClass =
  "mb-1 block text-xs font-medium tracking-wide text-muted-foreground uppercase";
const btnClass =
  "inline-flex items-center justify-center rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50";
const btnGhostClass =
  "inline-flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-card/70 hover:text-ink";
const btnDangerClass =
  "inline-flex items-center justify-center rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm font-medium text-red-800 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50";

const FALLBACK_COLORS = [
  "#0f766e",
  "#b45309",
  "#1d4ed8",
  "#be123c",
  "#7c3aed",
  "#047857",
  "#c2410c",
];

function hhmmFromMins(mins: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(mins)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function formatShort(iso: string): string {
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function isRestWeekday(date: string, rest: Weekday[]): boolean {
  const d = new Date(date + "T12:00:00");
  return rest.includes(d.getDay() as Weekday);
}

function ClockField({
  value,
  onChange,
  placeholder,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (hhmm: string | null) => void;
  placeholder?: string;
  "aria-label"?: string;
}) {
  const [draft, setDraft] = useState(() =>
    value ? formatClockTime(value) : "",
  );

  useEffect(() => {
    setDraft(value ? formatClockTime(value) : "");
  }, [value]);

  return (
    <input
      className={fieldClass}
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel}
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

type EffortBalancerProps = {
  plan: Plan;
  subjectColors: Map<string, string | undefined>;
  onChange: (patch: {
    effortCurves?: SubjectEffortCurve[];
    dayAvailability?: Record<string, DayAvailability>;
  }) => void;
};

type DotDragState = {
  subjectId: string;
  dates: string[];
  originWeights: Record<string, number>;
  startSvgY: number;
  scaleMax: number;
  pointerId: number;
  moved: boolean;
};

export function EffortBalancer({
  plan,
  subjectColors,
  onChange,
}: EffortBalancerProps) {
  const dates = useMemo(() => planDateRange(plan), [plan]);
  const curves = plan.effortCurves ?? [];
  const svgRef = useRef<SVGSVGElement>(null);
  const chartScrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DotDragState | null>(null);
  const dragWeightsRef = useRef<Record<string, number> | null>(null);

  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(
    plan.subjects[0]?.id ?? null,
  );
  const [weightDraft, setWeightDraft] = useState("1");
  const [dragWeights, setDragWeights] = useState<Record<string, number> | null>(
    null,
  );
  const [dragging, setDragging] = useState(false);
  const [calendarEvents, setCalendarEvents] = useState<DueEvent[]>([]);
  const [calendarRefreshBusy, setCalendarRefreshBusy] = useState(false);
  const [calendarRefreshNote, setCalendarRefreshNote] = useState<string | null>(
    null,
  );
  const [viewportW, setViewportW] = useState(640);
  const curvesUndoRef = useRef<SubjectEffortCurve[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listDueEvents().then((events) => {
      if (!cancelled) setCalendarEvents(events);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return subscribeDueEvents(() => {
      setCalendarEvents(peekDueEvents());
    });
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key !== "z" && e.key !== "Z") return;
      if (!curvesUndoRef.current) return;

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

      const previous = curvesUndoRef.current;
      curvesUndoRef.current = null;
      onChange({ effortCurves: previous });
      e.preventDefault();
      e.stopPropagation();
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onChange]);

  useEffect(() => {
    const el = chartScrollRef.current;
    if (!el) return;
    const update = () => {
      // p-3 = 12px each side
      setViewportW(Math.max(240, el.clientWidth - 24));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [plan.subjects.length]);

  const scheduledByDay = useMemo(() => {
    const map = new Map<string, Map<string, number>>();
    for (const day of plan.generatedSchedule?.days ?? []) {
      const bySub = new Map<string, number>();
      for (const s of day.sessions) {
        bySub.set(s.subjectId, (bySub.get(s.subjectId) ?? 0) + s.minutes);
      }
      map.set(day.date, bySub);
    }
    return map;
  }, [plan.generatedSchedule]);

  const chartH = 440;
  const padL = 36;
  const padR = 12;
  const padT = 16;
  const padB = 36;
  /** ~7 days visible in the viewport; scroll for the rest. */
  const VISIBLE_DAYS = 7;
  const plotH = chartH - padT - padB;
  const PX_PER_DAY = Math.max(
    56,
    (viewportW - padL - padR) / Math.max(VISIBLE_DAYS - 1, 1),
  );
  const plotW = Math.max(dates.length - 1, 1) * PX_PER_DAY;
  const chartW = padL + padR + plotW;

  function xForIndex(i: number): number {
    if (dates.length <= 1) return padL + plotW / 2;
    return padL + (i / (dates.length - 1)) * plotW;
  }

  function yForWeight(w: number): number {
    const t = Math.min(AXIS_MAX, Math.max(0, w)) / AXIS_MAX;
    return padT + plotH - t * plotH;
  }

  function colorFor(subjectId: string, index: number): string {
    return (
      subjectColors.get(subjectId) ||
      FALLBACK_COLORS[index % FALLBACK_COLORS.length]
    );
  }

  function subjectFor(subjectId: string): Subject | undefined {
    return plan.subjects.find((s) => s.id === subjectId);
  }

  function lastStudyDateFor(subjectId: string): string | null {
    const subject = subjectFor(subjectId);
    if (!subject) return null;
    return subjectLastStudyDate(
      subject,
      plan.settings,
      plan.dayAvailability,
    );
  }

  function weightForSubjectDay(subjectId: string, date: string): number {
    const lastStudy = lastStudyDateFor(subjectId);
    if (lastStudy && date > lastStudy) return 0;
    const activeDragSubject = dragRef.current?.subjectId ?? selectedSubjectId;
    if (
      dragWeights &&
      activeDragSubject === subjectId &&
      dragWeights[date] != null
    ) {
      return dragWeights[date];
    }
    return subjectWeightOnDay(curves, subjectId, date, lastStudy);
  }

  function selectDate(date: string, subjectId = selectedSubjectId) {
    setSelectedDate(date);
    if (subjectId) {
      const w = weightForSubjectDay(subjectId, date);
      setWeightDraft(String(Math.round(w * 100) / 100));
    }
  }

  function beginDotPointer(
    e: ReactPointerEvent<SVGCircleElement>,
    subjectId: string,
    date: string,
  ) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    // Only the selected subject is interactive; dots never switch subjects.
    if (subjectId !== selectedSubjectId) return;
    const lastStudy = lastStudyDateFor(subjectId);
    if (lastStudy && date > lastStudy) return;

    const svg = svgRef.current;
    if (!svg) return;

    const subjectDates = lastStudy
      ? dates.filter((d) => d <= lastStudy)
      : dates;

    if (e.shiftKey) {
      const anchor =
        selectedDate && (!lastStudy || selectedDate <= lastStudy)
          ? selectedDate
          : selectedDates.filter((d) => !lastStudy || d <= lastStudy).at(-1) ??
            date;
      const range = datesBetween(subjectDates, anchor, date);
      setSelectedDates(range);
      selectDate(date, subjectId);
      return;
    }

    if (e.ctrlKey || e.metaKey) {
      setSelectedDates((prev) => {
        const next = prev.includes(date)
          ? prev.filter((d) => d !== date)
          : [...prev, date]
              .filter((d) => !lastStudy || d <= lastStudy)
              .sort();
        return next;
      });
      selectDate(date, subjectId);
      return;
    }

    const group = (
      selectedDates.includes(date) && selectedDates.length > 0
        ? selectedDates
        : [date]
    ).filter((d) => !lastStudy || d <= lastStudy);
    if (!selectedDates.includes(date)) {
      setSelectedDates([date]);
    }
    selectDate(date, subjectId);

    const { y } = clientToSvg(svg, e.clientX, e.clientY);
    const originWeights: Record<string, number> = {};
    for (const d of group) {
      originWeights[d] = subjectWeightOnDay(
        curves,
        subjectId,
        d,
        lastStudy,
      );
    }

    const state: DotDragState = {
      subjectId,
      dates: group,
      originWeights,
      startSvgY: y,
      scaleMax: AXIS_MAX,
      pointerId: e.pointerId,
      moved: false,
    };
    dragRef.current = state;
    dragWeightsRef.current = { ...originWeights };
    setDragging(true);
    setDragWeights({ ...originWeights });
    svg.setPointerCapture(e.pointerId);
  }

  function onSvgPointerMove(e: ReactPointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    const svg = svgRef.current;
    if (!svg) return;

    const { y } = clientToSvg(svg, e.clientX, e.clientY);
    const dy = drag.startSvgY - y;
    if (
      !drag.moved &&
      Math.abs(dy) * (svg.getBoundingClientRect().height / chartH) <
        DRAG_MOVE_THRESHOLD_PX
    ) {
      return;
    }
    drag.moved = true;
    const deltaW = (dy / plotH) * drag.scaleMax;
    const next: Record<string, number> = {};
    for (const date of drag.dates) {
      next[date] = snapWeight(drag.originWeights[date] + deltaW);
    }
    dragWeightsRef.current = next;
    setDragWeights(next);
    const focus =
      selectedDate && next[selectedDate] != null
        ? selectedDate
        : drag.dates[0];
    if (focus != null) {
      setWeightDraft(String(Math.round(next[focus] * 100) / 100));
    }
  }

  function endDotPointer(e: ReactPointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    const svg = svgRef.current;
    if (svg?.hasPointerCapture(e.pointerId)) {
      svg.releasePointerCapture(e.pointerId);
    }

    const preview = dragWeightsRef.current;
    dragRef.current = null;
    dragWeightsRef.current = null;
    setDragging(false);
    setDragWeights(null);

    if (!drag.moved || !preview) {
      selectDate(drag.dates[0] ?? selectedDate, drag.subjectId);
      return;
    }

    const updates = drag.dates.map((date) => ({
      date,
      weight: preview[date] ?? drag.originWeights[date] ?? 0,
    }));
    onChange({
      effortCurves: setKeyframes(curves, drag.subjectId, updates),
    });
    const focus =
      selectedDate && preview[selectedDate] != null
        ? selectedDate
        : drag.dates[0];
    if (focus != null) {
      setWeightDraft(
        String(Math.round((preview[focus] ?? 0) * 100) / 100),
      );
    }
  }

  function applyWeight() {
    if (!selectedDate || !selectedSubjectId) return;
    const n = Number(weightDraft);
    if (!Number.isFinite(n) || n < 0) return;
    const weight = Math.min(AXIS_MAX, Math.max(0, n));
    setWeightDraft(String(weight));
    onChange({
      effortCurves: setKeyframe(
        curves,
        selectedSubjectId,
        selectedDate,
        weight,
      ),
    });
  }

  function clearKeyframe() {
    if (!selectedDate || !selectedSubjectId) return;
    onChange({
      effortCurves: removeKeyframe(curves, selectedSubjectId, selectedDate),
    });
  }

  function updateDayAvailability(patch: Partial<DayAvailability> | null) {
    if (!selectedDate) return;
    const next = { ...(plan.dayAvailability ?? {}) };
    if (patch === null) {
      delete next[selectedDate];
    } else {
      const manual = asManualAvailability(patch, next[selectedDate]);
      if (!manual) delete next[selectedDate];
      else next[selectedDate] = manual;
    }
    onChange({ dayAvailability: next });
  }

  function resetCurves() {
    if (
      !confirm(
        "Reset all effort curves to flat defaults? You can undo with Ctrl+Z right after.",
      )
    ) {
      return;
    }
    curvesUndoRef.current = structuredClone(curves);
    onChange({ effortCurves: seedEffortCurves(plan) });
  }

  function ensureSynced() {
    onChange({ effortCurves: syncEffortCurves(plan) });
  }

  async function refreshFromCalendar() {
    if (calendarRefreshBusy) return;
    setCalendarRefreshBusy(true);
    setCalendarRefreshNote(null);
    try {
      // Re-read disk so cloud / other-tab event edits aren't stuck in memory.
      await reloadDueEventsStoreFromDisk();
      const events = await listDueEvents();
      setCalendarEvents(events);
      const next = applyCalendarAvailability(plan, events);
      onChange({ dayAvailability: next });
      const updated = Object.keys(next).filter(
        (date) => next[date]?.source === "calendar",
      ).length;
      setCalendarRefreshNote(
        events.length === 0
          ? "No calendar events found."
          : `Applied calendar to ${updated} day${updated === 1 ? "" : "s"}.`,
      );
    } catch {
      setCalendarRefreshNote("Couldn’t refresh from calendar.");
    } finally {
      setCalendarRefreshBusy(false);
    }
  }

  const storedDay = selectedDate
    ? plan.dayAvailability?.[selectedDate]
    : undefined;
  const calendarDay = useMemo(() => {
    if (!selectedDate) return undefined;
    return computeCalendarDayAvailability(
      selectedDate,
      calendarEvents,
      plan.settings,
    );
  }, [selectedDate, calendarEvents, plan.settings]);

  const calendarBusyBlocks = useMemo(() => {
    if (!selectedDate) return [];
    return listCalendarBusyBlocks(selectedDate, calendarEvents);
  }, [selectedDate, calendarEvents]);

  // Manual locks win; otherwise live-compute from calendar (not stale Generate).
  const dayOverride =
    storedDay?.source === "manual" ? storedDay : calendarDay ?? storedDay;
  const availabilityForCapacity = useMemo(() => {
    const base = { ...(plan.dayAvailability ?? {}) };
    if (selectedDate && dayOverride && storedDay?.source !== "manual") {
      base[selectedDate] = dayOverride;
    }
    return base;
  }, [plan.dayAvailability, selectedDate, dayOverride, storedDay?.source]);

  const capacity =
    selectedDate != null
      ? dayCapacityMinutes(
          selectedDate,
          plan.settings,
          availabilityForCapacity,
          isRestWeekday(selectedDate, plan.settings.restWeekdays ?? []),
        )
      : 0;

  const tickDates = useMemo(() => {
    // Aim for a label about every 3–4 day columns on wide scrollable charts.
    if (dates.length <= 12) return dates;
    const step = Math.max(2, Math.round(108 / PX_PER_DAY));
    const ticks: string[] = [];
    for (let i = 0; i < dates.length; i += step) ticks.push(dates[i]);
    const last = dates[dates.length - 1];
    if (ticks[ticks.length - 1] !== last) ticks.push(last);
    return ticks;
  }, [dates]);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-heading text-xl font-semibold text-ink">
          Effort balancer
        </h2>
        <HelperText className="mt-1 text-sm text-muted-foreground">
          Relative effort over dates drives how Generate splits each day —
          together with resource priority, this is the main input. Select a
          subject above, then drag its dots (0–1). Shift-click selects a
          range; Ctrl/Cmd-click toggles individual days, then drag any
          selected dot to move the group. Click a date column to lock a
          manual window. Weight 0 skips that subject until it rises again.
        </HelperText>
      </div>

      {plan.subjects.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Add subjects first — the balancer needs exam dates to draw curves.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {plan.subjects.map((s, i) => {
              const color = colorFor(s.id, i);
              const active = selectedSubjectId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-sm transition-colors ${
                    active
                      ? "border-ink bg-ink text-primary-foreground"
                      : "border-border bg-background text-ink hover:bg-muted"
                  }`}
                  onClick={() => {
                    setSelectedSubjectId(s.id);
                    setSelectedDates([]);
                    if (selectedDate) {
                      const lastStudy = subjectLastStudyDate(
                        s,
                        plan.settings,
                        plan.dayAvailability,
                      );
                      const w = subjectWeightOnDay(
                        curves,
                        s.id,
                        selectedDate,
                        lastStudy,
                      );
                      setWeightDraft(String(Math.round(w * 100) / 100));
                    }
                  }}
                >
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full"
                    style={{ background: color }}
                    aria-hidden
                  />
                  {s.name}
                </button>
              );
            })}
            <button type="button" className={btnGhostClass} onClick={resetCurves}>
              Reset curves
            </button>
            <button
              type="button"
              className={btnGhostClass}
              onClick={ensureSynced}
            >
              Sync missing
            </button>
            <button
              type="button"
              className={btnGhostClass}
              disabled={calendarRefreshBusy}
              onClick={() => void refreshFromCalendar()}
            >
              {calendarRefreshBusy
                ? "Refreshing…"
                : "Refresh from calendar"}
            </button>
            {calendarRefreshNote && (
              <span className="text-xs text-muted-foreground">
                {calendarRefreshNote}
              </span>
            )}
          </div>

          <div
            ref={chartScrollRef}
            className="overflow-x-auto rounded-xl border border-border/70 bg-background/80 p-3"
          >
            <svg
              ref={svgRef}
              viewBox={`0 0 ${chartW} ${chartH}`}
              width={chartW}
              height={chartH}
              className={`block max-w-none ${
                dragging ? "cursor-ns-resize select-none" : ""
              }`}
              role="img"
              aria-label="Relative effort by subject over dates"
              onPointerMove={onSvgPointerMove}
              onPointerUp={endDotPointer}
              onPointerCancel={endDotPointer}
            >
              {/* grid */}
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const y = padT + plotH - t * plotH;
                return (
                  <g key={t}>
                    <line
                      x1={padL}
                      x2={padL + plotW}
                      y1={y}
                      y2={y}
                      stroke="currentColor"
                      strokeOpacity={0.08}
                    />
                    <text
                      x={padL - 6}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-current"
                      fontSize={10}
                      opacity={0.45}
                    >
                      {t}
                    </text>
                  </g>
                );
              })}

              {/* capacity bars (scheduled overlay) */}
              {dates.map((date, i) => {
                const rest = isRestWeekday(date, plan.settings.restWeekdays ?? []);
                const cap = dayCapacityMinutes(
                  date,
                  plan.settings,
                  plan.dayAvailability,
                  rest,
                );
                const x = xForIndex(i);
                const barW = Math.max(
                  2,
                  plotW / Math.max(dates.length, 1) - 2,
                );
                const override = plan.dayAvailability?.[date];
                const hasOverride = Boolean(
                  override?.rest ||
                    override?.availableFrom ||
                    override?.availableUntil,
                );
                return (
                  <g key={`bar-${date}`}>
                    {cap === 0 && (
                      <rect
                        x={x - barW / 2}
                        y={padT}
                        width={barW}
                        height={plotH}
                        fill="currentColor"
                        opacity={0.04}
                      />
                    )}
                    {hasOverride && (
                      <line
                        x1={x}
                        x2={x}
                        y1={padT}
                        y2={padT + plotH}
                        stroke="#b45309"
                        strokeOpacity={0.35}
                        strokeDasharray="3 3"
                      />
                    )}
                    {/* click target */}
                    <rect
                      x={x - barW / 2}
                      y={padT}
                      width={barW}
                      height={plotH + padB}
                      fill="transparent"
                      className="cursor-pointer"
                      onClick={() => selectDate(date)}
                    >
                      <title>{formatShort(date)}</title>
                    </rect>
                    {selectedDate === date && (
                      <line
                        x1={x}
                        x2={x}
                        y1={padT}
                        y2={padT + plotH}
                        stroke="currentColor"
                        strokeOpacity={0.55}
                        strokeWidth={1.5}
                      />
                    )}
                  </g>
                );
              })}

              {/* effort polylines + dots through each subject's last study day */}
              {plan.subjects.map((subject, si) => {
                const color = colorFor(subject.id, si);
                const active = selectedSubjectId === subject.id;
                const lastStudy = subjectLastStudyDate(
                  subject,
                  plan.settings,
                  plan.dayAvailability,
                );
                const subjectDates = dates
                  .map((date, i) => ({ date, i }))
                  .filter(({ date }) => date <= lastStudy);
                const points = subjectDates
                  .map(({ date, i }) => {
                    const w = weightForSubjectDay(subject.id, date);
                    return `${xForIndex(i)},${yForWeight(w)}`;
                  })
                  .join(" ");
                return (
                  <g key={subject.id}>
                    <polyline
                      fill="none"
                      stroke={color}
                      strokeWidth={active ? 2.5 : 1.75}
                      strokeOpacity={
                        selectedSubjectId && !active ? 0.35 : 0.95
                      }
                      points={points}
                      className="pointer-events-none"
                    />
                    {subjectDates.map(({ date, i }) => {
                      const w = weightForSubjectDay(subject.id, date);
                      const multi = active && selectedDates.includes(date);
                      const r = active ? (multi ? 5.5 : 4.5) : 2.75;
                      const isLastStudyDay = date === lastStudy;
                      const skippedExamMorning =
                        isLastStudyDay &&
                        lastStudy < subject.examDate &&
                        Boolean(subject.examTime);
                      return (
                        <circle
                          key={`${subject.id}-${date}`}
                          cx={xForIndex(i)}
                          cy={yForWeight(w)}
                          r={r}
                          fill={color}
                          stroke={
                            multi
                              ? "#111827"
                              : isLastStudyDay
                                ? color
                                : "#fff"
                          }
                          strokeWidth={
                            multi ? 2 : isLastStudyDay ? 2 : 1.25
                          }
                          opacity={
                            selectedSubjectId && !active ? 0.35 : 1
                          }
                          className={
                            active ? "cursor-ns-resize" : "pointer-events-none"
                          }
                          style={{ touchAction: "none" }}
                          onPointerDown={
                            active
                              ? (e) => beginDotPointer(e, subject.id, date)
                              : undefined
                          }
                          onClick={(e) => {
                            // Selection handled in pointerdown; keep click
                            // from bubbling to the day-column hit target.
                            e.stopPropagation();
                          }}
                        >
                          <title>
                            {subject.name}: {Math.round(w * 100) / 100} on{" "}
                            {formatShort(date)}
                            {isLastStudyDay
                              ? skippedExamMorning
                                ? ` (last study day; exam ${formatClockTime(subject.examTime!)} next day — before wake)`
                                : subject.examTime
                                  ? ` (exam ${formatClockTime(subject.examTime)}; study ends 2h before)`
                                  : " (exam day)"
                              : ""}
                            {active
                              ? " — drag to set; Shift-click range; Ctrl/Cmd-click toggle"
                              : " — select this subject above to edit"}
                          </title>
                        </circle>
                      );
                    })}
                  </g>
                );
              })}

              {/* x ticks */}
              {tickDates.map((date) => {
                const i = dates.indexOf(date);
                if (i < 0) return null;
                return (
                  <text
                    key={`tick-${date}`}
                    x={xForIndex(i)}
                    y={chartH - 10}
                    textAnchor="middle"
                    fontSize={10}
                    className="fill-current"
                    opacity={0.5}
                  >
                    {formatShort(date).replace(/^\w+,\s*/, "")}
                  </text>
                );
              })}
            </svg>
          </div>

          {selectedDate && (
            <div className="grid gap-4 rounded-xl border border-border/70 bg-card/70 p-4 sm:grid-cols-2">
              <div>
                <h3 className="m-0 text-base font-semibold text-ink">
                  {formatShort(selectedDate)}
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Capacity{" "}
                  {capacity > 0
                    ? `${Math.round((capacity / 60) * 10) / 10}h`
                    : "none (rest / closed window)"}
                  {dayOverride?.source === "calendar" &&
                    dayOverride.freeMinutes != null &&
                    ` · calendar free ${Math.round((dayOverride.freeMinutes / 60) * 10) / 10}h`}
                  {dayOverride?.source === "manual" && " · manual lock"}
                  {isRestWeekday(
                    selectedDate,
                    plan.settings.restWeekdays ?? [],
                  ) && " · weekly rest day"}
                </p>
                {dayOverride?.source === "calendar" &&
                  calendarBusyBlocks.length > 0 && (
                    <ul className="mt-2 space-y-0.5 text-sm text-muted-foreground">
                      {calendarBusyBlocks.map((block) => {
                        const range = formatTimeRange(
                          hhmmFromMins(block.start),
                          hhmmFromMins(block.end),
                        );
                        return (
                          <li key={`${block.start}-${block.end}-${block.title}`}>
                            Busy {range ?? "—"}
                            {block.title ? ` · ${block.title}` : ""}
                            <span className="opacity-70"> (±30m buffer)</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                {dayOverride?.source === "calendar" &&
                  calendarBusyBlocks.length === 0 && (
                    <p className="mt-2 text-sm text-muted-foreground">
                      No timed calendar events on this day.
                    </p>
                  )}

                <div className="mt-3 flex items-center gap-2">
                  <input
                    id={`rest-${selectedDate}`}
                    type="checkbox"
                    checked={Boolean(dayOverride?.rest)}
                    onChange={(e) =>
                      updateDayAvailability(
                        e.target.checked
                          ? { rest: true }
                          : { rest: false },
                      )
                    }
                  />
                  <label
                    htmlFor={`rest-${selectedDate}`}
                    className="text-sm text-ink"
                  >
                    No study this day
                  </label>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass}>Available from</label>
                    <ClockField
                      value={
                        dayOverride?.availableFrom ??
                        plan.settings.defaultDayStart ??
                        ""
                      }
                      placeholder={
                        plan.settings.defaultDayStart
                          ? formatClockTime(plan.settings.defaultDayStart)
                          : "1:30 PM"
                      }
                      aria-label="Available from"
                      onChange={(hhmm) => {
                        const prev =
                          dayOverride?.availableFrom ??
                          plan.settings.defaultDayStart ??
                          null;
                        if (hhmm === null) {
                          updateDayAvailability({
                            availableFrom: null,
                            rest: false,
                          });
                          return;
                        }
                        if (hhmm === prev) return;
                        updateDayAvailability({
                          availableFrom: hhmm,
                          rest: false,
                        });
                      }}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Available until</label>
                    <ClockField
                      value={
                        dayOverride?.availableUntil ??
                        plan.settings.defaultDayEnd ??
                        ""
                      }
                      placeholder={
                        plan.settings.defaultDayEnd
                          ? formatClockTime(plan.settings.defaultDayEnd)
                          : "10:30 PM"
                      }
                      aria-label="Available until"
                      onChange={(hhmm) => {
                        const prev =
                          dayOverride?.availableUntil ??
                          plan.settings.defaultDayEnd ??
                          null;
                        if (hhmm === null) {
                          updateDayAvailability({
                            availableUntil: null,
                            rest: false,
                          });
                          return;
                        }
                        if (hhmm === prev) return;
                        updateDayAvailability({
                          availableUntil: hhmm,
                          rest: false,
                        });
                      }}
                    />
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={btnGhostClass}
                    onClick={() => updateDayAvailability(null)}
                  >
                    Clear day override
                  </button>
                  {storedDay?.source === "manual" && (
                    <button
                      type="button"
                      className={btnGhostClass}
                      onClick={() => {
                        if (!selectedDate || !calendarDay) return;
                        const next = { ...(plan.dayAvailability ?? {}) };
                        next[selectedDate] = calendarDay;
                        onChange({ dayAvailability: next });
                      }}
                    >
                      Use calendar for this day
                    </button>
                  )}
                </div>

                {scheduledByDay.get(selectedDate) && (
                  <div className="mt-3 text-sm text-muted-foreground">
                    Last generate:{" "}
                    {Array.from(
                      scheduledByDay.get(selectedDate)!.entries(),
                    )
                      .map(([sid, mins]) => {
                        const name =
                          plan.subjects.find((s) => s.id === sid)?.name ??
                          sid;
                        return `${name} ${Math.round((mins / 60) * 10) / 10}h`;
                      })
                      .join(" · ")}
                  </div>
                )}
              </div>

              <div>
                <h3 className="m-0 text-base font-semibold text-ink">
                  Relative effort
                </h3>
                <HelperText className="mt-1 text-sm text-muted-foreground">
                  Dragging a day dot (or setting weight here) writes a keyframe
                  for that date. Values are relative on a 0–1 scale — 1 vs 0.5
                  means twice the share that day.
                </HelperText>
                <div className="mt-3">
                  <label className={labelClass}>
                    Weight
                    {selectedSubjectId
                      ? ` · ${
                          plan.subjects.find(
                            (s) => s.id === selectedSubjectId,
                          )?.name ?? ""
                        }`
                      : ""}
                  </label>
                  <input
                    className={fieldClass}
                    type="number"
                    min={0}
                    max={AXIS_MAX}
                    step={0.05}
                    value={weightDraft}
                    onChange={(e) => setWeightDraft(e.target.value)}
                    disabled={!selectedSubjectId}
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={btnClass}
                    disabled={!selectedSubjectId}
                    onClick={applyWeight}
                  >
                    Set keyframe
                  </button>
                  <button
                    type="button"
                    className={btnDangerClass}
                    disabled={!selectedSubjectId}
                    onClick={clearKeyframe}
                  >
                    Remove keyframe
                  </button>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {[0, 0.25, 0.5, 0.75, 1].map((w) => (
                    <button
                      key={w}
                      type="button"
                      className={btnGhostClass}
                      disabled={!selectedSubjectId}
                      onClick={() => {
                        setWeightDraft(String(w));
                        if (selectedSubjectId && selectedDate) {
                          onChange({
                            effortCurves: setKeyframe(
                              curves,
                              selectedSubjectId,
                              selectedDate,
                              w,
                            ),
                          });
                        }
                      }}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
