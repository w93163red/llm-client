import { defineService } from '@mishu/plugin-host'

const Greeter = defineService('greeter', (value) => typeof value === 'object' && value !== null && typeof value.greet === 'function')

export default {
  apply(ctx) {
    const greeter = ctx.use(Greeter)
    ctx.contribute('panel.tab', { id: 'greeting', order: 10, payload: { label: greeter.greet('Mishu') } })
  },
}
