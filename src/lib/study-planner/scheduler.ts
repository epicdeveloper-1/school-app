import {
  dayCapacityMinutes,
  effectiveDeadline as subjectEffectiveDeadline,
  hasEffortCurves,
  subjectDayStudyMinutes,
  subjectLastStudyDate,
  subjectWeightOnDay,
  syncEffortCurves
} from './effort'
import {
  MAX_PLAN_HORIZON_DAYS,
  MAX_SCHEDULE_SESSIONS,
  createId,
  type GenerateProgress,
  type GeneratedSchedule,
  type Plan,
  type PlanSettings,
  type Resource,
  type ScheduleDay,
  type ScheduleSession,
  type Subject,
  type Weekday
} from './types'

export { MAX_PLAN_HORIZON_DAYS, MAX_SCHEDULE_SESSIONS }

function makeSession(
  partial: Omit<ScheduleSession, 'id' | 'done'>
): ScheduleSession {
  return {
    id: createId('sess'),
    done: false,
    ...partial
  }
}

function parseDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

function formatDate(d: Date): string {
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

function isRestWeekday(d: Date, rest: Weekday[]): boolean {
  return rest.includes(d.getDay() as Weekday)
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n))
}

function isSampleFinal(title: string): boolean {
  return /sample\s*final/i.test(title)
}

/** Sample Finals always sort after every other resource. */
function sampleFinalRank(title: string): number {
  return isSampleFinal(title) ? 1 : 0
}

interface WorkItem {
  subjectId: string
  subjectName: string
  resourceId: string
  title: string
  url?: string
  remainingMinutes: number
  priority: number
  examDate: string
  /** Last day this subject can study (exam day, or day before if exam−2h is before wake). */
  lastStudyDate: string
  effectiveDeadline: string
  /** Split across days only when true; otherwise must fit on one day. */
  dividable: boolean
}

const CHUNK_MINUTES = 15

/** Largest multiple of CHUNK_MINUTES that fits in `available` (0 if none). */
function floorToChunk(available: number): number {
  if (available < CHUNK_MINUTES) return 0
  return Math.floor(available / CHUNK_MINUTES) * CHUNK_MINUTES
}

function effectiveDeadline(subject: Subject, settings: PlanSettings): string {
  return subjectEffectiveDeadline(subject, settings)
}

function buildWorkItems(plan: Plan, orderedResources?: Record<string, string[]>): WorkItem[] {
  const items: WorkItem[] = []

  for (const subject of plan.subjects) {
    const order = orderedResources?.[subject.id]
    let resources = [...subject.resources]
    if (order?.length) {
      const map = new Map(resources.map((r) => [r.id, r]))
      const sorted: Resource[] = []
      for (const id of order) {
        const r = map.get(id)
        if (r) {
          sorted.push(r)
          map.delete(id)
        }
      }
      sorted.push(...Array.from(map.values()))
      resources = sorted
    } else {
      // Lower rank number = higher priority (1 first). Unset sorts last.
      resources.sort(
        (a, b) => (a.priority ?? Number.POSITIVE_INFINITY) - (b.priority ?? Number.POSITIVE_INFINITY)
      )
    }

    // Whole-resource order: keep priority/AI order, but Sample Finals always last.
    resources.sort((a, b) => sampleFinalRank(a.title) - sampleFinalRank(b.title))

    const deadline = effectiveDeadline(subject, plan.settings)
    const lastStudyDate = subjectLastStudyDate(
      subject,
      plan.settings,
      plan.dayAvailability
    )
    for (const resource of resources) {
      const hours = Math.max(0, resource.hours ?? 0)
      if (hours <= 0) continue
      items.push({
        subjectId: subject.id,
        subjectName: subject.name,
        resourceId: resource.id,
        title: resource.title,
        url: resource.url,
        remainingMinutes: Math.round(hours * 60),
        priority: clamp(resource.priority ?? 3, 1, 5),
        examDate: subject.examDate,
        lastStudyDate,
        effectiveDeadline: deadline,
        dividable: Boolean(resource.dividable)
      })
    }
  }

  return items
}

/**
 * Only the next unfinished resource per subject is eligible so we never
 * interleave or split a resource with another resource mid-way.
 */
function activeResourceHeads(items: WorkItem[]): WorkItem[] {
  const seen = new Set<string>()
  const heads: WorkItem[] = []
  for (const item of items) {
    if (item.remainingMinutes <= 0) continue
    if (seen.has(item.subjectId)) continue
    seen.add(item.subjectId)
    heads.push(item)
  }
  return heads
}

function studyDays(plan: Plan, items: WorkItem[]): { days: string[]; truncated: boolean } {
  const today = plan.settings.startDate ? parseDate(plan.settings.startDate) : new Date()
  const start = parseDate(formatDate(today))

  // Horizon runs through each subject's exam day (not the buffered deadline).
  let end = start
  for (const item of items) {
    const d = parseDate(item.examDate)
    if (d > end) end = d
  }
  for (const subject of plan.subjects) {
    const d = parseDate(subject.examDate)
    if (d > end) end = d
  }
  if (items.length === 0 && plan.subjects.length === 0) {
    end = addDays(start, 14)
  }

  const cappedEnd = addDays(start, MAX_PLAN_HORIZON_DAYS - 1)
  const truncated = end > cappedEnd
  if (truncated) end = cappedEnd

  const days: string[] = []
  for (let cur = start; cur <= end; cur = addDays(cur, 1)) {
    const date = formatDate(cur)
    const restWd = isRestWeekday(cur, plan.settings.restWeekdays ?? [])
    const capacity = dayCapacityMinutes(
      date,
      plan.settings,
      plan.dayAvailability,
      restWd
    )
    if (capacity > 0) {
      days.push(date)
    }
  }
  return { days, truncated }
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

/** Weight for a subject on a day (1 when curves are unused). */
function dayWeight(
  plan: Plan,
  subjectId: string,
  lastStudyDate: string,
  day: string,
  useCurves: boolean
): number {
  if (day > lastStudyDate) return 0
  if (!useCurves) return 1
  return subjectWeightOnDay(plan.effortCurves ?? [], subjectId, day, lastStudyDate)
}

/**
 * Sum of weights on remaining study days (inclusive). Used so each subject
 * spreads leftover work evenly across its own weight mass: flat weight=1 →
 * even per day; weight 0.5 gets half that day's even share.
 */
function remainingWeightMass(
  plan: Plan,
  subjectId: string,
  lastStudyDate: string,
  fromDay: string,
  studyDayList: string[],
  useCurves: boolean
): number {
  let sum = 0
  for (const d of studyDayList) {
    if (d < fromDay || d > lastStudyDate) continue
    sum += dayWeight(plan, subjectId, lastStudyDate, d, useCurves)
  }
  return sum
}

function subjectRemainingMinutes(items: WorkItem[], subjectId: string): number {
  let sum = 0
  for (const item of items) {
    if (item.subjectId === subjectId) sum += item.remainingMinutes
  }
  return sum
}

/**
 * Ideal minutes for each subject today.
 *
 * 1) Within a subject: pace leftover work across leftover study days by that
 *    subject's own weight mass (`remaining * w / Σw`). Flat weight → even
 *    per day; dipping a curve below 1 shifts that subject's work to its
 *    higher-weight days.
 * 2) Across subjects the same day: re-split that paced "pie" by
 *    `weight × evenPace` so amath @1 vs math @0.5 gets ~2× when totals and
 *    horizons match. Pie size stays at the even/paced total (capped by the
 *    day budget) — we do not inflate the day by dumping future work early.
 */
function subjectTargetsForDay(
  day: string,
  budget: number,
  items: WorkItem[],
  plan: Plan,
  studyDayList: string[],
  useCurves: boolean,
  examDayCapBySubject: Map<string, number>
): Map<string, number> {
  const bases = new Map<string, number>()
  const scores = new Map<string, number>()

  for (const subject of plan.subjects) {
    const remaining = subjectRemainingMinutes(items, subject.id)
    if (remaining <= 0) continue
    const lastStudy = subjectLastStudyDate(
      subject,
      plan.settings,
      plan.dayAvailability
    )
    if (day > lastStudy) continue

    const w = dayWeight(plan, subject.id, lastStudy, day, useCurves)
    if (w <= 0) continue

    let dayCount = 0
    for (const d of studyDayList) {
      if (d < day || d > lastStudy) continue
      dayCount += 1
    }
    if (dayCount <= 0) continue

    const mass = remainingWeightMass(
      plan,
      subject.id,
      lastStudy,
      day,
      studyDayList,
      useCurves
    )
    if (mass <= 0) continue

    const hard = examDayCapBySubject.get(subject.id) ?? budget
    const even = remaining / dayCount
    const paced = remaining * (w / mass)
    const base = Math.min(paced, hard, remaining)
    if (base <= 0) continue

    bases.set(subject.id, base)
    // Relative emphasis: higher weight and higher catch-up need win more of
    // today's pie. Equal weights → scores ∝ even → same as paced bases.
    scores.set(subject.id, w * even)
  }

  if (bases.size === 0) return bases

  let baseSum = 0
  let scoreSum = 0
  for (const id of bases.keys()) {
    baseSum += bases.get(id) ?? 0
    scoreSum += scores.get(id) ?? 0
  }

  const pie = Math.min(budget, baseSum)
  const raw = new Map<string, number>()
  if (pie <= 0 || scoreSum <= 0) return raw

  for (const id of bases.keys()) {
    const score = scores.get(id) ?? 0
    const hard = examDayCapBySubject.get(id) ?? budget
    const remaining = subjectRemainingMinutes(items, id)
    raw.set(id, Math.min(pie * (score / scoreSum), hard, remaining))
  }

  return raw
}

function allocateDay(
  day: string,
  items: WorkItem[],
  plan: Plan,
  useCurves: boolean,
  studyDayList: string[]
): ScheduleSession[] {
  const restWd = isRestWeekday(parseDate(day), plan.settings.restWeekdays ?? [])
  const budget = dayCapacityMinutes(
    day,
    plan.settings,
    plan.dayAvailability,
    restWd
  )
  if (budget <= 0) return []

  const examDayCapBySubject = new Map<string, number>()
  for (const subject of plan.subjects) {
    examDayCapBySubject.set(
      subject.id,
      subjectDayStudyMinutes(
        subject,
        day,
        plan.settings,
        plan.dayAvailability,
        budget
      )
    )
  }

  const targets = subjectTargetsForDay(
    day,
    budget,
    items,
    plan,
    studyDayList,
    useCurves,
    examDayCapBySubject
  )
  if (targets.size === 0) return []

  const sessions: ScheduleSession[] = []
  let used = 0
  let lastSubjectId: string | null = null
  const subjectMinutes: Record<string, number> = {}
  /** Subjects that cannot fit their next resource chunk today. */
  const noFitToday = new Set<string>()
  /** Dividable resources that already got a partial chunk today — wait for tomorrow. */
  const partialToday = new Set<string>()

  function placeSession(item: WorkItem, mins: number) {
    item.remainingMinutes -= mins
    sessions.push(
      makeSession({
        subjectId: item.subjectId,
        resourceId: item.resourceId,
        subjectName: item.subjectName,
        title: item.title,
        minutes: mins,
        url: item.url
      })
    )
    used += mins
    lastSubjectId = item.subjectId
    subjectMinutes[item.subjectId] = (subjectMinutes[item.subjectId] ?? 0) + mins
  }

  /**
   * Non-dividable: entire remaining block must fit today, or skip.
   * Dividable: one 15m-rounded chunk today; leftover continues on later days.
   * Totals always sum to the original resource minutes.
   */
  function placeResource(item: WorkItem, room: number, dayRemaining: number): boolean {
    const available = Math.min(dayRemaining, room)
    if (available <= 0) return false

    if (!item.dividable) {
      if (item.remainingMinutes > available) return false
      placeSession(item, item.remainingMinutes)
      return true
    }

    if (partialToday.has(item.resourceId)) return false

    // Finish today if everything fits (preserves exact total, even if not 15m).
    if (item.remainingMinutes <= available) {
      placeSession(item, item.remainingMinutes)
      return true
    }

    let mins = floorToChunk(available)
    if (mins < CHUNK_MINUTES) return false

    // Avoid leaving a stub smaller than one chunk for another day.
    const leftover = item.remainingMinutes - mins
    if (leftover > 0 && leftover < CHUNK_MINUTES) {
      mins -= CHUNK_MINUTES
      if (mins < CHUNK_MINUTES) return false
    }

    placeSession(item, mins)
    if (item.remainingMinutes > 0) {
      partialToday.add(item.resourceId)
      noFitToday.add(item.subjectId)
    }
    return true
  }

  function pickNextHead(exclude: Set<string>): WorkItem | null {
    const heads = activeResourceHeads(items).filter((item) => {
      if (exclude.has(item.subjectId)) return false
      if (item.lastStudyDate < day) return false
      const target = targets.get(item.subjectId) ?? 0
      if (target <= 0) return false
      const already = subjectMinutes[item.subjectId] ?? 0
      // Small slack so 15m chunking can finish a near-full target.
      if (already >= target + CHUNK_MINUTES / 2) return false
      return true
    })
    if (heads.length === 0) return null

    heads.sort((a, b) => {
      const ta = (targets.get(a.subjectId) ?? 0) - (subjectMinutes[a.subjectId] ?? 0)
      const tb = (targets.get(b.subjectId) ?? 0) - (subjectMinutes[b.subjectId] ?? 0)
      if (Math.abs(tb - ta) > 0.5) return tb - ta
      if (a.subjectId !== b.subjectId) {
        if (lastSubjectId && a.subjectId === lastSubjectId) return 1
        if (lastSubjectId && b.subjectId === lastSubjectId) return -1
      }
      // Higher priority rank (1) first within the same subject head set.
      if (a.priority !== b.priority) return a.priority - b.priority
      return a.effectiveDeadline.localeCompare(b.effectiveDeadline)
    })
    return heads[0]
  }

  // Belt-and-suspenders: never spin forever even if caps misbehave.
  const maxIters = Math.max(64, Math.ceil(budget / CHUNK_MINUTES) * 4 + 16)
  let iters = 0

  while (used < budget && iters++ < maxIters) {
    const remaining = budget - used
    if (remaining <= 0) break

    const item = pickNextHead(noFitToday)
    if (!item) break

    const target = targets.get(item.subjectId) ?? 0
    const already = subjectMinutes[item.subjectId] ?? 0
    const hard = examDayCapBySubject.get(item.subjectId) ?? budget
    const room = Math.min(target - already, hard - already)
    if (room <= 0) {
      noFitToday.add(item.subjectId)
      continue
    }

    // Non-dividable may need a little target slack to land on a day at all.
    let placeRoom = room
    if (!item.dividable && item.remainingMinutes > room) {
      const hardRoom = hard - already
      // Only pull forward when this is the only way to place before exam and
      // it still fits the day's leftover budget / hard cap.
      const laterMass = remainingWeightMass(
        plan,
        item.subjectId,
        item.lastStudyDate,
        // next study day after today
        studyDayList.find((d) => d > day) ?? '9999-99-99',
        studyDayList,
        useCurves
      )
      if (laterMass <= 0 && item.remainingMinutes <= Math.min(remaining, hardRoom)) {
        placeRoom = item.remainingMinutes
      } else {
        noFitToday.add(item.subjectId)
        continue
      }
    }

    if (!placeResource(item, placeRoom, remaining)) {
      noFitToday.add(item.subjectId)
      continue
    }
  }

  return sessions
}

export type GenerateScheduleOptions = {
  mode?: 'rules' | 'ai'
  resourceOrders?: Record<string, string[]>
  priorityTweaks?: Record<string, number>
  clarifications?: string[]
  rationale?: string
  aiWarning?: string
  onProgress?: (progress: GenerateProgress) => void
}

function countSessions(days: ScheduleDay[]): number {
  return days.reduce((sum, d) => sum + d.sessions.length, 0)
}

/**
 * Rule-based schedule builder. Yields to the UI every few days so Generate
 * can show progress without freezing the tab.
 */
export async function generateSchedule(
  plan: Plan,
  options?: GenerateScheduleOptions
): Promise<GeneratedSchedule> {
  const onProgress = options?.onProgress
  const planCopy: Plan = {
    ...plan,
    dayAvailability: plan.dayAvailability ?? {},
    effortCurves: plan.effortCurves ?? [],
    subjects: plan.subjects.map((s) => ({
      ...s,
      resources: s.resources.map((r) => ({
        ...r,
        priority: options?.priorityTweaks?.[r.id] ?? r.priority
      }))
    }))
  }
  // Honour examTime (study ends 2h before; skip day if that is before wake).
  planCopy.effortCurves = syncEffortCurves(planCopy)

  onProgress?.({
    phase: 'scheduling',
    message: 'Building work list…',
    current: 0,
    total: 1
  })
  await yieldToUi()

  const useCurves = hasEffortCurves(planCopy.effortCurves)
  const items = buildWorkItems(planCopy, options?.resourceOrders)
  const { days, truncated: horizonTruncated } = studyDays(planCopy, items)
  const scheduleDays: ScheduleDay[] = []
  const clarifications = [...(options?.clarifications ?? [])]
  let sessionBudget = MAX_SCHEDULE_SESSIONS
  let sessionsCapped = false

  for (let i = 0; i < days.length; i++) {
    const day = days[i]
    const remaining = items.reduce((sum, it) => sum + it.remainingMinutes, 0)
    if (remaining <= 0) break

    if (i === 0 || i % 2 === 0 || i === days.length - 1) {
      onProgress?.({
        phase: 'scheduling',
        message: `Scheduling day ${i + 1} of ${days.length}…`,
        current: i + 1,
        total: days.length
      })
      await yieldToUi()
    }

    const sessions = allocateDay(day, items, planCopy, useCurves, days)
    if (sessions.length === 0) continue

    if (sessions.length > sessionBudget) {
      scheduleDays.push({
        date: day,
        sessions: sessions.slice(0, sessionBudget)
      })
      sessionsCapped = true
      sessionBudget = 0
      break
    }
    scheduleDays.push({ date: day, sessions })
    sessionBudget -= sessions.length
    if (sessionBudget <= 0) {
      sessionsCapped = true
      break
    }
  }

  onProgress?.({
    phase: 'packing',
    message: 'Packing leftover work…',
    current: days.length,
    total: days.length
  })
  await yieldToUi()

  // leftover minutes get packed onto last usable study day (exam−2h aware)
  const leftover = items
    .filter((i) => i.remainingMinutes > 0)
    .sort((a, b) => sampleFinalRank(a.title) - sampleFinalRank(b.title))
  for (const item of leftover) {
    if (sessionBudget <= 0) {
      sessionsCapped = true
      break
    }
    const targetDay =
      scheduleDays
        .filter((d) => parseDate(d.date) <= parseDate(item.lastStudyDate))
        .at(-1)?.date ?? item.lastStudyDate
    let day = scheduleDays.find((d) => d.date === targetDay)
    if (!day) {
      day = { date: targetDay, sessions: [] }
      scheduleDays.push(day)
      scheduleDays.sort((a, b) => a.date.localeCompare(b.date))
    }
    // One whole-resource overflow block — never chop into session-sized pieces.
    if (sessionBudget > 0) {
      day.sessions.push(
        makeSession({
          subjectId: item.subjectId,
          resourceId: item.resourceId,
          subjectName: item.subjectName,
          title: `${item.title} (overflow)`,
          minutes: item.remainingMinutes,
          url: item.url
        })
      )
      item.remainingMinutes = 0
      sessionBudget -= 1
    } else {
      sessionsCapped = true
    }
  }

  if (horizonTruncated) {
    clarifications.push(
      `Planning horizon capped at ${MAX_PLAN_HORIZON_DAYS} days from the start date.`
    )
  }
  if (sessionsCapped || countSessions(scheduleDays) >= MAX_SCHEDULE_SESSIONS) {
    clarifications.push(
      `Schedule capped at about ${MAX_SCHEDULE_SESSIONS} sessions to keep the app responsive.`
    )
  }

  onProgress?.({
    phase: 'done',
    message: 'Schedule ready',
    current: days.length,
    total: days.length
  })

  return {
    days: scheduleDays,
    generatedAt: new Date().toISOString(),
    mode: options?.mode ?? 'rules',
    clarifications: clarifications.length ? clarifications : undefined,
    rationale: options?.rationale,
    aiWarning: options?.aiWarning
  }
}
