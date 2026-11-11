import { defineService } from '@mishu/plugin-host'

const Greeter = defineService('greeter', (value) => typeof value === 'object' && value !== null && typeof value.greet === 'function')

export default {
  apply(ctx) {
    ctx.provide(Greeter, { greet: (who) => `hello ${who}` })
    ctx.contribute('panel.tab', { id: 'greeter', order: 20, payload: { label: 'Greeter' } })
  },
}
