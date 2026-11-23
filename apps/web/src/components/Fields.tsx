import type { ButtonProps, InputProps, SelectProps } from '@mishu/plugin-client'
import { cx } from '../lib/cx.ts'
import styles from './Fields.module.css'

export function Button({ tone = 'default', className, ...rest }: ButtonProps) {
  return <button type="button" className={cx(styles['btn'], tone === 'primary' && styles['primary'], tone === 'danger' && styles['danger'], className)} {...rest} />
}

export function Input({ className, ...rest }: InputProps) {
  return <input className={cx(styles['field'], className)} {...rest} />
}

export function Select({ className, ...rest }: SelectProps) {
  return <select className={cx(styles['field'], className)} {...rest} />
}
