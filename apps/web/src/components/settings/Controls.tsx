import { useState } from 'react'
import type { ReactNode } from 'react'
import { cx } from '../../lib/cx.ts'
import styles from './Settings.module.css'

export function Switch({ checked, label, onChange, disabled = false, title }: { checked: boolean; label: string; onChange: (next: boolean) => void; disabled?: boolean; title?: string | undefined }) {
  return (
    <input
      type="checkbox"
      role="switch"
      className={styles['switch']}
      checked={checked}
      disabled={disabled}
      aria-label={label}
      title={title}
      onChange={(event) => { onChange(event.target.checked) }}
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
    <div className={styles['segmented']} role="radiogroup" aria-label={label}>
      {choices.map((choice) => (
        <button
          key={choice.value}
          type="button"
          role="radio"
          aria-checked={choice.value === value}
          disabled={choice.disabled === true}
          className={cx(styles['segment'], choice.value === value && styles['selected'])}
          onClick={() => { onChange(choice.value) }}
        >
          {choice.label}
        </button>
      ))}
    </div>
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
    <input
      type="text"
      inputMode="numeric"
      className={cx(styles['num'], wide && styles['wide'])}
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
    <div className={cx(styles['row'], sub && styles['sub'], stack && styles['stack'])}>
      <div className={styles['lbl']}>
        <div className={cx(styles['t'], strong && styles['strong'])}>{title}</div>
        {hint !== undefined && <div className={styles['d']}>{hint}</div>}
      </div>
      {children}
    </div>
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
    <input
      type="text"
      spellCheck={false}
      className={styles['text']}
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
