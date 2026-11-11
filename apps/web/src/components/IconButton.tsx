import type { LucideIcon } from 'lucide-react'
import type { ButtonHTMLAttributes } from 'react'
import { cx } from '../lib/cx.ts'
import styles from './IconButton.module.css'

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: LucideIcon
  label: string
  size?: 'md' | 'sm'
  active?: boolean
}

export function IconButton({ icon: Icon, label, size = 'md', active = false, className, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={cx(styles['btn'], size === 'sm' && styles['sm'], active && styles['active'], className)}
      {...rest}
    >
      <Icon />
    </button>
  )
}
