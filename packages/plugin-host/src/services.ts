import { ServiceName } from '@mishu/protocol'

export interface ServiceKey<T> {
  readonly name: string
  readonly accepts: (value: unknown) => value is T
}

export function defineService<T>(name: string, accepts: (value: unknown) => value is T): ServiceKey<T> {
  return { name: ServiceName.parse(name), accepts }
}

export function nameOnly(name: string): ServiceKey<object> {
  return defineService(name, (value): value is object => typeof value === 'object' && value !== null)
}

export function hasMethods(value: unknown, names: readonly string[]): boolean {
  return typeof value === 'object' && value !== null && names.every((name) => name in value && typeof Reflect.get(value, name) === 'function')
}

export function checkedService<T>(key: ServiceKey<T>, value: unknown): T | undefined {
  if (value === undefined) return undefined
  if (!key.accepts(value)) throw new Error(`service "${key.name}" does not have the shape its key expects`)
  return value
}
