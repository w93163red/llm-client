import { useClock } from '../state/clock.ts'

interface LiveProps {
  readonly running: boolean
  readonly text: (now: number) => string | null
  readonly className?: string | undefined
}

function Ticking({ text, className }: Omit<LiveProps, 'running'>) {
  const shown = text(useClock())
  return shown === null || shown === '' ? null : <span className={className}>{shown}</span>
}

export function Live({ running, text, className }: LiveProps) {
  if (running) return <Ticking text={text} className={className} />
  const shown = text(0)
  return shown === null || shown === '' ? null : <span className={className}>{shown}</span>
}
