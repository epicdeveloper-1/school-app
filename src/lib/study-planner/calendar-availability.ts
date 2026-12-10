import {
  expandEventInstances,
  eventCoversDate,
  type DueEvent,
  type DueEventInstance
} from '@/lib/due-events'
import { parseClockTime } from '@/lib/task-time'
import { planDateRange } from './effort'
import {
  MAX_PLAN_HORIZON_DAYS,
  SETTINGS_FALLBACKS,
  type DayAvailability,
  type Plan,
  type PlanSettings
} from './types'

/** Buffer before and after each calendar event (minutes). */
export const CALENDAR_EVENT_BUFFER_MINUTES = 30

/** Default duration when an event has a start but no end. */
const DEFAULT_EVENT_DURATION_MINUTES = 60

type Interval = { start: number; end: number }

function minsToHhmm(mins: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(mins)))
  const h = Math.floor(clamped / 60)
  const m = clamped % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function mergeIntervals(intervals: Interval[]): Interval[] {
  if (intervals.length === 0) return []
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end)
  const out: Interval[] = [{ ...sorted[0] }]
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]
    const last = out[out.length - 1]
    if (cur.start <= last.end) {
      last.end = Math.max(last.end, cur.end)
    } else {
      out.push({ ...cur })
    }
  }
  return out
}

function subtractBusy(window: Interval, busy: Interval[]): Interval[] {
  let free: Interval[] = [{ ...window }]
  for (const b of busy) {
    const next: Interval[] = []
    for (const f of free) {
      if (b.end <= f.start || b.start >= f.end) {
        next.push(f)
        continue
      }
      if (b.start > f.start) {
        next.push({ start: f.start, end: Math.min(b.start, f.end) })
      }
      if (b.end < f.end) {
        next.push({ start: Math.max(b.end, f.start), end: f.end })
      }
    }
    free = next.filter((x) => x.end - x.start >= 1)
  }
  return free
}

function eventBusyInterval(event: DueEventInstance): Interval | null {
  const startParsed = event.startTime ? parseClockTime(event.startTime) : null
  const endParsed = event.endTime ? parseClockTime(event.endTime) : null
  if (startParsed === null && endParsed === null) return null

  let start = startParsed
  let end = endParsed
  // End-only (or start-only) still counts — e.g. "until 11:15".
  if (start === null && end !== null) {
    start = Math.max(0, end - DEFAULT_EVENT_DURATION_MINUTES)
  }
  if (end === null && start !== null) {
    end = start + DEFAULT_EVENT_DURATION_MINUTES
  }
  if (start === null || end === null) return null

  // Overnight end on same calendar cell — treat as end of day for that date.
  if (end <= start) end = 24 * 60

  const buffered: Interval = {
    start: Math.max(0, start - CALENDAR_EVENT_BUFFER_MINUTES),
    end: Math.min(24 * 60, end + CALENDAR_EVENT_BUFFER_MINUTES)
  }
  if (buffered.end <= buffered.start) return null
  return buffered
}

function busyIntervalsForInstances(instances: readonly DueEventInstance[]): Interval[] {
  const busy: Interval[] = []
  for (const inst of instances) {
    const interval = eventBusyInterval(inst)
    if (interval) busy.push(interval)
  }
  return mergeIntervals(busy)
}

function busyIntervalsForDate(events: readonly DueEvent[], date: string): Interval[] {
  const instances = expandEventInstances(events).filter((e) => eventCoversDate(e, date))
  return busyIntervalsForInstances(instances)
}

function studyHorizon(
  busy: Interval[],
  settings: PlanSettings
): Interval | null {
  const defaultStart = parseClockTime(
    settings.defaultDayStart ?? SETTINGS_FALLBACKS.defaultDayStart
  )
  const defaultEnd = parseClockTime(
    settings.defaultDayEnd ?? SETTINGS_FALLBACKS.defaultDayEnd
  )
  if (defaultStart === null || defaultEnd === null || defaultEnd <= defaultStart) {
    return null
  }

  // Already-awake rule: any busy block that begins before the default start
  // (including "until 11:15" morning events) opens the day at that block's
  // buffered end — e.g. ends 11:15 → study from 11:45.
  const morningBusy = busy.filter(
    (b) => b.start < defaultStart || b.end <= defaultStart
  )

  let horizonStart = defaultStart
  if (morningBusy.length > 0) {
    horizonStart = Math.max(...morningBusy.map((b) => b.end))
  }
  return { start: horizonStart, end: defaultEnd }
}

/** Timed calendar blocks for a date (includes ±buffer), with event titles. */
export function listCalendarBusyBlocks(
  date: string,
  events: readonly DueEvent[]
): { start: number; end: number; title: string }[] {
  const instances = expandEventInstances(events).filter((e) =>
    eventCoversDate(e, date)
  )
  const out: { start: number; end: number; title: string }[] = []
  for (const inst of instances) {
    const interval = eventBusyInterval(inst)
    if (!interval) continue
    out.push({
      start: interval.start,
      end: interval.end,
      title: inst.title?.trim() || 'Event'
    })
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end)
}

/**
 * Derive a day's study window from defaults + timed calendar events.
 *
 * - Default horizon: settings.defaultDayStart → defaultDayEnd (soft fallback
 *   1:30pm–10:30pm when unset).
 * - Timed events block study for ±30 minutes around them.
 * - If any event starts before the default start (already awake), the horizon
 *   opens at the end of those morning busy blocks (e.g. event until 11:00 →
 *   study from 11:30).
 * - Mid-day events carve free minutes out of the horizon (freeMinutes).
 * - availableFrom / availableUntil stay the outer free edges (first start →
 *   last end); holes in the middle only shrink freeMinutes.
 */
export function computeCalendarDayAvailability(
  date: string,
  events: readonly DueEvent[],
  settings: PlanSettings,
  /** Optional pre-indexed instances for this date (avoids re-expanding). */
  instancesForDate?: readonly DueEventInstance[]
): DayAvailability {
  const busy =
    instancesForDate != null
      ? busyIntervalsForInstances(instancesForDate)
      : busyIntervalsForDate(events, date)
  const horizon = studyHorizon(busy, settings)
  if (!horizon) {
    return { rest: true, source: 'calendar', freeMinutes: 0 }
  }

  if (horizon.start >= horizon.end) {
    return {
      rest: true,
      source: 'calendar',
      freeMinutes: 0,
      availableFrom: minsToHhmm(horizon.start),
      availableUntil: minsToHhmm(horizon.end)
    }
  }

  const free = subtractBusy(horizon, busy)
  const freeMinutes = free.reduce((sum, f) => sum + (f.end - f.start), 0)

  if (freeMinutes <= 0 || free.length === 0) {
    return {
      rest: true,
      source: 'calendar',
      freeMinutes: 0,
      availableFrom: minsToHhmm(horizon.start),
      availableUntil: minsToHhmm(horizon.end)
    }
  }

  return {
    source: 'calendar',
    rest: false,
    availableFrom: minsToHhmm(free[0].start),
    availableUntil: minsToHhmm(free[free.length - 1].end),
    freeMinutes
  }
}

function isManualOverride(day: DayAvailability | undefined): boolean {
  // Only explicit Balancer locks survive Generate. Legacy / calendar rows refresh.
  return day?.source === 'manual'
}

/**
 * Fill `dayAvailability` for the plan horizon from the calendar.
 * Leaves `source: 'manual'` (and legacy hand-edits) untouched.
 */
export function applyCalendarAvailability(
  plan: Plan,
  events: readonly DueEvent[]
): Record<string, DayAvailability> {
  const dates = planDateRange(plan).slice(0, MAX_PLAN_HORIZON_DAYS)
  const next: Record<string, DayAvailability> = {
    ...(plan.dayAvailability ?? {})
  }
  // Expand once; multi-day events must still match via eventCoversDate.
  const allInstances = expandEventInstances(events)

  for (const date of dates) {
    if (isManualOverride(next[date])) continue
    const forDate = allInstances.filter((e) => eventCoversDate(e, date))
    next[date] = computeCalendarDayAvailability(
      date,
      events,
      plan.settings,
      forDate
    )
  }

  // Drop pure-default calendar rows that match settings with full window and
  // no holes — keep them anyway so Balancer shows calendar-derived days.
  return next
}

/** Mark a day edit as manual (Generate won't overwrite). */
export function asManualAvailability(
  patch: Partial<DayAvailability> | null,
  prev?: DayAvailability
): DayAvailability | null {
  if (patch === null) return null
  const merged: DayAvailability = {
    ...prev,
    ...patch,
    source: 'manual',
    freeMinutes: null
  }
  if (!merged.rest && !merged.availableFrom && !merged.availableUntil) {
    return null
  }
  return merged
}
