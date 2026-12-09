"use client";

import { useEffect, useMemo, useState } from "react";
import { HelperText } from "@/components/helper-text";
import { asManualAvailability } from "@/lib/study-planner/calendar-availability";
import {
  dayCapacityMinutes,
  planDateRange,
  removeKeyframe,
  seedEffortCurves,
  setKeyframe,
  subjectWeightOnDay,
  syncEffortCurves,
  weightOnDay,
} from "@/lib/study-planner/effort";
import type {
  DayAvailability,
  Plan,
  SubjectEffortCurve,
  Weekday,
} from "@/lib/study-planner/types";
import {
  formatClockTime,
  normalizeClockTime,
} from "@/lib/task-time";

const fieldClass =
  "w-full rounded-md border border-border bg-white px-3 py-2 text-sm text-ink placeholder:text-muted-foreground";
const labelClass =
  "mb-1 block text-xs font-medium tracking-wide text-muted-foreground uppercase";
const btnClass =
  "inline-flex items-center justify-center rounded-md border border-border bg-white px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50";
const btnGhostClass =
  "inline-flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-white/70 hover:text-ink";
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

export function EffortBalancer({
  plan,
  subjectColors,
  onChange,
}: EffortBalancerProps) {
  const dates = useMemo(() => planDateRange(plan), [plan]);
  const curves = plan.effortCurves ?? [];

  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(
    plan.subjects[0]?.id ?? null,
  );
  const [weightDraft, setWeightDraft] = useState("1");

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

  const maxWeight = useMemo(() => {
    let max = 1;
    for (const date of dates) {
      for (const subject of plan.subjects) {
        const w = subjectWeightOnDay(curves, subject.id, date);
        if (w > max) max = w;
      }
    }
    return max;
  }, [curves, dates, plan.subjects]);

  const chartW = 720;
  const chartH = 220;
  const padL = 36;
  const padR = 12;
  const padT = 16;
  const padB = 36;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  function xForIndex(i: number): number {
    if (dates.length <= 1) return padL + plotW / 2;
    return padL + (i / (dates.length - 1)) * plotW;
  }

  function yForWeight(w: number): number {
    const t = maxWeight > 0 ? w / maxWeight : 0;
    return padT + plotH - t * plotH;
  }

  function colorFor(subjectId: string, index: number): string {
    return (
      subjectColors.get(subjectId) ||
      FALLBACK_COLORS[index % FALLBACK_COLORS.length]
    );
  }

  function selectDate(date: string) {
    setSelectedDate(date);
    if (selectedSubjectId) {
      const w = subjectWeightOnDay(curves, selectedSubjectId, date);
      setWeightDraft(String(Math.round(w * 100) / 100));
    }
  }

  function applyWeight() {
    if (!selectedDate || !selectedSubjectId) return;
    const n = Number(weightDraft);
    if (!Number.isFinite(n) || n < 0) return;
    onChange({
      effortCurves: setKeyframe(curves, selectedSubjectId, selectedDate, n),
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
    onChange({ effortCurves: seedEffortCurves(plan) });
  }

  function ensureSynced() {
    onChange({ effortCurves: syncEffortCurves(plan) });
  }

  const dayOverride = selectedDate
    ? plan.dayAvailability?.[selectedDate]
    : undefined;
  const capacity =
    selectedDate != null
      ? dayCapacityMinutes(
          selectedDate,
          plan.settings,
          plan.dayAvailability,
          isRestWeekday(selectedDate, plan.settings.restWeekdays ?? []),
        )
      : 0;

  const tickDates = useMemo(() => {
    if (dates.length <= 8) return dates;
    const step = Math.ceil(dates.length / 7);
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
          together with resource priority, this is the main input. Generate
          fills each day from the calendar (soft fallback 1:30–10:30 PM when
          plan day times are blank, ±30m around events). Click a date to lock
          a manual window. Weight 0 skips that subject until it rises again.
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
                      : "border-border bg-white text-ink hover:bg-muted"
                  }`}
                  onClick={() => {
                    setSelectedSubjectId(s.id);
                    if (selectedDate) {
                      const w = subjectWeightOnDay(curves, s.id, selectedDate);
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
          </div>

          <div className="overflow-x-auto rounded-xl border border-border/70 bg-white/80 p-3">
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="h-auto w-full min-w-[560px]"
              role="img"
              aria-label="Relative effort by subject over dates"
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
                      {Math.round(maxWeight * t * 10) / 10}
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

              {/* effort polylines */}
              {plan.subjects.map((subject, si) => {
                const color = colorFor(subject.id, si);
                const curve = curves.find((c) => c.subjectId === subject.id);
                const points = dates
                  .map((date, i) => {
                    const w = weightOnDay(curve, date);
                    return `${xForIndex(i)},${yForWeight(w)}`;
                  })
                  .join(" ");
                return (
                  <g key={subject.id}>
                    <polyline
                      fill="none"
                      stroke={color}
                      strokeWidth={
                        selectedSubjectId === subject.id ? 2.5 : 1.75
                      }
                      strokeOpacity={
                        selectedSubjectId && selectedSubjectId !== subject.id
                          ? 0.35
                          : 0.95
                      }
                      points={points}
                      className="pointer-events-none"
                    />
                    {(curve?.keyframes ?? []).map((k) => {
                      const idx = dates.indexOf(k.date);
                      if (idx < 0) return null;
                      return (
                        <circle
                          key={`${subject.id}-${k.date}`}
                          cx={xForIndex(idx)}
                          cy={yForWeight(k.weight)}
                          r={selectedSubjectId === subject.id ? 4.5 : 3.5}
                          fill={color}
                          stroke="#fff"
                          strokeWidth={1.5}
                          className="cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedSubjectId(subject.id);
                            selectDate(k.date);
                          }}
                        >
                          <title>
                            {subject.name}: {k.weight} on {formatShort(k.date)}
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
            <div className="grid gap-4 rounded-xl border border-border/70 bg-white/70 p-4 sm:grid-cols-2">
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
                <div className="mt-3">
                  <button
                    type="button"
                    className={btnGhostClass}
                    onClick={() => updateDayAvailability(null)}
                  >
                    Clear day override
                  </button>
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
                  Sets a keyframe for the selected subject on this date.
                  Values are relative — 2 vs 1 means twice the share that day.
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
                    step={0.1}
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
                  {[0, 0.5, 1, 1.5, 2, 3].map((w) => (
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
