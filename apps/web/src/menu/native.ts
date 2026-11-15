const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'email', 'tel', 'password', 'number', ''])

const NATIVE_SURFACE = '[data-native-menu], .xterm'

function elementOf(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target
  return target instanceof Node ? target.parentElement : null
}

export function isTextField(element: Element | null): boolean {
  if (element === null) return false
  if (element.closest('textarea') !== null) return true
  const input = element.closest('input')
  if (input !== null) return TEXT_INPUT_TYPES.has(input.type)
  const editable = element.closest('[contenteditable]')
  return editable !== null && editable.getAttribute('contenteditable') !== 'false'
}

export function selectionCovers(target: EventTarget | null, selection: Selection | null): boolean {
  const element = elementOf(target)
  if (element === null || selection === null || selection.isCollapsed || selection.rangeCount === 0) return false
  return Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index)).some((range) => range.intersectsNode(element))
}

export function keepsNativeMenu(target: EventTarget | null, selectedAtPress: boolean): boolean {
  const element = elementOf(target)
  return isTextField(element) || selectedAtPress || element?.closest(NATIVE_SURFACE) != null
}

export const KEYBOARD_EVENTS = new WeakSet<Event>()

export function isMenuKey(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'>): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey) return false
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)
}
