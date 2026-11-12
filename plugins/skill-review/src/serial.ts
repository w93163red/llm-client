export type Serial = <T>(task: () => Promise<T>) => Promise<T>

export function serialQueue(): Serial {
  let tail: Promise<unknown> = Promise.resolve()
  return (task) => {
    const run = tail.then(task)
    tail = run.catch(() => undefined)
    return run
  }
}
