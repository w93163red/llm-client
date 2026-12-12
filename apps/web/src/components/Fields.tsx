import type { ButtonProps, InputProps, SelectProps } from '@mishu/plugin-client'
import { cn } from '../lib/utils.ts'
import { Button as UiButton } from './ui/button.tsx'
import { Input as UiInput } from './ui/input.tsx'

export function Button({ tone = 'default', className, ...rest }: ButtonProps) {
  return (
    <UiButton
      variant={tone === 'primary' ? 'default' : 'outline'}
      size="sm"
      className={cn('rounded-(--r-sm) px-2.5 text-xs font-medium', tone === 'danger' && 'text-destructive hover:text-destructive', className)}
      {...rest}
    />
  )
}

export function Input({ className, ...rest }: InputProps) {
  return <UiInput className={cn('w-auto rounded-(--r-md) text-[13px]/5 md:text-[13px]/5', className)} {...rest} />
}

export function Select({ className, ...rest }: SelectProps) {
  return (
    <select
      className={cn(
        'h-8 min-w-0 rounded-(--r-md) border border-transparent bg-input/50 px-2.5 text-[13px]/5 text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 disabled:opacity-50 dark:bg-input/30',
        className,
      )}
      {...rest}
    />
  )
}
