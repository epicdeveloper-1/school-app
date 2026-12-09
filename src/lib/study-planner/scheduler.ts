import {
  dayCapacityMinutes,
  effectiveDeadline as subjectEffectiveDeadline,
  hasEffortCurves,
  subjectDayStudyMinutes,
  subjectWeightOnDay
} from './effort'
import {
  MAX_PLAN_HORIZON_DAYS,
  MAX_SCHEDULE_SESSIONS,
  SETTINGS_FALLBACKS,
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

function daysBetween(a: Date, b: Date): number {
  const ms = parseDate(formatDate(b)).getTime() - parseDate(formatDate(a)).getTime()
  return Math.round(ms / 86400000)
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
  effectiveDeadline: string
  isReview: boolean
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
        effectiveDeadline: deadline,
        isReview: false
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

/** Place a chunk when it finishes the resource or is large enough to matter. */
function canPlaceMinutes(mins: number, remainingOnItem: number): boolean {
  if (mins <= 0) return false
  if (mins === remainingOnItem) return true
  return mins >= 15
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

function urgencyScore(item: WorkItem, day: string): number {
  const remainingDays = Math.max(1, daysBetween(parseDate(day), parseDate(item.effectiveDeadline)) + 1)
  // Rank 1 is highest; invert so lower numbers get more urgency.
  const priorityBoost = (6 - item.priority) / 3
  return (item.remainingMinutes / remainingDays) * priorityBoost
}

function pickNextItem(
  items: WorkItem[],
  day: string,
  lastSubjectId: string | null,
  weightBySubject: Map<string, number> | null,
  excludeSubjects?: Set<string>
): WorkItem | null {
  // One active resource per subject — finish it before starting the next.
  const eligible = activeResourceHeads(items).filter((i) => {
    if (excludeSubjects?.has(i.subjectId)) return false
    // Eligible through exam day; exam−1h caps minutes inside allocateDay.
    if (parseDate(i.examDate) < parseDate(day)) return false
    if (weightBySubject) {
      const w = weightBySubject.get(i.subjectId) ?? 0
      if (w <= 0) return false
    }
    return true
  })
  if (eligible.length === 0) return null

  eligible.sort((a, b) => {
    if (weightBySubject) {
      const wa = weightBySubject.get(a.subjectId) ?? 0
      const ub = urgencyScore(b, day)
      const ua = urgencyScore(a, day)
      const wb = weightBySubject.get(b.subjectId) ?? 0
      const sa = ua * wa
      const sb = ub * wb
      if (Math.abs(sb - sa) > 0.5) return sb - sa
    } else {
      const ua = urgencyScore(a, day)
      const ub = urgencyScore(b, day)
      if (Math.abs(ub - ua) > 0.5) return ub - ua
    }
    if (a.subjectId !== b.subjectId) {
      if (lastSubjectId && a.subjectId === lastSubjectId) return 1
      if (lastSubjectId && b.subjectId === lastSubjectId) return -1
    }
    return a.effectiveDeadline.localeCompare(b.effectiveDeadline)
  })

  return eligible[0]
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

function subjectCapForDay(
  budget: number,
  subjectId: string,
  weightBySubject: Map<string, number> | null
): number {
  if (!weightBySubject) {
    return Math.round(budget * 0.65)
  }
  const weight = weightBySubject.get(subjectId) ?? 0
  let total = 0
  for (const w of weightBySubject.values()) total += w
  if (total <= 0 || weight <= 0) return 0
  // Soft proportional cap; leave a little headroom so packing still works.
  return Math.max(15, Math.round(budget * (weight / total) * 1.15))
}

function allocateDay(
  day: string,
  items: WorkItem[],
  plan: Plan,
  reviewPool: WorkItem[],
  useCurves: boolean
): ScheduleSession[] {
  const restWd = isRestWeekday(parseDate(day), plan.settings.restWeekdays ?? [])
  const budget = dayCapacityMinutes(
    day,
    plan.settings,
    plan.dayAvailability,
    restWd
  )
  if (budget <= 0) return []

  const weightBySubject: Map<string, number> | null = useCurves
    ? new Map(
        plan.subjects.map((s) => [
          s.id,
          subjectWeightOnDay(plan.effortCurves ?? [], s.id, day, s.examDate)
        ])
      )
    : null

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

  const sessionMinutes =
    plan.settings.sessionMinutes ?? SETTINGS_FALLBACKS.sessionMinutes
  const safetyBuffer =
    plan.settings.safetyBufferDays ?? SETTINGS_FALLBACKS.safetyBufferDays
  const reviewBlock = Math.max(15, sessionMinutes)
  const sessions: ScheduleSession[] = []
  let used = 0
  let lastSubjectId: string | null = null
  const subjectMinutes: Record<string, number> = {}
  /** Subjects that already hit the hard exam-day cap — never re-pick. */
  const hardFull = new Set<string>()
  /** Subjects that cannot fit their next whole-resource chunk today. */
  const noFitToday = new Set<string>()

  function cappedSubjectBudget(subjectId: string): number {
    const soft = subjectCapForDay(budget, subjectId, weightBySubject)
    const hard = examDayCapBySubject.get(subjectId)
    if (hard == null) return soft
    return Math.min(soft, hard)
  }

  function placeSession(item: WorkItem, mins: number, isReview: boolean) {
    if (!isReview) item.remainingMinutes -= mins
    sessions.push(
      makeSession({
        subjectId: item.subjectId,
        resourceId: item.resourceId,
        subjectName: item.subjectName,
        title: isReview ? `Review: ${item.title}` : item.title,
        minutes: mins,
        url: item.url,
        isReview
      })
    )
    used += mins
    lastSubjectId = item.subjectId
    subjectMinutes[item.subjectId] = (subjectMinutes[item.subjectId] ?? 0) + mins
    if (!isReview && item.remainingMinutes <= 0) {
      reviewPool.push({ ...item, remainingMinutes: 0, isReview: true })
    }
  }

  /** Schedule as much of one whole resource as fits — never chop by session size. */
  function placeWholeResource(item: WorkItem, room: number, dayRemaining: number): boolean {
    const mins = Math.min(item.remainingMinutes, dayRemaining, room)
    if (!canPlaceMinutes(mins, item.remainingMinutes)) return false
    placeSession(item, mins, false)
    return true
  }

  const nearExamReview =
    items.some((i) => {
      const daysLeft = daysBetween(parseDate(day), parseDate(i.examDate))
      return daysLeft >= 0 && daysLeft <= safetyBuffer + 3
    }) && reviewPool.length > 0

  const reviewBudget = nearExamReview
    ? Math.min(Math.round(budget * 0.25), reviewBlock * 2)
    : 0
  let reviewUsed = 0
  // Belt-and-suspenders: never spin forever even if caps misbehave.
  const maxIters = Math.max(64, Math.ceil(budget / 15) * 4 + 16)
  let iters = 0
  const excludeToday = () => {
    const set = new Set(hardFull)
    for (const id of noFitToday) set.add(id)
    return set
  }

  while (used < budget && iters++ < maxIters) {
    const remaining = budget - used
    if (remaining <= 0) break

    if (reviewBudget > 0 && reviewUsed < reviewBudget && reviewPool.length > 0) {
      const reviewItem = reviewPool[reviewUsed % reviewPool.length]
      // Skip review for subjects with zero weight when curves are active.
      if (weightBySubject && (weightBySubject.get(reviewItem.subjectId) ?? 0) <= 0) {
        reviewUsed = reviewBudget
        continue
      }
      if (hardFull.has(reviewItem.subjectId)) {
        reviewUsed = reviewBudget
        continue
      }
      const reviewAlready = subjectMinutes[reviewItem.subjectId] ?? 0
      const reviewCap = cappedSubjectBudget(reviewItem.subjectId)
      const reviewRoom = reviewCap - reviewAlready
      if (reviewRoom < 15) {
        reviewUsed = reviewBudget
        continue
      }
      const mins = Math.min(
        reviewBlock,
        reviewBudget - reviewUsed,
        remaining,
        reviewRoom
      )
      if (mins < 15) {
        reviewUsed = reviewBudget
        continue
      }
      placeSession(reviewItem, mins, true)
      reviewUsed += mins
      continue
    }

    const item = pickNextItem(items, day, lastSubjectId, weightBySubject, excludeToday())
    if (!item) break

    const subjectCap = cappedSubjectBudget(item.subjectId)
    const already = subjectMinutes[item.subjectId] ?? 0
    const hard = examDayCapBySubject.get(item.subjectId) ?? budget

    if (already >= subjectCap) {
      const alt = pickNextItem(
        items.filter((i) => i.subjectId !== item.subjectId),
        day,
        lastSubjectId,
        weightBySubject,
        excludeToday()
      )
      if (alt) {
        const altAlready = subjectMinutes[alt.subjectId] ?? 0
        const altCap = cappedSubjectBudget(alt.subjectId)
        const altRoom = altCap - altAlready
        if (placeWholeResource(alt, altRoom, remaining)) continue
      }
      // Soft-capped with no soft-room alt: overflow to hard exam-day cap.
      const hardRoom = hard - already
      if (!placeWholeResource(item, hardRoom, remaining)) {
        hardFull.add(item.subjectId)
      }
      continue
    }

    const room = subjectCap - already
    if (!placeWholeResource(item, room, remaining)) {
      // Soft room too small — try hard exam-day overflow, else skip subject today.
      const hardRoom = hard - already
      if (hardRoom > room && placeWholeResource(item, hardRoom, remaining)) {
        continue
      }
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
  const reviewPool: WorkItem[] = []
  const scheduleDays: ScheduleDay[] = []
  const safetyBuffer =
    planCopy.settings.safetyBufferDays ?? SETTINGS_FALLBACKS.safetyBufferDays
  const clarifications = [...(options?.clarifications ?? [])]
  let sessionBudget = MAX_SCHEDULE_SESSIONS
  let sessionsCapped = false

  for (let i = 0; i < days.length; i++) {
    const day = days[i]
    const remaining = items.reduce((sum, it) => sum + it.remainingMinutes, 0)
    if (remaining <= 0 && reviewPool.length === 0) break
    if (remaining <= 0) {
      // only review sessions on leftover near-exam days
      const hasNearExam = items.some((it) => {
        const daysLeft = daysBetween(parseDate(day), parseDate(it.examDate))
        return daysLeft >= 0 && daysLeft <= safetyBuffer + 3
      })
      if (!hasNearExam) continue
    }

    if (i === 0 || i % 2 === 0 || i === days.length - 1) {
      onProgress?.({
        phase: 'scheduling',
        message: `Scheduling day ${i + 1} of ${days.length}…`,
        current: i + 1,
        total: days.length
      })
      await yieldToUi()
    }

    const sessions = allocateDay(day, items, planCopy, reviewPool, useCurves)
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

  // leftover minutes get packed onto last available day on/before the exam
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
        .filter((d) => parseDate(d.date) <= parseDate(item.examDate))
        .at(-1)?.date ?? item.examDate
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
          url: item.url,
          isReview: false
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
