export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6

/** Per-day study window override. Times are `HH:mm` 24h. */
export interface DayAvailability {
  /** Earliest study start that day. null/omit = use defaultDayStart. */
  availableFrom?: string | null
  /** Latest study end that day. null/omit = use defaultDayEnd. */
  availableUntil?: string | null
  /** Explicit rest / no study (overrides window). */
  rest?: boolean
  /**
   * Free study minutes inside the window after subtracting buffered calendar
   * events. When set, capacity uses this instead of until−from.
   */
  freeMinutes?: number | null
  /** `manual` = user edited in Balancer; Generate won't overwrite. */
  source?: 'manual' | 'calendar'
}

/** Relative effort at a date. Weight 0 = no study for that subject that day. */
export interface EffortKeyframe {
  date: string
  weight: number
}

export interface SubjectEffortCurve {
  subjectId: string
  keyframes: EffortKeyframe[]
}

export interface PlanSettings {
  /** Cap study minutes/day. null = use full day window (balancer / calendar). */
  dailyHours: number | null
  /** Session block length. null = soft fallback at generate time. */
  sessionMinutes: number | null
  restWeekdays: Weekday[]
  /** Days before exam to finish content. null = no buffer. */
  safetyBufferDays: number | null
  completeBy: string | null
  startDate: string | null
  /** Default study window start `HH:mm` (used when a day has no override). */
  defaultDayStart: string | null
  /** Default study window end `HH:mm`. */
  defaultDayEnd: string | null
}

/** Timed piece under a resource; parent hours roll up from these. */
export interface SubResource {
  id: string
  title: string
  hours?: number
}

export interface Resource {
  id: string
  title: string
  url?: string
  hours?: number
  priority?: number
  /**
   * When true, Generate may split across days. With sub-resources, splits are
   * whole sub-resources; otherwise 15m chunks.
   */
  dividable?: boolean
  /** Optional pieces; total hours is their sum. */
  subResources?: SubResource[]
}

/** Sum of sub-resource hours; undefined when none have time. */
export function subResourceHoursSum(
  subs: SubResource[] | undefined
): number | undefined {
  if (!subs || subs.length === 0) return undefined
  let sum = 0
  let any = false
  for (const sub of subs) {
    if (typeof sub.hours === 'number' && Number.isFinite(sub.hours) && sub.hours > 0) {
      sum += sub.hours
      any = true
    }
  }
  return any ? sum : undefined
}

/** Keep `hours` in sync when sub-resources are present. */
export function withSubResourceHoursRollup(resource: Resource): Resource {
  const subs = resource.subResources
  if (!subs || subs.length === 0) {
    if (resource.subResources === undefined) return resource
    const next = { ...resource }
    delete next.subResources
    return next
  }
  const hours = subResourceHoursSum(subs)
  const next: Resource = { ...resource, subResources: subs }
  if (hours == null) delete next.hours
  else next.hours = hours
  return next
}

/** Reference links (textbook, syllabus, drive folder) — not scheduled. */
export interface MiscResource {
  id: string
  title: string
  url: string
}

export interface Subject {
  id: string
  name: string
  /** Box-tag id — drives the colour used wherever this course name appears. */
  tagId?: string | null
  examDate: string
  /** Exam start `HH:mm`. Study on exam day stops 2h before this. */
  examTime?: string | null
  resources: Resource[]
  miscResources: MiscResource[]
}

export interface ScheduleSession {
  /** Stable id for board linking / completion (assigned at generate or migrate). */
  id: string
  subjectId: string
  resourceId: string
  subjectName: string
  title: string
  minutes: number
  url?: string
  isReview?: boolean
  /** Shared with weekly board when showOnBoard is on. */
  done?: boolean
  /** When set, this session is one sub-resource chunk (stable across renames). */
  subResourceId?: string
}

export interface ScheduleDay {
  date: string
  sessions: ScheduleSession[]
}

export interface GeneratedSchedule {
  days: ScheduleDay[]
  generatedAt: string
  mode: 'rules' | 'ai'
  clarifications?: string[]
  rationale?: string
  aiWarning?: string
}

/**
 * Board-style nested checklist under a scheduled resource.
 * Kept on the Plan (not on Resource) so the resource list stays unchanged,
 * but keyed by Resource.id so regenerating sessions does not wipe them.
 */
export type ResourceSubBox = {
  id: string
  text: string
  done: boolean
  estimateMinutes?: number
}

export interface Plan {
  id: string
  name: string
  settings: PlanSettings
  subjects: Subject[]
  /** date → clock window / rest override */
  dayAvailability: Record<string, DayAvailability>
  /** Editable relative-effort curves (input to the scheduler). */
  effortCurves: SubjectEffortCurve[]
  generatedSchedule?: GeneratedSchedule | null
  /**
   * When true, every session in generatedSchedule appears as a linked box on
   * the weekly strategy board. Toggle off to remove without deleting the plan.
   */
  showOnBoard?: boolean
  /**
   * Nested board sub-boxes keyed by Resource.id. Survives Generate.
   * Not part of the resource list UI.
   */
  resourceSubboxes?: Record<string, ResourceSubBox[]>
  createdAt: string
  updatedAt: string
}

export interface PlanSummary {
  id: string
  name: string
  updatedAt: string
  subjectCount: number
  examSoonest: string | null
}

export interface GenerateResult {
  schedule: GeneratedSchedule
  clarifications?: string[]
  /** Plan after calendar day-availability fill (persist alongside schedule). */
  plan?: Plan
}

/** Progress events while Generate is running (shown in the planner status bar). */
export type GenerateProgress = {
  phase: 'calendar' | 'scheduling' | 'packing' | 'saving' | 'done'
  message: string
  current?: number
  total?: number
}

/** Hard cap on planning horizon so Generate cannot walk years of days. */
export const MAX_PLAN_HORIZON_DAYS = 400
/** Soft cap on session count; leftovers beyond this are collapsed. */
export const MAX_SCHEDULE_SESSIONS = 5000

/** Soft fallbacks used only when generating — not pre-filled in the UI. */
export const SETTINGS_FALLBACKS = {
  sessionMinutes: 50,
  safetyBufferDays: 0,
  defaultDayStart: '13:30',
  defaultDayEnd: '22:30'
} as const

/** New plans start with everything blank so Generate leans on balancer + priority. */
export const DEFAULT_SETTINGS: PlanSettings = {
  dailyHours: null,
  sessionMinutes: null,
  restWeekdays: [],
  safetyBufferDays: null,
  completeBy: null,
  startDate: null,
  defaultDayStart: null,
  defaultDayEnd: null
}

export function createId(prefix = 'id'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}
