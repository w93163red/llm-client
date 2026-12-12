import type { DotKind } from '../sessions/dots.ts'
import { cn } from '../lib/utils.ts'

const LABELS: Record<DotKind, string> = {
  ongoing: 'Running',
  warn: 'Needs you',
  error: 'Failed',
  done: 'Finished, not opened yet',
  idle: 'Idle',
}

const COLORS: Record<Exclude<DotKind, 'ongoing'>, string> = {
  done: 'before:bg-(--success)',
  warn: 'before:bg-(--warn)',
  error: 'before:bg-(--error)',
  idle: 'before:bg-(--idle)',
}

export function StateDot({ kind }: { kind: DotKind }) {
  return (
    <span
      className={cn(
        'relative inline-grid size-2.5 flex-none place-items-center [corner-shape:round]',
        kind === 'ongoing'
          ? 'after:absolute after:-top-0.5 after:-left-0.5 after:size-3.5 after:animate-(--running-spin) after:rounded-full after:border-2 after:border-[color-mix(in_srgb,var(--business)_25%,transparent)] after:border-t-(--business) after:[corner-shape:round]'
          : cn('before:size-1.5 before:rounded-full before:[corner-shape:round]', COLORS[kind]),
      )}
      role="img"
      aria-label={LABELS[kind]}
    />
  )
}
