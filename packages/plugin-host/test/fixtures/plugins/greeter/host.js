import { nameOnly } from '@mishu/plugin-host'

const Greeter = nameOnly('greeter')

export default {
  apply(ctx) {
    ctx.provide(Greeter, { greet: (who) => `hello ${who}` })
    ctx.contribute('panel.tab', { id: 'greeter', order: 20, payload: { label: 'Greeter' } })
  },
}
