import type { UiMessage } from '@mishu/protocol'

export const UNTITLED_ARTIFACT = 'Interactive document'
const MAX_TITLE = 80

type Component = Readonly<Record<string, unknown>>

function componentsOf(messages: readonly UiMessage[]): Map<string, Component> {
  const byId = new Map<string, Component>()
  for (const message of messages) {
    const body: unknown = message['createSurface'] ?? message['updateComponents']
    const list = typeof body === 'object' && body !== null && 'components' in body ? body.components : undefined
    if (!Array.isArray(list)) continue
    for (const item of list as unknown[]) {
      if (typeof item === 'object' && item !== null && 'id' in item && typeof item.id === 'string') byId.set(item.id, item)
    }
  }
  return byId
}

function childIds(component: Component): string[] {
  const ids: unknown[] = []
  for (const key of ['child', 'trigger', 'content']) ids.push(component[key])
  const children = component['children']
  if (Array.isArray(children)) ids.push(...(children as unknown[]))
  const tabs = component['tabs']
  if (Array.isArray(tabs)) ids.push(...(tabs as unknown[]).map((tab) => (typeof tab === 'object' && tab !== null && 'child' in tab ? tab.child : undefined)))
  return ids.filter((id): id is string => typeof id === 'string')
}

function treeOrder(byId: ReadonlyMap<string, Component>): Component[] {
  const ordered: Component[] = []
  const seen = new Set<string>()
  const visit = (id: string): void => {
    const component = byId.get(id)
    if (component === undefined || seen.has(id)) return
    seen.add(id)
    ordered.push(component)
    for (const child of childIds(component)) visit(child)
  }
  visit('root')
  return ordered
}

function textOf(component: Component | undefined): string {
  const text = component?.['text']
  return typeof text === 'string' ? text : ''
}

function plain(markdown: string): string {
  const line = markdown.split('\n').find((candidate) => candidate.trim() !== '') ?? ''
  return line.replace(/^\s*#{1,6}\s+/, '').replace(/[*_`~]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim()
}

export function artifactTitle(messages: readonly UiMessage[]): string {
  const texts = treeOrder(componentsOf(messages)).filter((component) => component['component'] === 'Text' && textOf(component) !== '')
  const heading = texts.find((component) => /^\s*#{1,6}\s/.test(textOf(component)))
  const chosen = plain(textOf(heading ?? texts[0]))
  if (chosen === '') return UNTITLED_ARTIFACT
  return chosen.length > MAX_TITLE ? `${chosen.slice(0, MAX_TITLE - 1)}…` : chosen
}
