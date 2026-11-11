import { ServiceName } from '@mishu/protocol'

declare const serviceType: unique symbol

export interface ServiceKey<T> {
  readonly name: string
  readonly [serviceType]?: T
}

export function defineService<T>(name: string): ServiceKey<T> {
  return { name: ServiceName.parse(name) }
}
