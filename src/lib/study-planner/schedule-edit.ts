import {
  createId,
  type GeneratedSchedule,
  type Resource,
  type ScheduleDay,
  type ScheduleSession,
  type SubResource
} from './types'

export type ResourceSplitPart = {
  date: string
  sessionId: string
  minutes: number
  /** Preserved across split edits (important for sub-resource session titles). */
  title?: string
  done?: boolean
  subResourceId?: string
}

/** Day bucket for a resource split (unique dates, minutes summed). */
export type ResourceSplitDay = {
  date: string
  minutes: number
  /** Session ids currently on this date for the resource. */
  sessionIds: string[]
}

/** Sub-resource → day assignment for split settings. */
export type SubResourceDayAssignment = {
  subId: string
  date: string | null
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
        title: session.title,
        done: session.done,
        ...(session.subResourceId
          ? { subResourceId: session.subResourceId }
          : {})
      })
    }
  }
  return parts.sort((a, b) => a.date.localeCompare(b.date))
}

/** Unique split days for a resource (minutes summed per date). */
export function collectResourceSplitDays(
  days: ScheduleDay[],
  resourceId: string
): ResourceSplitDay[] {
  const byDate = new Map<string, ResourceSplitDay>()
  for (const part of collectResourceSplit(days, resourceId)) {
    const existing = byDate.get(part.date)
    if (existing) {
      existing.minutes += part.minutes
      existing.sessionIds.push(part.sessionId)
    } else {
      byDate.set(part.date, {
        date: part.date,
        minutes: part.minutes,
        sessionIds: [part.sessionId]
      })
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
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
 * Match a scheduled session to a sub-resource (id preferred, then title).
 */
export function matchSessionToSubResource(
  session: Pick<ScheduleSession, 'title' | 'subResourceId'>,
  subs: readonly SubResource[]
): SubResource | undefined {
  if (session.subResourceId) {
    const byId = subs.find((sub) => sub.id === session.subResourceId)
    if (byId) return byId
  }
  const title = session.title.trim().toLowerCase()
  if (!title) return undefined
  return subs.find((sub) => sub.title.trim().toLowerCase() === title)
}

/**
 * Infer which split day each sub-resource is on from existing sessions.
 * Exclusive: first matching session wins when a sub appears on multiple days.
 *
 * Parent-only sessions (resource title, no sub match) count as holding every
 * still-unassigned sub on that day — so day-split checkboxes start correct and
 * moving Quiz 1 to Sunday leaves Quiz 2–5 on Monday instead of dropping them.
 */
export function collectSubResourceDayAssignments(
  days: ScheduleDay[],
  resourceId: string,
  subs: readonly SubResource[]
): SubResourceDayAssignment[] {
  const assigned = new Map<string, string>()
  const parentDates: string[] = []
  for (const day of days) {
    for (const session of day.sessions) {
      if (session.resourceId !== resourceId) continue
      const sub = matchSessionToSubResource(session, subs)
      if (sub) {
        if (!assigned.has(sub.id)) assigned.set(sub.id, day.date)
        continue
      }
      // Undifferentiated parent block for this resource.
      if (!parentDates.includes(day.date)) parentDates.push(day.date)
    }
  }
  const fallbackDate = parentDates[0] ?? null
  return subs.map((sub) => ({
    subId: sub.id,
    date: assigned.get(sub.id) ?? fallbackDate
  }))
}

function subMinutes(sub: SubResource): number {
  if (typeof sub.hours !== 'number' || !Number.isFinite(sub.hours) || sub.hours <= 0) {
    return 0
  }
  return Math.round(sub.hours * 60)
}

/**
 * Rewrite schedule sessions for a resource from sub → day assignments.
 * One session per assigned sub; day minutes follow sub hours.
 * Preserves done / session ids when the same sub stays on the same date.
 */
export function applySubResourceDaySplit(
  schedule: GeneratedSchedule,
  resource: Resource,
  assignments: readonly SubResourceDayAssignment[]
): GeneratedSchedule {
  const resourceId = resource.id
  const subs = resource.subResources ?? []
  const subById = new Map(subs.map((sub) => [sub.id, sub]))
  const template = templateSession(schedule.days, resourceId)
  if (!template) return schedule

  const prevBySubDate = new Map<string, ScheduleSession>()
  for (const day of schedule.days) {
    for (const session of day.sessions) {
      if (session.resourceId !== resourceId) continue
      const sub = matchSessionToSubResource(session, subs)
      if (!sub) continue
      prevBySubDate.set(`${sub.id}:${day.date}`, session)
    }
  }

  const byDate = new Map<string, ScheduleSession[]>()
  for (const day of schedule.days) {
    byDate.set(
      day.date,
      day.sessions.filter((s) => s.resourceId !== resourceId)
    )
  }

  const url = resource.url ?? template.url
  const isReview = template.isReview

  for (const assignment of assignments) {
    const date = assignment.date?.trim()
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    const sub = subById.get(assignment.subId)
    if (!sub) continue
    const minutes = subMinutes(sub)
    if (minutes <= 0) continue
    const prev = prevBySubDate.get(`${sub.id}:${date}`)
    const list = byDate.get(date) ?? []
    list.push({
      id: prev?.id || createId('sess'),
      subjectId: template.subjectId,
      resourceId,
      subjectName: template.subjectName,
      title: sub.title.trim() || resource.title,
      minutes,
      ...(url ? { url } : {}),
      ...(isReview ? { isReview: true } : {}),
      done: Boolean(prev?.done),
      subResourceId: sub.id
    })
    byDate.set(date, list)
  }

  const days: ScheduleDay[] = [...byDate.entries()]
    .map(([date, sessions]) => ({ date, sessions }))
    .filter((day) => day.sessions.length > 0)
    .sort((a, b) => a.date.localeCompare(b.date))

  return { ...schedule, days }
}

/**
 * Replace every session for `resourceId` with `parts` (one session per date with
 * minutes > 0). Preserves done flags / session ids when dates still exist.
 */
export function applyResourceSplit(
  schedule: GeneratedSchedule,
  resourceId: string,
  parts: readonly {
    date: string
    minutes: number
    sessionId?: string
    title?: string
    done?: boolean
    subResourceId?: string
  }[]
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
    const next: ScheduleSession = {
      id: part.sessionId || createId('sess'),
      subjectId: template.subjectId,
      resourceId: template.resourceId,
      subjectName: template.subjectName,
      title: part.title?.trim() || template.title,
      minutes,
      url: template.url,
      isReview: template.isReview,
      done: Boolean(part.done)
    }
    if (part.subResourceId) next.subResourceId = part.subResourceId
    list.push(next)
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

export type ScheduledResourceTextPatch = {
  title?: string
  url?: string | null
}

/**
 * Patch title/url on sessions for a resource.
 * When `subs` is provided, title changes skip real sub-resource chunks so
 * parent renames do not overwrite Quiz 1 / Quiz 2 session titles.
 */
export function updateScheduledResourceText(
  schedule: GeneratedSchedule,
  resourceId: string,
  patch: ScheduledResourceTextPatch,
  subs?: readonly SubResource[]
): GeneratedSchedule {
  const days = schedule.days.map((day) => ({
    ...day,
    sessions: day.sessions.map((session) => {
      if (session.resourceId !== resourceId) return session
      const next: ScheduleSession = { ...session }
      if (patch.title !== undefined) {
        const isSubChunk =
          Boolean(subs?.length) &&
          Boolean(matchSessionToSubResource(session, subs ?? []))
        if (!isSubChunk) next.title = patch.title
      }
      if (patch.url !== undefined) {
        const trimmed = patch.url?.trim() ?? ''
        if (trimmed) next.url = trimmed
        else delete next.url
      }
      return next
    })
  }))
  return { ...schedule, days }
}

/** Patch title on a single session (sub-resource chunks keep distinct titles). */
export function updateSessionTitle(
  schedule: GeneratedSchedule,
  sessionId: string,
  title: string
): GeneratedSchedule {
  const days = schedule.days.map((day) => ({
    ...day,
    sessions: day.sessions.map((session) =>
      session.id === sessionId ? { ...session, title } : session
    )
  }))
  return { ...schedule, days }
}
