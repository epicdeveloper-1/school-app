import {
  dayCapacityMinutes,
  effectiveDeadline as subjectEffectiveDeadline,
  hasEffortCurves,
  subjectDayStudyMinutes,
  subjectWeightOnDay
} from './effort'
import {
  SETTINGS_FALLBACKS,
  createId,
  type GeneratedSchedule,
  type Plan,
  type PlanSettings,
  type Resource,
  type ScheduleDay,
  type ScheduleSession,
  type Subject,
  type Weekday
} from './types'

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

function studyDays(plan: Plan, items: WorkItem[]): string[] {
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
  return days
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
  weightBySubject: Map<string, number> | null
): WorkItem | null {
  const eligible = items.filter((i) => {
    if (i.remainingMinutes <= 0) return false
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
  const block = Math.max(15, sessionMinutes)
  const sessions: ScheduleSession[] = []
  let used = 0
  let lastSubjectId: string | null = null
  const subjectMinutes: Record<string, number> = {}

  function cappedSubjectBudget(subjectId: string): number {
    const soft = subjectCapForDay(budget, subjectId, weightBySubject)
    const hard = examDayCapBySubject.get(subjectId)
    if (hard == null) return soft
    return Math.min(soft, hard)
  }

  const nearExamReview =
    items.some((i) => {
      const daysLeft = daysBetween(parseDate(day), parseDate(i.examDate))
      return daysLeft >= 0 && daysLeft <= safetyBuffer + 3
    }) && reviewPool.length > 0

  const reviewBudget = nearExamReview ? Math.min(Math.round(budget * 0.25), block * 2) : 0
  let reviewUsed = 0

  while (used < budget) {
    const remaining = budget - used
    if (remaining < 15) break

    if (reviewBudget > 0 && reviewUsed < reviewBudget && reviewPool.length > 0) {
      const reviewItem = reviewPool[reviewUsed % reviewPool.length]
      // Skip review for subjects with zero weight when curves are active.
      if (weightBySubject && (weightBySubject.get(reviewItem.subjectId) ?? 0) <= 0) {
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
        block,
        reviewBudget - reviewUsed,
        remaining,
        reviewRoom
      )
      sessions.push(
        makeSession({
          subjectId: reviewItem.subjectId,
          resourceId: reviewItem.resourceId,
          subjectName: reviewItem.subjectName,
          title: `Review: ${reviewItem.title}`,
          minutes: mins,
          url: reviewItem.url,
          isReview: true
        })
      )
      reviewUsed += mins
      used += mins
      lastSubjectId = reviewItem.subjectId
      subjectMinutes[reviewItem.subjectId] = reviewAlready + mins
      continue
    }

    const item = pickNextItem(items, day, lastSubjectId, weightBySubject)
    if (!item) break

    const subjectCap = cappedSubjectBudget(item.subjectId)
    const already = subjectMinutes[item.subjectId] ?? 0
    if (already >= subjectCap) {
      const alt = pickNextItem(
        items.filter((i) => i.subjectId !== item.subjectId),
        day,
        lastSubjectId,
        weightBySubject
      )
      if (!alt) {
        // allow overflow if nothing else — still honour exam−1h hard cap
        const hard = examDayCapBySubject.get(item.subjectId) ?? budget
        if (already >= hard) break
      } else {
        const altAlready = subjectMinutes[alt.subjectId] ?? 0
        const altCap = cappedSubjectBudget(alt.subjectId)
        const altRoom = altCap - altAlready
        if (altRoom < 15) {
          // Mark this subject as full for the loop by saturating its counter.
          subjectMinutes[item.subjectId] = subjectCap
          continue
        }
        const mins = Math.min(block, alt.remainingMinutes, remaining, altRoom)
        alt.remainingMinutes -= mins
        sessions.push(
          makeSession({
            subjectId: alt.subjectId,
            resourceId: alt.resourceId,
            subjectName: alt.subjectName,
            title: alt.title,
            minutes: mins,
            url: alt.url,
            isReview: false
          })
        )
        used += mins
        lastSubjectId = alt.subjectId
        subjectMinutes[alt.subjectId] = altAlready + mins
        if (alt.remainingMinutes <= 0) {
          reviewPool.push({ ...alt, remainingMinutes: 0, isReview: true })
        }
        continue
      }
    }

    const room = subjectCap - already
    if (room < 15) {
      subjectMinutes[item.subjectId] = subjectCap
      continue
    }
    const mins = Math.min(block, item.remainingMinutes, remaining, room)
    item.remainingMinutes -= mins
    sessions.push(
      makeSession({
        subjectId: item.subjectId,
        resourceId: item.resourceId,
        subjectName: item.subjectName,
        title: item.title,
        minutes: mins,
        url: item.url,
        isReview: false
      })
    )
    used += mins
    lastSubjectId = item.subjectId
    subjectMinutes[item.subjectId] = already + mins
    if (item.remainingMinutes <= 0) {
      reviewPool.push({ ...item, remainingMinutes: 0, isReview: true })
    }
  }

  return sessions
}

export function generateSchedule(
  plan: Plan,
  options?: {
    mode?: 'rules' | 'ai'
    resourceOrders?: Record<string, string[]>
    priorityTweaks?: Record<string, number>
    clarifications?: string[]
    rationale?: string
    aiWarning?: string
  }
): GeneratedSchedule {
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

  const useCurves = hasEffortCurves(planCopy.effortCurves)
  const items = buildWorkItems(planCopy, options?.resourceOrders)
  const days = studyDays(planCopy, items)
  const reviewPool: WorkItem[] = []
  const scheduleDays: ScheduleDay[] = []
  const sessionMinutes =
    planCopy.settings.sessionMinutes ?? SETTINGS_FALLBACKS.sessionMinutes
  const safetyBuffer =
    planCopy.settings.safetyBufferDays ?? SETTINGS_FALLBACKS.safetyBufferDays

  for (const day of days) {
    const remaining = items.reduce((sum, i) => sum + i.remainingMinutes, 0)
    if (remaining <= 0 && reviewPool.length === 0) break
    if (remaining <= 0) {
      // only review sessions on leftover near-exam days
      const hasNearExam = items.some((i) => {
        const daysLeft = daysBetween(parseDate(day), parseDate(i.examDate))
        return daysLeft >= 0 && daysLeft <= safetyBuffer + 3
      })
      if (!hasNearExam) continue
    }

    const sessions = allocateDay(day, items, planCopy, reviewPool, useCurves)
    if (sessions.length > 0) {
      scheduleDays.push({ date: day, sessions })
    }
  }

  // leftover minutes get packed onto last available day on/before the exam
  const leftover = items.filter((i) => i.remainingMinutes > 0)
  for (const item of leftover) {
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
    while (item.remainingMinutes > 0) {
      const mins = Math.min(sessionMinutes, item.remainingMinutes)
      item.remainingMinutes -= mins
      day.sessions.push(
        makeSession({
          subjectId: item.subjectId,
          resourceId: item.resourceId,
          subjectName: item.subjectName,
          title: `${item.title} (overflow)`,
          minutes: mins,
          url: item.url,
          isReview: false
        })
      )
    }
  }

  return {
    days: scheduleDays,
    generatedAt: new Date().toISOString(),
    mode: options?.mode ?? 'rules',
    clarifications: options?.clarifications,
    rationale: options?.rationale,
    aiWarning: options?.aiWarning
  }
}
