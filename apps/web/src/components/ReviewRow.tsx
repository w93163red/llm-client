import { BookOpen } from 'lucide-react'
import type { ReviewLogEntry } from '../api/skill-review.ts'
import { reviewLine } from '../conversation/reviews.ts'
import { SkillLink } from '../state/skills-page.tsx'
import { traceIcon, TraceLine } from './ui/trace.tsx'

const SKILL = 'font-mono text-[11.5px] text-(--link) no-underline hover:underline'

export function ReviewRow({ entry }: { entry: ReviewLogEntry }) {
  const { prefix, skills } = reviewLine(entry)
  return (
    <TraceLine className="my-3 w-full text-xs text-muted-foreground/80" data-testid="review-row" data-outcome={entry.outcome.kind}>
      <BookOpen data-slot="trace-icon" className={traceIcon()} />
      <span className="min-w-0">
        {prefix}
        {skills.map((skill, index) => (
          <span key={skill}>
            {index > 0 && ', '}
            <SkillLink skill={skill} className={SKILL} />
          </span>
        ))}
      </span>
    </TraceLine>
  )
}

export function ReviewMarker({ text }: { text: string }) {
  return (
    <TraceLine className="my-3 w-full text-xs text-muted-foreground/80" data-testid="review-marker">
      <BookOpen data-slot="trace-icon" className={traceIcon()} />
      <span className="min-w-0">{text}</span>
    </TraceLine>
  )
}
