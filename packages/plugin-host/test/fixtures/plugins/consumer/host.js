import { nameOnly } from '@mishu/plugin-host'

const Greeter = nameOnly('greeter')

export default {
  apply(ctx) {
    const greeter = ctx.use(Greeter)
    ctx.contribute('panel.tab', { id: 'greeting', order: 10, payload: { label: greeter.greet('Mishu') } })
  },
}
