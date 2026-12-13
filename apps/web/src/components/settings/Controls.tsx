import { Puzzle } from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { cn } from '../../lib/utils.ts'
import { Input } from '../Fields.tsx'
import { Alert } from '../ui/alert.tsx'
import { Card } from '../ui/card.tsx'
import { Field, FieldContent, FieldDescription, FieldTitle } from '../ui/field.tsx'
import { Switch as UiSwitch } from '../ui/switch.tsx'
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group.tsx'

const CODE = '[&_code]:rounded-(--r-xs) [&_code]:bg-muted [&_code]:px-1 [&_code]:py-px [&_code]:font-mono [&_code]:text-[11px]/none [&_code]:text-muted-foreground'

export const MONO_PATH = 'font-mono text-xs/[18px] text-muted-foreground [overflow-wrap:anywhere]'

export function Switch({ checked, label, onChange, disabled = false, title, size = 'default' }: { checked: boolean; label: string; onChange: (next: boolean) => void; disabled?: boolean; title?: string | undefined; size?: 'sm' | 'default' }) {
  return (
    <UiSwitch
      nativeButton
      render={<button type="button" />}
      size={size}
      checked={checked}
      disabled={disabled}
      aria-label={label}
      title={title}
      onCheckedChange={onChange}
    />
  )
}

export interface Choice<T extends string> {
  readonly value: T
  readonly label: string
  readonly disabled?: boolean
}

export function Segmented<T extends string>({ label, value, choices, onChange }: { label: string; value: T; choices: readonly Choice<T>[]; onChange: (next: T) => void }) {
  return (
    <ToggleGroup
      role="radiogroup"
      aria-label={label}
      value={[value]}
      spacing={0.5}
      className="flex-none rounded-(--r-md) bg-muted p-1"
      onValueChange={(next) => {
        const picked = choices.find((choice) => next.includes(choice.value) && choice.value !== value)
        if (picked !== undefined) onChange(picked.value)
      }}
    >
      {choices.map((choice) => (
        <ToggleGroupItem
          key={choice.value}
          value={choice.value}
          role="radio"
          aria-checked={choice.value === value}
          aria-pressed={undefined}
          disabled={choice.disabled === true}
          className="h-7 rounded-(--r-sm) px-3.5 text-[13px]/5 text-muted-foreground aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-(--elev-soft) disabled:opacity-45 dark:aria-checked:bg-input/50"
        >
          {choice.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

export interface NumberFieldProps {
  readonly value: number
  readonly min: number
  readonly max: number
  readonly label: string
  readonly wide?: boolean
  readonly onCommit: (next: number) => void
}

function parseWhole(text: string): number | null {
  return /^\d+$/.test(text.trim()) ? Number(text.trim()) : null
}

export function NumberField({ value, min, max, label, wide = false, onCommit }: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const parsed = draft === null ? value : parseWhole(draft)
  const invalid = parsed === null || parsed < min || parsed > max
  const commit = () => {
    if (draft !== null && parsed !== null && !invalid && parsed !== value) onCommit(parsed)
    setDraft(null)
  }
  return (
    <Input
      type="text"
      inputMode="numeric"
      className={cn('border-0 text-center tabular-nums shadow-[inset_0_0_0_var(--hairline)_var(--border-l4)]', wide ? 'w-[84px]' : 'w-[72px]')}
      value={draft ?? String(value)}
      aria-label={label}
      aria-invalid={invalid}
      title={invalid ? `Enter a whole number from ${String(min)} to ${String(max)}.` : undefined}
      onChange={(event) => { setDraft(event.target.value) }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape' && draft !== null) {
          event.stopPropagation()
          setDraft(null)
        }
      }}
    />
  )
}

export function Row({ title, hint, strong = false, sub = false, stack = false, children }: { title: string; hint?: ReactNode; strong?: boolean; sub?: boolean; stack?: boolean; children?: ReactNode }) {
  return (
    <Field
      orientation={stack ? 'vertical' : 'horizontal'}
      className={cn('gap-4 border-b py-3.5 last:border-b-0 has-[>[data-slot=field-content]]:items-center', sub && 'pl-5', stack && 'gap-2.5 has-[>[data-slot=field-content]]:items-stretch')}
    >
      <FieldContent className="min-w-0 gap-px">
        <FieldTitle className={cn('text-sm/[22px] font-normal', strong && 'font-medium', sub && 'text-[13px]/5')}>{title}</FieldTitle>
        {hint !== undefined && <FieldDescription className={cn('text-xs/[18px]', CODE)}>{hint}</FieldDescription>}
      </FieldContent>
      {children}
    </Field>
  )
}

export interface TextFieldProps {
  readonly value: string | null
  readonly label: string
  readonly placeholder?: string
  readonly absolute?: boolean
  readonly onCommit: (next: string | null) => void
}

export function TextField({ value, label, placeholder, absolute = false, onCommit }: TextFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? value ?? ''
  const next = shown.trim() === '' ? null : shown.trim()
  const invalid = absolute && next !== null && !next.startsWith('/')
  const commit = () => {
    if (draft !== null && !invalid && next !== value) onCommit(next)
    setDraft(null)
  }
  return (
    <Input
      type="text"
      spellCheck={false}
      className="w-full font-mono text-xs/[18px] md:text-xs/[18px]"
      value={shown}
      aria-label={label}
      aria-invalid={invalid}
      placeholder={placeholder}
      title={invalid ? 'Enter an absolute path.' : undefined}
      onChange={(event) => { setDraft(event.target.value) }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape' && draft !== null) {
          event.stopPropagation()
          setDraft(null)
        }
      }}
    />
  )
}

export function PageHead({ title, lead }: { title: string; lead: string }) {
  return (
    <>
      <h2 className="mt-0.5 mb-0 text-lg/[26px] font-medium">{title}</h2>
      <p className="mt-1 mb-0 max-w-[520px] text-[13px]/5 text-muted-foreground">{lead}</p>
    </>
  )
}

export function Block({ title, aside, id, testId, children }: { title: string; aside?: ReactNode; id?: string; testId?: string; children: ReactNode }) {
  return (
    <div id={id} data-testid={testId} className="mt-[26px]">
      <div className="flex items-center gap-2 border-b pb-1.5">
        <span className="text-[13px]/5 font-medium text-muted-foreground">{title}</span>
        {aside}
      </div>
      {children}
    </div>
  )
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <Card className={cn('mt-3 gap-0 overflow-visible rounded-(--r-xl) px-1.5 py-1 shadow-none', className)}>{children}</Card>
}

export function PluginSource({ plugin }: { plugin: string }) {
  return (
    <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-(--label-caption) [&_svg]:size-3">
      <Puzzle aria-hidden />
      {plugin} plugin
    </span>
  )
}

export function Lead({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('mt-2 max-w-[520px] text-xs/[18px] text-muted-foreground', CODE, className)}>{children}</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="py-6 text-[13px] text-muted-foreground">{children}</div>
}

export function Problem({ children, className }: { children: ReactNode; className?: string }) {
  return <Alert variant="destructive" className={cn('mt-3 px-3 py-2 text-[13px]/5', className)}>{children}</Alert>
}

export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return <div role="status" className={cn('mt-2 text-xs/[18px] text-muted-foreground', className)}>{children}</div>
}
