/** One timed segment in a sprint (a box or a sub-box). */
export type SprintSplit = {
  /** Unique within the sprint run. */
  id: string;
  label: string;
  estimateMinutes?: number;
  /** Parent board row id (for grouping / board highlight). */
  rowId: string;
  /** When set, this split is a sub-box under `rowId`. */
  subId?: string;
  /** Board / study link to open from the timer. */
  href?: string;
};

export type SprintSplitResult = {
  splitId: string;
  /** Elapsed ms when this split was completed. */
  atMs: number;
  /** Segment duration ms (from previous split or start). */
  segmentMs: number;
  /** Segment vs estimate: negative = ahead (faster). */
  deltaMs: number | null;
};

/** Active sprint persisted so remounts / code reloads keep the run. */
export type SprintSession = {
  day: string;
  title: string;
  splits: SprintSplit[];
  startedAt: number;
  pausedMs: number;
  pauseStarted: number | null;
  results: SprintSplitResult[];
  index: number;
  minimized: boolean;
};

const SPRINT_SESSION_KEY = "school-app:sprint-session-v1";

export function readSprintSession(): SprintSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(SPRINT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SprintSession;
    if (
      !parsed ||
      typeof parsed.day !== "string" ||
      typeof parsed.title !== "string" ||
      !Array.isArray(parsed.splits) ||
      typeof parsed.startedAt !== "number"
    ) {
      return null;
    }
    return {
      day: parsed.day,
      title: parsed.title,
      splits: parsed.splits,
      startedAt: parsed.startedAt,
      pausedMs: typeof parsed.pausedMs === "number" ? parsed.pausedMs : 0,
      pauseStarted:
        typeof parsed.pauseStarted === "number" ? parsed.pauseStarted : null,
      results: Array.isArray(parsed.results) ? parsed.results : [],
      index: typeof parsed.index === "number" ? parsed.index : 0,
      minimized: Boolean(parsed.minimized),
    };
  } catch {
    return null;
  }
}

export function writeSprintSession(session: SprintSession): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SPRINT_SESSION_KEY, JSON.stringify(session));
  } catch {
    /* ignore quota / private mode */
  }
}

export function clearSprintSession(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(SPRINT_SESSION_KEY);
  } catch {
    /* ignore */
  }
}

/** Board snapshot used to refresh / reorder an in-progress sprint. */
export type SprintBoardCandidate = {
  id: string;
  label: string;
  estimateMinutes?: number;
  rowId: string;
  subId?: string;
  href?: string;
};

function refreshSplitFromBoard(
  split: SprintSplit,
  board: Map<string, SprintBoardCandidate>,
): SprintSplit {
  const hit = board.get(split.id);
  if (!hit) return split;
  return {
    ...split,
    label: hit.label,
    estimateMinutes: hit.estimateMinutes,
    rowId: hit.rowId,
    subId: hit.subId,
    href: hit.href,
  };
}

function splitsMatch(a: SprintSplit[], b: SprintSplit[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((split, i) => {
    const other = b[i]!;
    return (
      split.id === other.id &&
      split.label === other.label &&
      split.estimateMinutes === other.estimateMinutes &&
      split.rowId === other.rowId &&
      split.subId === other.subId &&
      split.href === other.href
    );
  });
}

/**
 * Keep finished + current splits fixed; refresh metadata and reorder the
 * remaining queue to match the board. Drops upcoming splits whose boxes
 * are gone. Does not add new board boxes mid-sprint.
 */
export function syncSprintSplitsWithBoard(
  splits: SprintSplit[],
  index: number,
  boardCandidates: SprintBoardCandidate[],
): SprintSplit[] | null {
  const board = new Map(boardCandidates.map((c) => [c.id, c]));
  const order = new Map(boardCandidates.map((c, i) => [c.id, i]));
  const safeIndex = Math.max(0, Math.min(index, splits.length));

  const head = splits
    .slice(0, safeIndex + (safeIndex < splits.length ? 1 : 0))
    .map((split) => refreshSplitFromBoard(split, board));

  const upcoming = splits
    .slice(head.length)
    .filter((split) => board.has(split.id))
    .map((split) => refreshSplitFromBoard(split, board))
    .sort(
      (a, b) =>
        (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
        (order.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    );

  const next = [...head, ...upcoming];
  return splitsMatch(next, splits) ? null : next;
}

/** Format elapsed ms as `M:SS.hh` or `H:MM:SS.hh`. */
export function formatSprintClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms));
  const hundredths = Math.floor((total % 1000) / 10);
  const totalSeconds = Math.floor(total / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const frac = String(hundredths).padStart(2, "0");
  const sec = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${sec}.${frac}`;
  }
  return `${minutes}:${sec}.${frac}`;
}

/**
 * Compact +/- delta for the splits column.
 * Under a minute → `±N.N` seconds; otherwise `±Nm` / `±Nh Nm`.
 */
export function formatSprintDelta(ms: number): string {
  const ahead = ms < 0;
  const abs = Math.abs(ms);
  const sign = ahead ? "-" : "+";
  if (abs < 60_000) {
    const seconds = abs / 1000;
    const label =
      seconds < 10 ? seconds.toFixed(1) : String(Math.round(seconds));
    return `${sign}${label}`;
  }
  const totalMinutes = Math.round(abs / 60_000);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${sign}${m}m`;
  if (m === 0) return `${sign}${h}h`;
  return `${sign}${h}h ${m}m`;
}

/** Cumulative estimate timestamps (ms) for each split index. */
export function cumulativeEstimateMs(splits: SprintSplit[]): (number | null)[] {
  let sum = 0;
  let any = false;
  return splits.map((split) => {
    const mins = split.estimateMinutes;
    if (mins && mins > 0) {
      sum += mins * 60_000;
      any = true;
      return sum;
    }
    return any ? sum : null;
  });
}

export function segmentEstimateMs(split: SprintSplit): number | null {
  const mins = split.estimateMinutes;
  if (!mins || mins <= 0) return null;
  return mins * 60_000;
}

/** Elapsed vs a cumulative estimate target. Negative = ahead of pace. */
export function paceDeltaMs(
  elapsedMs: number,
  cumulativeMs: number | null,
): number | null {
  if (cumulativeMs == null) return null;
  return elapsedMs - cumulativeMs;
}

/**
 * Clock colour vs estimates.
 * - behind: over the current-box (or total) budget
 * - ahead: still under the finished-splits budget (or finished the sprint early)
 * - neutral: on track — within the current box, not ahead of completed work
 */
export function sprintTimerTone(
  elapsedMs: number,
  currentBudgetMs: number | null,
  previousBudgetMs: number | null = null,
): "ahead" | "behind" | "neutral" {
  if (currentBudgetMs == null) return "neutral";
  if (elapsedMs > currentBudgetMs + 500) return "behind";
  // Ahead only vs finished-split (or sprint-total) budget — not merely
  // under the active box, which is on-track / neutral.
  if (previousBudgetMs != null && elapsedMs < previousBudgetMs - 500) {
    return "ahead";
  }
  return "neutral";
}
