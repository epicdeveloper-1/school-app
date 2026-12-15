"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, Maximize2, Minimize2, Timer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  clearSprintSession,
  cumulativeEstimateMs,
  formatSprintClock,
  formatSprintDelta,
  paceDeltaMs,
  readSprintSession,
  segmentEstimateMs,
  sprintTimerTone,
  writeSprintSession,
  type SprintSplit,
  type SprintSplitResult,
} from "@/lib/sprint";
import { formatDuration } from "@/lib/task-time";

/** A selectable unit for the sprint picker (box or nested sub-box). */
export type SprintCandidate = {
  id: string;
  label: string;
  estimateMinutes?: number;
  rowId: string;
  subId?: string;
  /** Board / study link carried into the timer. */
  href?: string;
  /** Parent label when this is a sub-box (shown as a group header). */
  groupLabel?: string;
  done?: boolean;
};

function openSprintHref(href: string) {
  const open = window.weeklyStrategy?.openExternal;
  if (open && /^https?:\/\//i.test(href)) {
    void open(href);
    return;
  }
  window.open(href, "_blank", "noopener,noreferrer");
}

function SprintSplitLink({
  href,
  label,
  size = "sm",
}: {
  href: string;
  label: string;
  size?: "sm" | "md";
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open link for ${label}`}
      title="Open link"
      className="inline-flex shrink-0 text-seafoam/90 no-underline hover:text-seafoam"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        openSprintHref(href);
      }}
      onKeyDown={(event) => {
        // Keep Space/Enter from also triggering the timer's split hotkey.
        if (event.key === " " || event.key === "Enter") {
          event.stopPropagation();
        }
      }}
    >
      <ExternalLink
        className={size === "md" ? "size-4" : "size-3.5"}
        aria-hidden
      />
    </a>
  );
}

export function SprintStartButton({
  onClick,
  disabled,
}: {
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled}
      onClick={onClick}
      aria-label="Start sprint"
      title="Start sprint"
      className="h-7 gap-1 px-2 text-xs"
    >
      <Timer className="size-3.5" />
      Sprint
    </Button>
  );
}

export function SprintPicker({
  title,
  candidates,
  onCancel,
  onStart,
}: {
  title: string;
  candidates: SprintCandidate[];
  onCancel: () => void;
  onStart: (splits: SprintSplit[]) => void;
}) {
  const selectable = candidates.filter((c) => !c.done);
  const [selected, setSelected] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const c of selectable) init[c.id] = true;
    return init;
  });

  const groups = useMemo(() => {
    const order: string[] = [];
    const map = new Map<
      string,
      { label: string; items: SprintCandidate[] }
    >();
    for (const c of candidates) {
      const key = c.groupLabel ? `g:${c.rowId}` : `r:${c.rowId}`;
      if (!map.has(key)) {
        order.push(key);
        map.set(key, {
          label: c.groupLabel ?? c.label,
          items: [],
        });
      }
      map.get(key)!.items.push(c);
    }
    return order.map((key) => ({ key, ...map.get(key)! }));
  }, [candidates]);

  const selectedCount = selectable.filter((c) => selected[c.id]).length;

  function toggle(id: string) {
    setSelected((cur) => ({ ...cur, [id]: !cur[id] }));
  }

  function toggleGroup(items: SprintCandidate[], on: boolean) {
    setSelected((cur) => {
      const next = { ...cur };
      for (const item of items) {
        if (item.done) continue;
        next[item.id] = on;
      }
      return next;
    });
  }

  function start() {
    const splits: SprintSplit[] = selectable
      .filter((c) => selected[c.id])
      .map((c) => ({
        id: c.id,
        label: c.label,
        estimateMinutes: c.estimateMinutes,
        rowId: c.rowId,
        ...(c.subId ? { subId: c.subId } : {}),
        ...(c.href ? { href: c.href } : {}),
      }));
    if (splits.length === 0) return;
    onStart(splits);
  }

  const dialog = (
    <div
      role="dialog"
      aria-modal
      aria-label="Choose sprint boxes"
      className="fixed inset-0 z-[90] flex items-end justify-center bg-ink/40 p-4 sm:items-center"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-border/60 px-4 py-3">
          <div>
            <p className="text-xs font-medium tracking-wide text-seafoam uppercase">
              Sprint
            </p>
            <h3 className="font-heading text-lg font-semibold text-ink">
              {title}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Pick boxes (and sub-boxes) to time. Estimates show as +/- after
              each split.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="rounded-lg p-1 text-muted-foreground hover:bg-secondary/70 hover:text-ink"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {candidates.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">
              No boxes on this day to sprint.
            </p>
          ) : (
            <ul className="space-y-1">
              {groups.map((group) => {
                const live = group.items.filter((i) => !i.done);
                const allOn =
                  live.length > 0 && live.every((i) => selected[i.id]);
                const nested = group.items.some((i) => i.subId);
                return (
                  <li key={group.key} className="rounded-xl px-2 py-1.5">
                    {nested ? (
                      <div className="mb-1 flex items-center gap-2">
                        <Checkbox
                          checked={allOn}
                          onCheckedChange={(value) =>
                            toggleGroup(group.items, value === true)
                          }
                          aria-label={`Select all under ${group.label}`}
                        />
                        <span className="min-w-0 flex-1 text-sm font-medium text-ink">
                          {group.label}
                        </span>
                      </div>
                    ) : null}
                    <ul className={nested ? "ml-6 space-y-1" : "space-y-1"}>
                      {group.items.map((item) => (
                        <li
                          key={item.id}
                          className={`flex items-center gap-2 rounded-lg px-1.5 py-1 ${
                            item.done ? "opacity-50" : "hover:bg-secondary/50"
                          }`}
                        >
                          <Checkbox
                            checked={item.done ? false : Boolean(selected[item.id])}
                            disabled={item.done}
                            onCheckedChange={() => toggle(item.id)}
                            aria-label={`Include ${item.label}`}
                          />
                          <span
                            className={`min-w-0 flex-1 text-sm ${
                              item.done
                                ? "text-muted-foreground line-through"
                                : "text-ink"
                            }`}
                          >
                            {item.label}
                          </span>
                          {item.estimateMinutes && item.estimateMinutes > 0 ? (
                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                              {formatDuration(item.estimateMinutes)}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/60 px-4 py-3">
          <span className="text-xs text-muted-foreground">
            {selectedCount} selected
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={selectedCount === 0}
              onClick={start}
            >
              Start timer
            </Button>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(dialog, document.body);
}

export function SprintTimerPanel({
  day,
  title,
  splits,
  onCompleteSplit,
  onEnd,
}: {
  day: string;
  title: string;
  splits: SprintSplit[];
  /** Mark the split done in the board / planner. */
  onCompleteSplit: (split: SprintSplit) => void;
  /** Confirmed end — clears the sprint from the board. */
  onEnd: () => void;
}) {
  const restored = useMemo(() => {
    const session = readSprintSession();
    if (!session) return null;
    if (
      session.day !== day ||
      session.title !== title ||
      session.splits.length !== splits.length ||
      session.splits.some((s, i) => s.id !== splits[i]?.id)
    ) {
      return null;
    }
    return session;
  }, [day, title, splits]);

  const [startedAt, setStartedAt] = useState(
    () => restored?.startedAt ?? Date.now(),
  );
  const [now, setNow] = useState(() => Date.now());
  const [pausedMs, setPausedMs] = useState(() => restored?.pausedMs ?? 0);
  const [pauseStarted, setPauseStarted] = useState<number | null>(
    () => restored?.pauseStarted ?? null,
  );
  const [results, setResults] = useState<SprintSplitResult[]>(
    () => restored?.results ?? [],
  );
  const [index, setIndex] = useState(() => restored?.index ?? 0);
  const [fullscreen, setFullscreen] = useState(false);
  const [minimized, setMinimized] = useState(() => restored?.minimized ?? false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const running = pauseStarted == null;
  const elapsed =
    (running ? now : pauseStarted) - startedAt - pausedMs;
  const done = index >= splits.length;
  const current = done ? null : splits[index]!;
  const cumulatives = useMemo(
    () => cumulativeEstimateMs(splits),
    [splits],
  );

  useEffect(() => {
    writeSprintSession({
      day,
      title,
      splits,
      startedAt,
      pausedMs,
      pauseStarted,
      results,
      index,
      minimized,
    });
  }, [
    day,
    title,
    splits,
    startedAt,
    pausedMs,
    pauseStarted,
    results,
    index,
    minimized,
  ]);

  useEffect(() => {
    if (!running || done) return;
    const id = window.setInterval(() => setNow(Date.now()), 50);
    return () => window.clearInterval(id);
  }, [running, done]);

  useEffect(() => {
    if (minimized) return;
    rootRef.current?.focus();
  }, [fullscreen, minimized]);

  function pauseToggle() {
    if (pauseStarted != null) {
      setPausedMs((p) => p + (Date.now() - pauseStarted));
      setPauseStarted(null);
      setNow(Date.now());
      return;
    }
    setPauseStarted(Date.now());
  }

  function splitNow() {
    if (done || !current || pauseStarted != null) return;
    const atMs = Date.now() - startedAt - pausedMs;
    const prevAt = results[results.length - 1]?.atMs ?? 0;
    const segmentMs = atMs - prevAt;
    const estimate = segmentEstimateMs(current);
    const deltaMs = estimate == null ? null : segmentMs - estimate;
    setResults((cur) => [
      ...cur,
      { splitId: current.id, atMs, segmentMs, deltaMs },
    ]);
    onCompleteSplit(current);
    setIndex((i) => i + 1);
    setNow(Date.now());
  }

  function undoSplit() {
    if (results.length === 0) return;
    setResults((cur) => cur.slice(0, -1));
    setIndex((i) => Math.max(0, i - 1));
  }

  function reset() {
    const t = Date.now();
    const wasPaused = pauseStarted != null;
    setStartedAt(t);
    setNow(t);
    setPausedMs(0);
    // Keep pause status: stay paused if paused, keep running if running.
    setPauseStarted(wasPaused ? t : null);
    setResults([]);
    setIndex(0);
    setConfirmEnd(false);
  }

  function minimize() {
    setFullscreen(false);
    setConfirmEnd(false);
    setMinimized(true);
  }

  function endSprint() {
    clearSprintSession();
    onEnd();
  }

  // Pace vs the cumulative estimate through the *current* split (or the
  // whole sprint when done). Finished-split lag alone does not go red while
  // elapsed is still under the budget for the box you are on. Green only when
  // ahead of finished-split estimates (or the whole sprint when done).
  const paceTargetMs = done
    ? (cumulatives[splits.length - 1] ?? null)
    : (cumulatives[index] ?? null);
  const previousBudgetMs = done
    ? paceTargetMs
    : index > 0
      ? (cumulatives[index - 1] ?? null)
      : null;
  const overallDelta = paceDeltaMs(elapsed, paceTargetMs);
  const tone = sprintTimerTone(elapsed, paceTargetMs, previousBudgetMs);
  const timerClass =
    tone === "ahead"
      ? "text-emerald-400"
      : tone === "behind"
        ? "text-red-400"
        : "text-white/50";

  if (typeof document === "undefined") return null;

  if (minimized) {
    const chip = (
      <button
        type="button"
        onClick={() => setMinimized(false)}
        aria-label="Restore sprint timer"
        title="Restore sprint"
        className="fixed right-4 bottom-4 z-[95] flex max-w-[min(100vw-2rem,20rem)] items-center gap-2 rounded-full border border-white/10 bg-[#141414] px-3 py-2 text-white shadow-2xl outline-none hover:bg-[#1c1c1c]"
      >
        <Timer className="size-3.5 shrink-0 text-seafoam" />
        <span className="min-w-0 truncate text-xs text-white/70">{title}</span>
        <span
          className={`font-mono text-sm font-semibold tabular-nums ${timerClass}`}
        >
          {formatSprintClock(elapsed)}
        </span>
        {pauseStarted != null ? (
          <span className="text-[10px] tracking-wide text-white/40 uppercase">
            Paused
          </span>
        ) : null}
      </button>
    );
    return createPortal(chip, document.body);
  }

  const splitList = (
    <ul
      className={`overflow-y-auto py-1 font-sans ${
        fullscreen
          ? "min-h-0 flex-1 text-base sm:text-lg"
          : "max-h-64 text-sm"
      }`}
    >
      {splits.map((split, i) => {
        const result = results.find((r) => r.splitId === split.id);
        const isActive = i === index && !done;
        const cum = cumulatives[i];
        return (
          <li
            key={split.id}
            className={`grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 ${
              fullscreen ? "px-4 py-2.5 sm:px-6" : "px-3 py-1.5"
            } ${isActive ? "bg-[#2a5a9a]" : i < index ? "opacity-70" : ""}`}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate">{split.label}</span>
              {split.href ? (
                <SprintSplitLink
                  href={split.href}
                  label={split.label}
                  size={fullscreen ? "md" : "sm"}
                />
              ) : null}
            </span>
            <span
              className={`text-right tabular-nums ${
                fullscreen ? "w-16 text-sm" : "w-14 text-xs"
              } ${
                result?.deltaMs == null
                  ? "text-white/30"
                  : result.deltaMs < 0
                    ? "text-emerald-400"
                    : result.deltaMs > 0
                      ? "text-red-400"
                      : "text-white/60"
              }`}
            >
              {result?.deltaMs != null
                ? formatSprintDelta(result.deltaMs)
                : ""}
            </span>
            <span
              className={`text-right tabular-nums text-white/70 ${
                fullscreen ? "w-16 text-sm" : "w-14 text-xs"
              }`}
            >
              {result
                ? formatSprintClock(result.atMs).replace(/\.\d+$/, "")
                : cum != null
                  ? formatSprintClock(cum).replace(/\.\d+$/, "")
                  : split.estimateMinutes
                    ? formatDuration(split.estimateMinutes)
                    : "—"}
            </span>
          </li>
        );
      })}
    </ul>
  );

  const controls = (
    <div
      className={`flex flex-wrap gap-1.5 border-t border-white/10 ${
        fullscreen ? "px-4 py-3 sm:px-6 sm:gap-2" : "px-3 py-2"
      }`}
    >
      {confirmEnd ? (
        <>
          <p className="w-full text-xs text-white/55">
            End this sprint? Progress stays on the board; the timer closes.
          </p>
          <Button
            type="button"
            size={fullscreen ? "default" : "sm"}
            variant="secondary"
            className="flex-1 bg-white/10 text-white hover:bg-white/20"
            onClick={() => setConfirmEnd(false)}
          >
            Keep going
          </Button>
          <Button
            type="button"
            size={fullscreen ? "default" : "sm"}
            className="flex-1 bg-red-500/90 text-white hover:bg-red-500"
            onClick={endSprint}
          >
            End sprint
          </Button>
        </>
      ) : (
        <>
          <Button
            type="button"
            size={fullscreen ? "default" : "sm"}
            className="flex-1 bg-seafoam text-white hover:bg-seafoam/90"
            disabled={done || pauseStarted != null}
            onClick={splitNow}
          >
            Split
          </Button>
          <Button
            type="button"
            size={fullscreen ? "default" : "sm"}
            variant="secondary"
            className="bg-white/10 text-white hover:bg-white/20"
            onClick={pauseToggle}
          >
            {pauseStarted != null ? "Resume" : "Pause"}
          </Button>
          <Button
            type="button"
            size={fullscreen ? "default" : "sm"}
            variant="secondary"
            className="bg-white/10 text-white hover:bg-white/20"
            disabled={results.length === 0}
            onClick={undoSplit}
          >
            Undo
          </Button>
          <Button
            type="button"
            size={fullscreen ? "default" : "sm"}
            variant="secondary"
            className="bg-white/10 text-white hover:bg-white/20"
            onClick={reset}
          >
            Reset
          </Button>
          <Button
            type="button"
            size={fullscreen ? "default" : "sm"}
            variant="secondary"
            className="bg-white/10 text-white/80 hover:bg-white/20"
            onClick={() => setConfirmEnd(true)}
          >
            End
          </Button>
        </>
      )}
    </div>
  );

  const panel = (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="dialog"
      aria-label="Sprint timer"
      aria-modal={fullscreen || undefined}
      onKeyDown={(event) => {
        if (event.defaultPrevented) return;
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "A" ||
            target.closest("a") ||
            target.isContentEditable)
        ) {
          return;
        }
        if (confirmEnd) {
          if (event.key === "Escape") {
            event.preventDefault();
            setConfirmEnd(false);
          }
          return;
        }
        if (event.key === " " || event.key === "Enter") {
          event.preventDefault();
          splitNow();
        } else if (event.key === "Escape") {
          event.preventDefault();
          if (fullscreen) {
            setFullscreen(false);
          } else {
            minimize();
          }
        } else if (event.key === "f" || event.key === "F") {
          event.preventDefault();
          setFullscreen((v) => !v);
        } else if (event.key === "p" || event.key === "P") {
          event.preventDefault();
          pauseToggle();
        }
      }}
      className={
        fullscreen
          ? "fixed inset-0 z-[95] flex flex-col overflow-hidden bg-[#141414] text-white outline-none"
          : "fixed right-4 bottom-4 z-[95] flex w-[min(100vw-2rem,22rem)] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#141414] text-white shadow-2xl outline-none"
      }
    >
      <div
        className={`flex items-center justify-between gap-2 border-b border-white/10 ${
          fullscreen ? "px-4 py-3 sm:px-6" : "px-3 py-2"
        }`}
      >
        <div className="min-w-0">
          <p
            className={`truncate font-medium text-white/90 ${
              fullscreen ? "text-base sm:text-lg" : "text-sm"
            }`}
          >
            {title}
          </p>
          <p className="text-[11px] text-white/45">
            {done
              ? "Finished"
              : `${index + 1} / ${splits.length} · Space to split${
                  fullscreen ? " · Esc to exit full screen" : " · Esc to minimize"
                }`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            aria-label={fullscreen ? "Exit full screen" : "Full screen"}
            title={fullscreen ? "Exit full screen (F)" : "Full screen (F)"}
            className="rounded p-1 text-white/50 hover:bg-white/10 hover:text-white"
          >
            {fullscreen ? (
              <Minimize2 className="size-4" />
            ) : (
              <Maximize2 className="size-4" />
            )}
          </button>
          <button
            type="button"
            onClick={minimize}
            aria-label="Minimize sprint"
            title="Minimize"
            className="rounded p-1 text-white/50 hover:bg-white/10 hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      {fullscreen ? (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <div className="flex min-h-0 flex-1 flex-col justify-center px-4 py-8 text-center sm:px-8">
            {current ? (
              <p className="mb-4 inline-flex items-center justify-center gap-2 text-sm text-white/50 sm:text-base">
                <span>Now · {current.label}</span>
                {current.href ? (
                  <SprintSplitLink
                    href={current.href}
                    label={current.label}
                    size="md"
                  />
                ) : null}
              </p>
            ) : (
              <p className="mb-4 text-sm text-white/50 sm:text-base">Finished</p>
            )}
            <div
              className={`font-mono font-semibold tracking-tight tabular-nums ${timerClass} text-6xl sm:text-7xl md:text-8xl`}
            >
              {formatSprintClock(elapsed)}
            </div>
            {overallDelta != null ? (
              <p
                className={`mt-3 text-sm tabular-nums sm:text-base ${
                  tone === "ahead"
                    ? "text-emerald-400"
                    : tone === "behind"
                      ? "text-red-400"
                      : "text-white/50"
                }`}
              >
                {formatSprintDelta(overallDelta)} vs estimates
              </p>
            ) : null}
          </div>
          <div className="flex max-h-[40vh] min-h-0 w-full flex-col border-t border-white/10 lg:max-h-none lg:w-[min(100%,24rem)] lg:border-t-0 lg:border-l">
            {splitList}
          </div>
        </div>
      ) : (
        <>
          {splitList}
          <div className="border-t border-white/10 px-3 py-3 text-center">
            <div
              className={`font-mono text-4xl font-semibold tracking-tight tabular-nums ${timerClass}`}
            >
              {formatSprintClock(elapsed)}
            </div>
            {overallDelta != null ? (
              <p
                className={`mt-1 text-xs tabular-nums ${
                  tone === "ahead"
                    ? "text-emerald-400"
                    : tone === "behind"
                      ? "text-red-400"
                      : "text-white/50"
                }`}
              >
                {formatSprintDelta(overallDelta)} vs estimates
              </p>
            ) : null}
          </div>
        </>
      )}

      {controls}
    </div>
  );

  return createPortal(panel, document.body);
}
