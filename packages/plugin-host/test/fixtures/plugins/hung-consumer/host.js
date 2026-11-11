export default {
  apply(ctx) {
    ctx.contribute('panel.tab', { id: 'consumer-tab', payload: { label: 'Never shown' } })
    return new Promise(() => {})
  },
}
