export default {
  apply(ctx) {
    ctx.contribute('settings.section', { id: 'current', payload: {} })
  },
}
