import { PluginOpError } from '@mishu/plugin-host'

export const isBox = (value: unknown): value is { readonly n: number } => typeof value === 'object' && value !== null && 'n' in value

export const rejection = async (promise: Promise<unknown>): Promise<PluginOpError> => {
  const error = await promise.then(
    () => null,
    (cause: unknown) => cause,
  )
  if (!(error instanceof PluginOpError)) throw new Error(`expected a PluginOpError, got ${String(error)}`)
  return error
}
