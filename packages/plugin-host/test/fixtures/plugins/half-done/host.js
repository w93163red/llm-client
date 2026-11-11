export default {
  apply(ctx) {
    ctx.contribute('panel.tab', { id: 'orphaned-tab', payload: { label: 'Never shown' } })
    throw new Error('boom after contributing')
  },
}
