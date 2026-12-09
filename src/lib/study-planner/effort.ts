import { normalizeSubBoxMap } from '@/lib/sub-boxes'
import { parseClockTime } from '@/lib/task-time'
import {
  SETTINGS_FALLBACKS,
  type DayAvailability,
  type EffortKeyframe,
  type Plan,
  type PlanSettings,
  type Subject,
  type SubjectEffortCurve
} from './types'

function parseDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

function toIso(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function addDays(d: Date, n: number): Date {
  const next = new Date(d)
  next.setDate(next.getDate() + n)
  return next
}

function daysBetween(a: Date, b: Date): number {
  const ms = parseDate(toIso(b)).getTime() - parseDate(toIso(a)).getTime()
  return Math.round(ms / 86400000)
}

function clampWeight(n: number): number {
  if (!Number.isFinite(n) || n < 0) return 0
  return n
}

/** Effective study deadline (exam − safety buffer, optionally capped by completeBy). */
export function effectiveDeadline(subject: Subject, settings: PlanSettings): string {
  const exam = parseDate(subject.examDate)
  const bufferDays = Math.max(0, settings.safetyBufferDays ?? SETTINGS_FALLBACKS.safetyBufferDays)
  const buffered = addDays(exam, -bufferDays)
  let deadline = buffered
  if (settings.completeBy) {
    const completeBy = parseDate(settings.completeBy)
    if (completeBy < deadline) deadline = completeBy
  }
  return toIso(deadline)
}

/** Plan horizon start date (startDate or today). */
export function planStartDate(settings: PlanSettings, today = new Date()): string {
  if (settings.startDate) return settings.startDate
  return toIso(today)
}

/** Latest exam date across subjects (or start+14 if none). */
export function planEndDate(plan: Plan, today = new Date()): string {
  const start = parseDate(planStartDate(plan.settings, today))
  let end = start
  for (const subject of plan.subjects) {
    const d = parseDate(subject.examDate)
    if (d > end) end = d
  }
  if (plan.subjects.length === 0) {
    end = addDays(start, 14)
  }
  return toIso(end)
}

/** All calendar dates from plan start through end (inclusive), including rest weekdays. */
export function planDateRange(plan: Plan, today = new Date()): string[] {
  const start = parseDate(planStartDate(plan.settings, today))
  const end = parseDate(planEndDate(plan, today))
  const days: string[] = []
  for (let cur = start; cur <= end; cur = addDays(cur, 1)) {
    days.push(toIso(cur))
  }
  return days
}

export function hasEffortCurves(curves: SubjectEffortCurve[] | undefined | null): boolean {
  if (!curves?.length) return false
  return curves.some((c) => c.keyframes.some((k) => Number.isFinite(k.weight)))
}

/**
 * Linear interpolate weight for a subject on a given day.
 * Before first keyframe → first weight; after last → last weight.
 * Empty keyframes → 0.
 */
export function weightOnDay(curve: SubjectEffortCurve | undefined, day: string): number {
  if (!curve?.keyframes.length) return 0
  const sorted = [...curve.keyframes].sort((a, b) => a.date.localeCompare(b.date))
  if (day <= sorted[0].date) return clampWeight(sorted[0].weight)
  if (day >= sorted[sorted.length - 1].date) {
    return clampWeight(sorted[sorted.length - 1].weight)
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]
    const b = sorted[i + 1]
    if (day >= a.date && day <= b.date) {
      if (a.date === b.date) return clampWeight(b.weight)
      const span = daysBetween(parseDate(a.date), parseDate(b.date))
      if (span <= 0) return clampWeight(b.weight)
      const t = daysBetween(parseDate(a.date), parseDate(day)) / span
      return clampWeight(a.weight + (b.weight - a.weight) * t)
    }
  }
  return clampWeight(sorted[sorted.length - 1].weight)
}

/** Study on exam day must finish this many minutes before `examTime`. */
export const EXAM_DAY_STUDY_LEAD_MINUTES = 120

export function subjectWeightOnDay(
  curves: SubjectEffortCurve[],
  subjectId: string,
  day: string,
  examDate?: string | null
): number {
  if (examDate && day > examDate) return 0
  const curve = curves.find((c) => c.subjectId === subjectId)
  return weightOnDay(curve, day)
}

/**
 * On a subject's exam day, study must end at least
 * {@link EXAM_DAY_STUDY_LEAD_MINUTES} before `examTime`.
 * Returns the capped window end in minutes-from-midnight, or the normal
 * day-window end when it is not exam day / no exam time is set.
 * Returns null when the day has no usable window.
 */
export function subjectStudyUntilMins(
  subject: Subject,
  day: string,
  settings: PlanSettings,
  availability: Record<string, DayAvailability> | undefined
): number | null {
  const window = dayWindow(day, settings, availability)
  if (!window) return null
  if (day !== subject.examDate || !subject.examTime) return window.untilMins
  const examMins = parseClockTime(subject.examTime)
  if (examMins == null) return window.untilMins
  return Math.min(window.untilMins, examMins - EXAM_DAY_STUDY_LEAD_MINUTES)
}

/**
 * True when this subject still has a usable study window on `day`.
 * Exam day with a set `examTime` only counts if wake/start is strictly
 * before (exam − 2h); otherwise the day is skipped.
 */
export function subjectCanStudyOnDay(
  subject: Subject,
  day: string,
  settings: PlanSettings,
  availability: Record<string, DayAvailability> | undefined
): boolean {
  if (day > subject.examDate) return false
  if (day !== subject.examDate || !subject.examTime) return true
  const window = dayWindow(day, settings, availability)
  if (!window) return false
  const until = subjectStudyUntilMins(subject, day, settings, availability)
  return until != null && until > window.fromMins
}

/**
 * Last calendar day this subject can study: exam day when the morning
 * window is usable, otherwise the day before (e.g. 12:30 exam with a
 * 13:30 wake time).
 */
export function subjectLastStudyDate(
  subject: Subject,
  settings: PlanSettings,
  availability: Record<string, DayAvailability> | undefined
): string {
  if (subjectCanStudyOnDay(subject, subject.examDate, settings, availability)) {
    return subject.examDate
  }
  return toIso(addDays(parseDate(subject.examDate), -1))
}

/** Max study minutes for one subject on a day (honours exam−2h on exam day). */
export function subjectDayStudyMinutes(
  subject: Subject,
  day: string,
  settings: PlanSettings,
  availability: Record<string, DayAvailability> | undefined,
  dayBudget: number
): number {
  if (day > subject.examDate) return 0
  if (dayBudget <= 0) return 0
  if (day !== subject.examDate || !subject.examTime) return dayBudget
  const window = dayWindow(day, settings, availability)
  if (!window) return 0
  const until = subjectStudyUntilMins(subject, day, settings, availability)
  if (until == null || until <= window.fromMins) return 0
  return Math.min(dayBudget, until - window.fromMins)
}

/** Resolve clock window for a day (defaults + override). Returns null if rest / invalid. */
export function dayWindow(
  date: string,
  settings: PlanSettings,
  availability: Record<string, DayAvailability> | undefined
): { fromMins: number; untilMins: number } | null {
  const override = availability?.[date]
  if (override?.rest) return null

  const fromRaw =
    override?.availableFrom ??
    settings.defaultDayStart ??
    SETTINGS_FALLBACKS.defaultDayStart
  const untilRaw =
    override?.availableUntil ??
    settings.defaultDayEnd ??
    SETTINGS_FALLBACKS.defaultDayEnd
  const fromMins = parseClockTime(fromRaw)
  const untilMins = parseClockTime(untilRaw)
  if (fromMins === null || untilMins === null) return null
  if (untilMins <= fromMins) return null
  return { fromMins, untilMins }
}

/**
 * Minutes available that day = min(dailyHours×60, window length).
 * Rest weekdays / rest overrides / empty windows → 0.
 * Setting a clock window on a weekly rest day unlocks that date.
 */
export function dayCapacityMinutes(
  date: string,
  settings: PlanSettings,
  availability: Record<string, DayAvailability> | undefined,
  isRestWeekday: boolean
): number {
  const override = availability?.[date]
  if (override?.rest) return 0
  const unlockedRest =
    isRestWeekday &&
    Boolean(override?.availableFrom || override?.availableUntil)
  if (isRestWeekday && !unlockedRest) return 0
  const window = dayWindow(date, settings, availability)
  if (!window) return 0
  const spanMins = window.untilMins - window.fromMins
  // Calendar fill stores free minutes after subtracting buffered events.
  const free =
    override?.freeMinutes != null && override.freeMinutes >= 0
      ? override.freeMinutes
      : spanMins
  const windowMins = Math.min(spanMins, free)
  // No dailyHours → use full window (balancer / calendar capacity).
  if (settings.dailyHours == null || !(settings.dailyHours > 0)) {
    return Math.max(0, windowMins)
  }
  const dailyCap = Math.max(0, Math.round(settings.dailyHours * 60))
  return Math.min(dailyCap, windowMins)
}

/** Seed flat weight=1 from plan start through each subject's last study day. */
export function seedEffortCurves(plan: Plan, today = new Date()): SubjectEffortCurve[] {
  const start = planStartDate(plan.settings, today)
  return plan.subjects.map((subject) => {
    const lastStudy = subjectLastStudyDate(
      subject,
      plan.settings,
      plan.dayAvailability
    )
    const end = lastStudy < start ? start : lastStudy
    const keyframes: EffortKeyframe[] = [{ date: start, weight: 1 }]
    if (end !== start) {
      keyframes.push({ date: end, weight: 1 })
    }
    // Drop to 0 the day after so later days don't keep weight.
    const after = toIso(addDays(parseDate(end), 1))
    keyframes.push({ date: after, weight: 0 })
    return { subjectId: subject.id, keyframes }
  })
}

/**
 * Keep existing curves for known subjects; seed any missing subjects.
 * Drop curves for removed subjects. Clamp each curve through that
 * subject's last usable study day (weight 0 the day after).
 */
export function syncEffortCurves(plan: Plan, today = new Date()): SubjectEffortCurve[] {
  const existing = new Map(
    (plan.effortCurves ?? []).map((c) => [c.subjectId, c] as const)
  )
  const seeded = seedEffortCurves(plan, today)
  const start = planStartDate(plan.settings, today)
  return seeded.map((seed) => {
    const subject = plan.subjects.find((s) => s.id === seed.subjectId)
    const lastStudy = subject
      ? subjectLastStudyDate(subject, plan.settings, plan.dayAvailability)
      : null
    const prev = existing.get(seed.subjectId)
    if (prev?.keyframes?.length) {
      let keyframes = prev.keyframes
        .map((k) => ({ date: k.date, weight: clampWeight(k.weight) }))
        .filter((k) => !lastStudy || k.date <= lastStudy)
        .sort((a, b) => a.date.localeCompare(b.date))
      if (lastStudy) {
        const end = lastStudy < start ? start : lastStudy
        if (keyframes.length && !keyframes.some((k) => k.date === end)) {
          const last = keyframes[keyframes.length - 1]
          keyframes.push({ date: end, weight: last.weight })
        }
        const after = toIso(addDays(parseDate(end), 1))
        keyframes = keyframes.filter((k) => k.date <= end)
        keyframes.push({ date: after, weight: 0 })
      }
      const byDate = new Map<string, number>()
      for (const k of keyframes) byDate.set(k.date, k.weight)
      return {
        subjectId: seed.subjectId,
        keyframes: [...byDate.entries()]
          .map(([date, weight]) => ({ date, weight }))
          .sort((a, b) => a.date.localeCompare(b.date))
      }
    }
    return seed
  })
}

/** Upsert a keyframe on a subject curve. */
export function setKeyframe(
  curves: SubjectEffortCurve[],
  subjectId: string,
  date: string,
  weight: number
): SubjectEffortCurve[] {
  return setKeyframes(curves, subjectId, [{ date, weight }])
}

/** Upsert multiple keyframes on a subject curve in one pass. */
export function setKeyframes(
  curves: SubjectEffortCurve[],
  subjectId: string,
  updates: { date: string; weight: number }[]
): SubjectEffortCurve[] {
  if (updates.length === 0) return curves
  const byDate = new Map<string, number>()
  for (const u of updates) {
    byDate.set(u.date, clampWeight(u.weight))
  }
  let found = false
  const next = curves.map((c) => {
    if (c.subjectId !== subjectId) return c
    found = true
    const keyframes = [...c.keyframes]
    for (const [date, weight] of byDate) {
      const idx = keyframes.findIndex((k) => k.date === date)
      if (idx >= 0) keyframes[idx] = { date, weight }
      else keyframes.push({ date, weight })
    }
    keyframes.sort((a, b) => a.date.localeCompare(b.date))
    return { ...c, keyframes }
  })
  if (!found) {
    next.push({
      subjectId,
      keyframes: [...byDate.entries()]
        .map(([date, weight]) => ({ date, weight }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    })
  }
  return next
}

export function removeKeyframe(
  curves: SubjectEffortCurve[],
  subjectId: string,
  date: string
): SubjectEffortCurve[] {
  return curves.map((c) => {
    if (c.subjectId !== subjectId) return c
    return {
      ...c,
      keyframes: c.keyframes.filter((k) => k.date !== date)
    }
  })
}

/** Ensure every scheduled session has a stable id (board / completion link). */
export function ensureScheduleSessionIds(plan: Plan): Plan {
  const schedule = plan.generatedSchedule
  if (!schedule) return plan
  let changed = false
  const days = schedule.days.map((day) => ({
    ...day,
    sessions: day.sessions.map((session, index) => {
      if (session.id) {
        if (session.done === undefined) {
          changed = true
          return { ...session, done: false }
        }
        return session
      }
      changed = true
      return {
        ...session,
        id: `sess_${plan.id}_${day.date}_${index}`,
        done: Boolean(session.done)
      }
    })
  }))
  if (!changed) return plan
  return {
    ...plan,
    generatedSchedule: { ...schedule, days }
  }
}

/** Normalize plan fields for older saved blobs. */
export function migratePlanFields(plan: Plan): Plan {
  const s = plan.settings ?? ({} as PlanSettings)
  const settings: PlanSettings = {
    dailyHours: s.dailyHours ?? null,
    sessionMinutes: s.sessionMinutes ?? null,
    restWeekdays: Array.isArray(s.restWeekdays) ? s.restWeekdays : [],
    safetyBufferDays: s.safetyBufferDays ?? null,
    completeBy: s.completeBy ?? null,
    startDate: s.startDate ?? null,
    defaultDayStart: s.defaultDayStart ?? null,
    defaultDayEnd: s.defaultDayEnd ?? null
  }
  const subjects = (plan.subjects ?? []).map((subject) => ({
    ...subject,
    examTime: subject.examTime ?? null,
    resources: subject.resources ?? [],
    miscResources: subject.miscResources ?? []
  }))
  const dayAvailability = plan.dayAvailability ?? {}
  let effortCurves = plan.effortCurves ?? []
  const resourceSubboxes = normalizeSubBoxMap(plan.resourceSubboxes)
  const withSettings: Plan = {
    ...plan,
    settings,
    subjects,
    dayAvailability,
    effortCurves,
    showOnBoard: Boolean(plan.showOnBoard)
  }
  if (resourceSubboxes) {
    withSettings.resourceSubboxes = resourceSubboxes
  } else {
    delete withSettings.resourceSubboxes
  }
  effortCurves = syncEffortCurves(withSettings)
  return ensureScheduleSessionIds({
    ...withSettings,
    effortCurves
  })
}
