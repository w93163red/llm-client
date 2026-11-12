import { Check, Cpu, Gauge, ShieldCheck, SlidersHorizontal, Zap } from 'lucide-react'
import { useState } from 'react'
import type { ComponentType } from 'react'
import { selectSections, selectValues, valueLabel } from '@mishu/protocol'
import type { ConfigChoice, ConfigOption, ConfigValue } from '@mishu/protocol'
import { settingsSummary } from '../sessions/settingsSummary.ts'
import { SettingsPopover } from './SettingsPopover.tsx'
import type { SettingsNav } from './SettingsPopover.tsx'
import { SettingsBack, SettingsRow, SettingsSwitchRow } from './SettingsRows.tsx'
import styles from './ConfigSettings.module.css'

const ICONS: Record<string, ComponentType> = {
  mode: ShieldCheck,
  model: Cpu,
  thought_level: Gauge,
  model_config: Zap,
}

const SEARCH_FROM = 5

export interface ConfigSettingsProps {
  readonly options: readonly ConfigOption[]
  readonly onChange?: ((configId: string, value: ConfigChoice) => Promise<void>) | undefined
  readonly onFailure: (message: string | null) => void
}

type Select = Extract<ConfigOption, { type: 'select' }>

const iconFor = (option: ConfigOption) => ICONS[option.category ?? ''] ?? SlidersHorizontal

function sectionsOf(option: Select, query: string): { heading: string | null; values: ConfigValue[] }[] {
  const needle = query.trim().toLowerCase()
  const keep = (value: ConfigValue) => needle === '' || value.name.toLowerCase().includes(needle) || value.value.toLowerCase().includes(needle)
  return selectSections(option)
    .map((section) => ({ heading: section.group?.name ?? null, values: section.values.filter(keep) }))
    .filter((section) => section.values.length > 0)
}

function ValueList({ option, onPick, back }: { option: Select; onPick: (value: string) => void; back: () => void }) {
  const [query, setQuery] = useState('')
  const searchable = selectValues(option).length >= SEARCH_FROM
  return (
    <>
      <SettingsBack name={option.name} onBack={back} />
      {searchable && (
        <input
          className={styles['search']}
          aria-label={`Search ${option.name}`}
          placeholder="Search"
          data-autofocus
          data-nav
          value={query}
          onChange={(event) => { setQuery(event.target.value) }}
        />
      )}
      <div role="listbox" aria-label={option.name} className={styles['list']} data-testid={`config-menu-${option.id}`}>
        {sectionsOf(option, query).map((section) => (
          <div key={section.heading ?? ''} role="group" aria-label={section.heading ?? undefined}>
            {section.heading !== null && <div className={styles['groupLabel']}>{section.heading}</div>}
            {section.values.map((value) => (
              <button
                key={value.value}
                type="button"
                role="option"
                aria-selected={value.value === option.currentValue}
                className={styles['item']}
                data-nav
                data-autofocus={value.value === option.currentValue && !searchable ? '' : undefined}
                data-testid={`config-value-${value.value}`}
                onClick={() => {
                  back()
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
    </>
  )
}

function OptionRow({ option, busy, nav, onSet }: { option: ConfigOption; busy: boolean; nav: SettingsNav; onSet: (value: ConfigChoice) => void }) {
  const Icon = iconFor(option)
  const common = { rowKey: option.id, testId: `config-row-${option.id}`, icon: <Icon />, name: option.name, disabled: busy, title: option.description, category: option.category }
  if (option.type === 'boolean') return <SettingsSwitchRow {...common} checked={option.currentValue} onToggle={() => { onSet(!option.currentValue) }} />
  return <SettingsRow {...common} value={valueLabel(option)} valueTestId={`config-current-${option.id}`} onOpen={() => { nav.go(option.id) }} />
}

export function ConfigSettings({ options, onChange, onFailure }: ConfigSettingsProps) {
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
  const summary = settingsSummary(options)
  const model = options.find((option) => option.category === 'model' && option.type === 'select')
  return (
    <SettingsPopover
      trigger={<><SlidersHorizontal /><span className={styles['summary']}>{summary}</span></>}
      triggerTestId="config-settings"
      triggerLabel={`Settings: ${summary}`}
      triggerTitle={options.map((option) => `${option.name}: ${valueLabel(option)}`).join('\n')}
      popoverTestId="config-popover"
      placement="above"
      disabled={onChange === undefined}
      {...(model === undefined ? {} : { modelPage: model.id })}
    >
      {(nav) => {
        const open = options.find((option) => option.id === nav.page)
        if (open?.type === 'select') return <ValueList option={open} back={nav.back} onPick={(value) => { change(open, value) }} />
        return options.map((option) => (
          <OptionRow key={option.id} option={option} busy={pending === option.id} nav={nav} onSet={(value) => { change(option, value) }} />
        ))
      }}
    </SettingsPopover>
  )
}
