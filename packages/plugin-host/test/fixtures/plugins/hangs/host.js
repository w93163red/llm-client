export default {
  apply(ctx) {
    ctx.contribute('panel.tab', { id: 'stuck-tab', payload: { label: 'Never shown' } })
    return new Promise(() => {})
  },
}
