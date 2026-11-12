import { lazy } from 'react'
import type { ComponentType } from 'react'

export function lazyNamed<Name extends string, Props extends object>(load: () => Promise<Record<Name, ComponentType<Props>>>, name: Name) {
  return lazy(() => load().then((loaded) => ({ default: loaded[name] })))
}
