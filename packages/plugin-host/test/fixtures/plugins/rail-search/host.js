export default {
  apply(ctx) {
    ctx.contribute('rail.entry', { id: 'search', payload: { label: 'Search', icon: 'search', badge: { kind: 'count', value: 3 } } })
    ctx.contribute('panel.tab', { id: 'files', order: 5, payload: { label: 'Files', widthRem: 28 } })
  },
}
