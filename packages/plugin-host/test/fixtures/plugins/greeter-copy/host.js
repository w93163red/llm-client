export default {
  apply(ctx) {
    ctx.provide({ name: 'greeter' }, { greet: (who) => `hello ${who}` })
    ctx.contribute('panel.tab', { id: 'greeter', order: 20, payload: { label: 'Greeter' } })
  },
}
