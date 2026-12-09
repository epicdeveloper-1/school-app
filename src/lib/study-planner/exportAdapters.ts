import { dayWindow } from './effort'
import type { GeneratedSchedule, Plan } from './types'

/** Thin export layer — school-app connectors can plug in here later. */

export function toMarkdown(plan: Plan, schedule: GeneratedSchedule): string {
  const lines: string[] = [
    `# ${plan.name}`,
    '',
    `Generated: ${new Date(schedule.generatedAt).toLocaleString()} (${schedule.mode})`,
    ''
  ]

  if (schedule.rationale) {
    lines.push(`> ${schedule.rationale}`, '')
  }

  if (schedule.clarifications?.length) {
    lines.push('## Clarifications to consider', '')
    for (const q of schedule.clarifications) {
      lines.push(`- ${q}`)
    }
    lines.push('')
  }

  lines.push('## Schedule', '')

  for (const day of schedule.days) {
    const total = day.sessions.reduce((s, x) => s + x.minutes, 0)
    lines.push(`### ${day.date} (${Math.round(total / 60 * 10) / 10}h)`, '')
    for (const session of day.sessions) {
      const link = session.url ? ` — ${session.url}` : ''
      const review = session.isReview ? ' _(review)_' : ''
      const mark = session.done ? 'x' : ' '
      lines.push(
        `- [${mark}] **${session.subjectName}**: ${session.title}${review} — ${session.minutes} min${link}`
      )
    }
    lines.push('')
  }

  return lines.join('\n')
}

function icsEscape(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')
}

function toIcsDate(date: string, minutesFromMidnight: number): string {
  const [y, m, d] = date.split('-')
  const hh = String(Math.floor(minutesFromMidnight / 60)).padStart(2, '0')
  const mm = String(minutesFromMidnight % 60).padStart(2, '0')
  return `${y}${m}${d}T${hh}${mm}00`
}

export function toIcs(plan: Plan, schedule: GeneratedSchedule, dayStartHour = 9): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Study Planner//EN',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${icsEscape(plan.name)}`
  ]

  for (const day of schedule.days) {
    const window = dayWindow(day.date, plan.settings, plan.dayAvailability)
    let cursor = window?.fromMins ?? dayStartHour * 60
    for (const session of day.sessions) {
      const start = toIcsDate(day.date, cursor)
      const end = toIcsDate(day.date, cursor + session.minutes)
      const uid = `${day.date}-${session.resourceId}-${cursor}@study-planner`
      const summary = `${session.subjectName}: ${session.title}`
      const desc = [
        session.isReview ? 'Review session' : 'Study session',
        session.url ? `Link: ${session.url}` : ''
      ]
        .filter(Boolean)
        .join('\\n')

      lines.push(
        'BEGIN:VEVENT',
        `UID:${uid}`,
        `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`,
        `DTSTART:${start}`,
        `DTEND:${end}`,
        `SUMMARY:${icsEscape(summary)}`,
        `DESCRIPTION:${icsEscape(desc)}`,
        'END:VEVENT'
      )
      cursor += session.minutes + 10
    }
  }

  lines.push('END:VCALENDAR')
  return lines.join('\r\n')
}

/** Placeholder for a future school-app payload. */
export function toSchoolAppPayload(plan: Plan, schedule: GeneratedSchedule): object {
  return {
    version: 1,
    planId: plan.id,
    planName: plan.name,
    generatedAt: schedule.generatedAt,
    days: schedule.days.map((d) => ({
      date: d.date,
      sessions: d.sessions.map((s) => ({
        subject: s.subjectName,
        title: s.title,
        minutes: s.minutes,
        url: s.url ?? null,
        review: Boolean(s.isReview)
      }))
    }))
  }
}
