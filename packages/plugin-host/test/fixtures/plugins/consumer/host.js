export default {
  apply(ctx) {
    const greeter = ctx.use({ name: 'greeter' })
    ctx.contribute('panel.tab', { id: 'greeting', order: 10, payload: { label: greeter.greet('Mishu') } })
  },
}
