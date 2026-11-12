import { appendFileSync } from 'node:fs'

export default {
  apply() {
    appendFileSync(new URL('starts.log', import.meta.url), 'start\n')
    return new Promise(() => {})
  },
}
