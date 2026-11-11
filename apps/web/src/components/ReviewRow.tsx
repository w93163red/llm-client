import { BookOpen } from 'lucide-react'
import type { ReviewLogEntry } from '../api/skill-review.ts'
import { reviewLine } from '../conversation/reviews.ts'
import { SkillLink } from '../state/skills-page.tsx'
import styles from './ReviewRow.module.css'

export function ReviewRow({ entry }: { entry: ReviewLogEntry }) {
  const { prefix, skills } = reviewLine(entry)
  return (
    <div className={styles['row']} data-testid="review-row" data-outcome={entry.outcome.kind}>
      <BookOpen aria-hidden />
      <span>
        {prefix}
        {skills.map((skill, index) => (
          <span key={skill}>
            {index > 0 && ', '}
            <SkillLink skill={skill} className={styles['skill']} />
          </span>
        ))}
      </span>
    </div>
  )
}

export function ReviewMarker({ text }: { text: string }) {
  return (
    <div className={styles['row']} data-testid="review-marker">
      <BookOpen aria-hidden />
      <span>{text}</span>
    </div>
  )
}
