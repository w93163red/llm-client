export default {
  apply(ctx) {
    ctx.contribute('panel.tab', { id: 'fixed', order: 30, payload: { label: 'Fixed' } })
  },
}
