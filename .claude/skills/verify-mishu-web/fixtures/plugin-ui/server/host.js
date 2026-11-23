export default {
  apply(ctx) {
    ctx.contribute('rail.entry', { id: 'demo', order: 90, payload: { label: 'Demo page', icon: 'flask-conical', badge: { kind: 'count', value: 3 } } })
    ctx.contribute('rail.entry', { id: 'broken', order: 91, payload: { label: 'Broken page', icon: 'bot' } })
    ctx.contribute('panel.tab', { id: 'tab', order: 90, payload: { label: 'Demo tab' } })
    ctx.contribute('settings.section', { id: 'settings', order: 90, payload: { page: { id: 'demo', label: 'Demo settings', icon: 'flask-conical' } } })
  },
}
