import type { ComponentProps } from 'react'
import { cn } from '../lib/utils.ts'

export function ComposerFrame({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="input-group"
      role="group"
      className={cn(
        'relative flex h-auto w-full min-w-0 flex-col items-stretch rounded-3xl border border-border bg-card shadow-sm transition-[color,box-shadow] duration-200 outline-none focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30',
        className,
      )}
      {...props}
    />
  )
}
