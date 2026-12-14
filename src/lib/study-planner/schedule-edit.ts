import { createId, type GeneratedSchedule, type ScheduleDay, type ScheduleSession } from './types'

export type ResourceSplitPart = {
  date: string
  sessionId: string
  minutes: number
  done?: boolean
}

/** All sessions for a resource, ordered by date. */
export function collectResourceSplit(
  days: ScheduleDay[],
  resourceId: string
): ResourceSplitPart[] {
  const parts: ResourceSplitPart[] = []
  for (const day of days) {
    for (const session of day.sessions) {
      if (session.resourceId !== resourceId) continue
      parts.push({
        date: day.date,
        sessionId: session.id,
        minutes: session.minutes,
        done: session.done
      })
    }
  }
  return parts.sort((a, b) => a.date.localeCompare(b.date))
}

export function resourceSplitTotal(parts: readonly ResourceSplitPart[]): number {
  return parts.reduce((sum, part) => sum + part.minutes, 0)
}

/** Scale day minutes so they sum to `newTotal` (largest-remainder, keep zeros at 0). */
export function scaleSplitParts(
  parts: ResourceSplitPart[],
  newTotal: number
): ResourceSplitPart[] {
  const total = Math.max(0, Math.round(newTotal))
  if (parts.length === 0) return parts
  if (total <= 0) {
    return parts.map((part) => ({ ...part, minutes: 0 }))
  }

  const current = resourceSplitTotal(parts)
  if (current <= 0) {
    const base = Math.floor(total / parts.length)
    let rem = total - base * parts.length
    return parts.map((part) => {
      const extra = rem > 0 ? 1 : 0
      if (rem > 0) rem -= 1
      return { ...part, minutes: base + extra }
    })
  }

  const raw = parts.map((part) => (part.minutes / current) * total)
  const floored = raw.map((n) => Math.floor(n))
  let left = total - floored.reduce((s, n) => s + n, 0)
  const order = raw
    .map((n, i) => ({ i, frac: n - Math.floor(n) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i)
  const minutes = [...floored]
  for (const { i } of order) {
    if (left <= 0) break
    minutes[i] += 1
    left -= 1
  }
  return parts.map((part, i) => ({ ...part, minutes: minutes[i]! }))
}

function templateSession(
  days: ScheduleDay[],
  resourceId: string
): ScheduleSession | null {
  for (const day of days) {
    const found = day.sessions.find((s) => s.resourceId === resourceId)
    if (found) return found
  }
  return null
}

/**
 * Replace every session for `resourceId` with `parts` (one session per date with
 * minutes > 0). Preserves done flags / session ids when dates still exist.
 */
export function applyResourceSplit(
  schedule: GeneratedSchedule,
  resourceId: string,
  parts: readonly { date: string; minutes: number; sessionId?: string; done?: boolean }[]
): GeneratedSchedule {
  const template = templateSession(schedule.days, resourceId)
  if (!template) return schedule

  const byDate = new Map<string, ScheduleSession[]>()
  for (const day of schedule.days) {
    byDate.set(
      day.date,
      day.sessions.filter((s) => s.resourceId !== resourceId)
    )
  }

  for (const part of parts) {
    const minutes = Math.max(0, Math.round(part.minutes))
    if (minutes <= 0) continue
    const list = byDate.get(part.date) ?? []
    list.push({
      id: part.sessionId || createId('sess'),
      subjectId: template.subjectId,
      resourceId: template.resourceId,
      subjectName: template.subjectName,
      title: template.title,
      minutes,
      url: template.url,
      isReview: template.isReview,
      done: Boolean(part.done)
    })
    byDate.set(part.date, list)
  }

  const days: ScheduleDay[] = [...byDate.entries()]
    .map(([date, sessions]) => ({ date, sessions }))
    .filter((day) => day.sessions.length > 0)
    .sort((a, b) => a.date.localeCompare(b.date))

  return { ...schedule, days }
}

/** Update one session's minutes in place. */
export function updateSessionMinutes(
  schedule: GeneratedSchedule,
  sessionId: string,
  minutes: number
): GeneratedSchedule {
  const nextMinutes = Math.max(0, Math.round(minutes))
  const days = schedule.days.map((day) => ({
    ...day,
    sessions: day.sessions.map((session) =>
      session.id === sessionId ? { ...session, minutes: nextMinutes } : session
    )
  }))
  return { ...schedule, days }
}
