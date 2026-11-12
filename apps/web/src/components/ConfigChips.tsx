import { Check, ChevronDown, Cpu, Gauge, ShieldCheck, SlidersHorizontal, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import { selectValues, valueLabel } from '@mishu/protocol'
import type { ConfigChoice, ConfigGroup, ConfigOption, ConfigValue } from '@mishu/protocol'
import { cx } from '../lib/cx.ts'
import styles from './ConfigChips.module.css'

const ICONS: Record<string, ComponentType> = {
  mode: ShieldCheck,
  model: Cpu,
  thought_level: Gauge,
  model_config: Zap,
}

const SEARCH_FROM = 5

export interface ConfigChipsProps {
  readonly options: readonly ConfigOption[]
  readonly onChange?: ((configId: string, value: ConfigChoice) => Promise<void>) | undefined
  readonly onFailure: (message: string | null) => void
}

type Select = Extract<ConfigOption, { type: 'select' }>

function sectionsOf(option: Select, query: string): { heading: string | null; values: ConfigValue[] }[] {
  const needle = query.trim().toLowerCase()
  const keep = (value: ConfigValue) => needle === '' || value.name.toLowerCase().includes(needle) || value.value.toLowerCase().includes(needle)
  const groups = option.options.filter((entry): entry is ConfigGroup => 'group' in entry)
  const sections = groups.length > 0 ? groups.map((group) => ({ heading: group.name, values: group.options.filter(keep) })) : [{ heading: null, values: selectValues(option).filter(keep) }]
  return sections.filter((section) => section.values.length > 0)
}

function SelectChip({ option, busy, onPick }: { option: Select; busy: boolean; onPick: (value: string) => void }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const Icon = ICONS[option.category ?? ''] ?? SlidersHorizontal
  const searchable = selectValues(option).length >= SEARCH_FROM

  useEffect(() => {
    if (!open) return undefined
    const away = (event: PointerEvent) => {
      if (root.current !== null && event.target instanceof Node && !root.current.contains(event.target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div className={styles['slot']} ref={root}>
      <button
        type="button"
        className={cx(styles['chip'], open && styles['open'])}
        title={`${option.name}: ${valueLabel(option)}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={busy}
        data-testid={`config-chip-${option.id}`}
        data-category={option.category}
        onClick={() => {
          setQuery('')
          setOpen(!open)
        }}
      >
        <Icon />
        {valueLabel(option)}
        <ChevronDown className={styles['chev']} />
      </button>
      {open && (
        <div className={styles['menu']} role="listbox" aria-label={option.name} data-testid={`config-menu-${option.id}`}>
          <div className={styles['menuLabel']}>{option.name}</div>
          {searchable && (
            <input
              className={styles['search']}
              aria-label={`Search ${option.name}`}
              placeholder="Search"
              autoFocus
              value={query}
              onChange={(event) => { setQuery(event.target.value) }}
            />
          )}
          {sectionsOf(option, query).map((section) => (
            <div key={section.heading ?? ''} role="group" aria-label={section.heading ?? undefined}>
              {section.heading !== null && <div className={styles['menuLabel']}>{section.heading}</div>}
              {section.values.map((value) => (
                <button
                  key={value.value}
                  type="button"
                  role="option"
                  aria-selected={value.value === option.currentValue}
                  className={styles['item']}
                  data-testid={`config-value-${value.value}`}
                  onClick={() => {
                    setOpen(false)
                    if (value.value !== option.currentValue) onPick(value.value)
                  }}
                >
                  <span className={styles['who']}>
                    <span className={styles['nm']}>{value.name}</span>
                    {value.description !== undefined && <span className={styles['sub']}>{value.description}</span>}
                  </span>
                  {value.value === option.currentValue && <Check className={styles['check']} />}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// One chip per option the agent advertises, in the agent's order with the first next to Send, as Zed
// lays them out. Nothing here knows an option id: the icon follows the category and the rest is generic.
export function ConfigChips({ options, onChange, onFailure }: ConfigChipsProps) {
  const [pending, setPending] = useState<string | null>(null)

  const change = (option: ConfigOption, value: ConfigChoice) => {
    if (onChange === undefined) return
    setPending(option.id)
    onFailure(null)
    onChange(option.id, value)
      .catch((error: unknown) => {
        onFailure(`Could not change ${option.name}: ${error instanceof Error ? error.message : 'the server did not take it.'}`)
      })
      .finally(() => { setPending(null) })
  }

  if (options.length === 0) return null
  return (
    <div className={styles['chips']} data-testid="config-chips">
      {options.map((option) => {
        const busy = onChange === undefined || pending === option.id
        if (option.type === 'select') return <SelectChip key={option.id} option={option} busy={busy} onPick={(value) => { change(option, value) }} />
        const Icon = ICONS[option.category ?? ''] ?? SlidersHorizontal
        return (
          <button
            key={option.id}
            type="button"
            role="switch"
            aria-checked={option.currentValue}
            className={cx(styles['chip'], option.currentValue && styles['open'])}
            title={`${option.name}: ${valueLabel(option)}`}
            disabled={busy}
            data-testid={`config-chip-${option.id}`}
            data-category={option.category}
            onClick={() => { change(option, !option.currentValue) }}
          >
            <Icon />
            {option.name}
          </button>
        )
      })}
    </div>
  )
}
