export default {
  essential: true,
  apply(ctx) {
    ctx.contribute('shell.overlay', { id: 'palette', payload: {} })
  },
}
