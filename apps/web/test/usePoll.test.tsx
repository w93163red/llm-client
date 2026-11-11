import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { usePoll } from '../src/state/usePoll.ts'

afterEach(() => { vi.restoreAllMocks() })

describe('usePoll', () => {
  it('keeps the last good value while loads fail, reports the failure once, and recovers', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let outcome: 'ok' | 'fail' = 'ok'
    let calls = 0
    const load = () => {
      calls++
      return outcome === 'ok' ? Promise.resolve(`data ${String(calls)}`) : Promise.reject(new Error('offline'))
    }
    const { result } = renderHook(() => usePoll(load, 10))

    await waitFor(() => { expect(result.current.value).toMatch(/^data /) })
    expect(result.current.failed).toBe(false)

    outcome = 'fail'
    await waitFor(() => { expect(result.current.failed).toBe(true) })
    const lastGood = result.current.value
    const failedAt = calls
    await waitFor(() => { expect(calls).toBeGreaterThanOrEqual(failedAt + 3) })
    expect(result.current).toMatchObject({ value: lastGood, failed: true })
    expect(lastGood).toMatch(/^data \d+$/)
    expect(logged).toHaveBeenCalledTimes(1)

    outcome = 'ok'
    await waitFor(() => { expect(result.current.failed).toBe(false) })
    expect(result.current.value).not.toBe(lastGood)
  })

  it('reports a failure on the first load as failed with no value', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { result } = renderHook(() => usePoll(() => Promise.reject(new Error('offline')), 1000))
    await waitFor(() => { expect(result.current.failed).toBe(true) })
    expect(result.current.value).toBeNull()
  })

  it('stops polling when the component unmounts', async () => {
    let calls = 0
    const load = () => Promise.resolve(++calls)
    const { result, unmount } = renderHook(() => usePoll(load, 10))
    await waitFor(() => { expect(result.current.value).toBeGreaterThanOrEqual(3) })

    unmount()
    const atUnmount = calls
    await new Promise((done) => setTimeout(done, 60))
    expect(calls).toBe(atUnmount)
  })
})
