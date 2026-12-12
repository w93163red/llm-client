export function shallowEqual(a: object | null | undefined, b: object | null | undefined): boolean {
  if (a === b) return true
  if (a == null || b == null) return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key])
}
