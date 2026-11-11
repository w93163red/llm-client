import { ServiceName } from '@mishu/protocol'

export interface ServiceRef {
  readonly name: string
}

export interface ServiceKey<T> extends ServiceRef {
  readonly accepts: (value: unknown) => value is T
}

export function defineService<T>(name: string, accepts: (value: unknown) => value is T): ServiceKey<T> {
  return { name: ServiceName.parse(name), accepts }
}

export function checkedService<T>(key: ServiceKey<T>, value: unknown): T | undefined {
  if (value === undefined) return undefined
  if (!key.accepts(value)) throw new Error(`service "${key.name}" does not have the shape its key expects`)
  return value
}
