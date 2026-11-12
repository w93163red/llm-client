import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from '../lib/cx.ts'
import styles from './SettingsRows.module.css'

interface RowProps {
  readonly rowKey: string
  readonly testId: string
  readonly icon: ReactNode
  readonly name: string
  readonly disabled?: boolean
  readonly title?: string | undefined
  readonly category?: string | undefined
}

export function SettingsRow({ rowKey, testId, icon, name, value, valueTestId, disabled = false, title, category, onOpen }: RowProps & { value: string; valueTestId: string; onOpen: () => void }) {
  return (
    <button type="button" className={styles['row']} disabled={disabled} data-nav data-row={rowKey} data-category={category} data-testid={testId} title={title} onClick={onOpen}>
      {icon}
      <span className={styles['name']}>{name}</span>
      <span className={styles['value']} data-testid={valueTestId}>{value}</span>
      <ChevronRight className={styles['more']} />
    </button>
  )
}

export function SettingsSwitchRow({ rowKey, testId, icon, name, checked, disabled = false, title, category, onToggle }: RowProps & { checked: boolean; onToggle: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className={styles['row']} disabled={disabled} data-nav data-row={rowKey} data-category={category} data-testid={testId} title={title} onClick={onToggle}>
      {icon}
      <span className={styles['name']}>{name}</span>
      <span className={cx(styles['switch'], checked && styles['on'])} aria-hidden="true" />
    </button>
  )
}

export function SettingsBack({ name, onBack }: { name: string; onBack: () => void }) {
  return (
    <button type="button" className={styles['head']} data-nav data-testid="settings-back" onClick={onBack}>
      <ChevronLeft />
      {name}
    </button>
  )
}
