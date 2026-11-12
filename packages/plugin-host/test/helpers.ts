import { PluginOpError } from '@mishu/plugin-host'
import type { BuiltinPlugin } from '@mishu/plugin-host'

export const isBox = (value: unknown): value is { readonly n: number } => typeof value === 'object' && value !== null && 'n' in value

export const rejection = async (promise: Promise<unknown>): Promise<PluginOpError> => {
  const error = await promise.then(
    () => null,
    (cause: unknown) => cause,
  )
  if (!(error instanceof PluginOpError)) throw new Error(`expected a PluginOpError, got ${String(error)}`)
  return error
}

export function counted(plugin: BuiltinPlugin): { readonly plugin: BuiltinPlugin; live(): number } {
  let live = 0
  return {
    live: () => live,
    plugin: {
      ...plugin,
      apply(ctx) {
        ctx.effect(() => {
          live += 1
          let counted = true
          return () => {
            if (counted) live -= 1
            counted = false
          }
        })
        return plugin.apply(ctx)
      },
    },
  }
}
