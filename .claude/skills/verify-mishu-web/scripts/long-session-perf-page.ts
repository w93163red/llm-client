export const PAGE_SCRIPT = `(() => {
  const hidden = () => document.visibilityState === 'hidden'
  const yielded = () => new Promise((resolve) => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => { resolve(performance.now()) }
    channel.port2.postMessage(0)
  })
  const sleep = async (ms) => {
    if (!hidden()) { await new Promise((resolve) => { setTimeout(resolve, ms) }); return }
    const end = performance.now() + ms
    while (performance.now() < end) await yielded()
  }
  const paint = async (minWait = 0) => {
    if (hidden()) {
      await sleep(minWait)
      document.body.offsetHeight
      return yielded()
    }
    return new Promise((resolve) => {
      requestAnimationFrame(() => { yielded().then(resolve) })
    })
  }
  const hook = window.__lspHook
  const transcript = () => document.querySelector('[data-testid="transcript"]')
  const size = () => ({
    dom: document.getElementsByTagName('*').length,
    transcriptDom: transcript()?.getElementsByTagName('*').length ?? 0,
    rows: transcript()?.querySelectorAll('[data-anchor]').length ?? 0,
  })
  const settle = async (quietMs, limitMs) => {
    const end = performance.now() + limitMs
    let last = ''
    let since = performance.now()
    while (performance.now() < end) {
      const s = size()
      const key = [s.dom, s.rows, transcript()?.scrollTop ?? -1, transcript()?.scrollHeight ?? -1].join(',')
      if (key !== last) { last = key; since = performance.now() }
      else if (performance.now() - since >= quietMs && s.transcriptDom > 20) return size()
      await sleep(100)
    }
    return size()
  }
  const typing = async (text) => {
    const area = document.querySelector('[data-testid="composer"] textarea')
    area.focus()
    const latencies = []
    const commitsPerKey = []
    for (const ch of text) {
      const before = hook?.commits ?? 0
      const t0 = performance.now()
      document.execCommand('insertText', false, ch)
      const t1 = await paint()
      latencies.push(t1 - t0)
      commitsPerKey.push((hook?.commits ?? 0) - before)
      await sleep(120)
    }
    area.select()
    document.execCommand('delete')
    await sleep(300)
    return { latencies, commitsPerKey }
  }
  const idle = async (ms) => {
    const target = transcript()
    let mutations = 0
    const observer = new MutationObserver((records) => { mutations += records.length })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
    const before = hook?.commits ?? 0
    await sleep(ms)
    observer.disconnect()
    return { mutations, commits: (hook?.commits ?? 0) - before, transcriptPresent: target !== null }
  }
  const switchTo = async (id, windowMs) => {
    const row = document.querySelector('[data-testid="session-row"][data-session-id="' + id + '"] button')
    if (row === null) throw new Error('no row ' + id)
    const frames = []
    let running = true
    const commitsBefore = hook?.commits ?? 0
    const rendersBefore = hook?.renders ?? 0
    const durationBefore = hook?.duration ?? 0
    const t0 = performance.now()
    row.click()
    const clickDone = performance.now()
    const loop = async () => {
      while (running) {
        const t = await paint(16)
        const el = transcript()
        frames.push({ t: t - t0, top: el?.scrollTop ?? -1, height: el?.scrollHeight ?? -1, client: el?.clientHeight ?? -1, rows: el?.querySelectorAll('[data-anchor]').length ?? -1, hash: location.hash })
      }
    }
    const looping = loop()
    await sleep(windowMs)
    running = false
    await looping
    return { frames, clickBlockedMs: clickDone - t0, commits: (hook?.commits ?? 0) - commitsBefore, renders: (hook?.renders ?? 0) - rendersBefore, commitMs: (hook?.duration ?? 0) - durationBefore, after: size() }
  }
  window.__lsp = { size, settle, typing, idle, switchTo, sleep }
  return true
})()`

export const HOOK_SCRIPT = `(() => {
  const state = { commits: 0, renders: 0, duration: 0, names: {}, counting: false, previous: 0, commitNames: [], samples: [] }
  window.__lspHook = state
  const walk = (fiber) => {
    const stack = [fiber]
    while (stack.length > 0) {
      const f = stack.pop()
      if ((f.tag === 0 || f.tag === 1 || f.tag === 11 || f.tag === 15) && (f.flags & 1) !== 0 && f.actualStartTime > state.previous) {
        const t = f.type
        const name = t?.displayName ?? t?.name ?? t?.type?.name ?? t?.render?.name ?? 'anonymous'
        state.names[name] = (state.names[name] ?? 0) + 1
        state.renders += 1
        if (state.commitNames.length < 14) state.commitNames.push(name)
      }
      if (f.sibling !== null) stack.push(f.sibling)
      if (f.child !== null) stack.push(f.child)
    }
  }
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject() { return 1 },
    checkDCE() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onScheduleFiberRoot() {},
    onCommitFiberRoot(_id, root) {
      state.commits += 1
      state.duration += root.current.actualDuration ?? 0
      state.commitNames = []
      if (state.counting) walk(root.current)
      if (state.counting && state.samples.length < 40) state.samples.push(state.commitNames.join(' > '))
      state.previous = performance.now()
    },
  }
})()`
