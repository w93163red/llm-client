import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ChangeEvent, FocusEvent, SyntheticEvent } from 'react'
import type { AgentCommand, PromptDelivery } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { useMaybeApi } from '../state/api-context.tsx'
import { COMPLETION_PREFIX, applyCompletion, completionAt, filterCommands } from './completion.ts'
import type { CompletionTrigger } from './completion.ts'
import type { SendKeyMode } from './sendKey.ts'
import { useComposerKeys } from './useComposerKeys.ts'
import { useFileSuggestions } from './useFileSuggestions.ts'

export const NO_MATCHING_FILES = 'No matching files'

export type MenuContent =
  | { readonly kind: 'command' | 'skill'; readonly rows: readonly AgentCommand[] }
  | { readonly kind: 'mention'; readonly rows: readonly string[] }

export interface ComposerInput {
  readonly mode: SendKeyMode
  readonly textarea: {
    readonly ref: (element: HTMLTextAreaElement | null) => void
    readonly value: string
    readonly role: 'combobox'
    readonly 'aria-autocomplete': 'list'
    readonly 'aria-haspopup': 'listbox'
    readonly 'aria-expanded': boolean
    readonly 'aria-controls': string | undefined
    readonly 'aria-activedescendant': string | undefined
    readonly onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void
    readonly onSelect: (event: SyntheticEvent<HTMLTextAreaElement>) => void
    readonly onFocus: () => void
    readonly onKeyDown: ReturnType<typeof useComposerKeys>['props']['onKeyDown']
    readonly onCompositionStart: () => void
    readonly onCompositionEnd: ReturnType<typeof useComposerKeys>['props']['onCompositionEnd']
    readonly onBlur: (event: FocusEvent<HTMLTextAreaElement>) => void
  }
  readonly menu: {
    readonly id: string
    readonly content: MenuContent
    readonly active: number
    readonly hover: (index: number) => void
    readonly pick: (index: number) => void
  } | null
  readonly note: string | null
  readonly ghost: string | null
  readonly focusEnd: () => void
}

export interface ComposerInputOptions {
  readonly text: string
  readonly setText: (text: string) => void
  readonly commands: readonly AgentCommand[]
  readonly skillSource: 'catalog' | 'announced' | null
  readonly cwd: string | null
  readonly onMention: (path: string) => void
  readonly onSend: (deliver: PromptDelivery) => void
}

const COMMAND_ONLY = /^\/(\S+)\s+$/

export function hintGhost(text: string, commands: readonly AgentCommand[]): string | null {
  const name = COMMAND_ONLY.exec(text)?.[1]
  return name === undefined ? null : (commands.find((command) => command.name === name)?.hint ?? null)
}

function namedCompletions(
  kind: 'command' | 'skill',
  commands: readonly AgentCommand[],
  skillSource: ComposerInputOptions['skillSource'],
  catalog: readonly AgentCommand[],
): readonly AgentCommand[] {
  if (kind === 'command') return skillSource === null ? commands : commands.filter((row) => !row.name.startsWith('$'))
  if (skillSource === 'catalog') return catalog
  return commands.filter((row) => row.name.startsWith('$')).map((row) => ({ ...row, name: row.name.slice(1) }))
}

function useSkillCatalog(api: Api | null, cwd: string | null, requested: boolean) {
  const [catalog, setCatalog] = useState<{ cwd: string | null; skills: readonly AgentCommand[] } | null>(null)
  const [failed, setFailed] = useState<{ cwd: string | null } | null>(null)
  useEffect(() => {
    if (!requested || api === null || catalog?.cwd === cwd) return
    let current = true
    setFailed(null)
    api.codexSkills(cwd ?? undefined).then(
      (skills) => { if (current) setCatalog({ cwd, skills }) },
      () => { if (current) setFailed({ cwd }) },
    )
    return () => { current = false }
  }, [api, cwd, requested, catalog])
  if (catalog?.cwd === cwd) return { rows: catalog.skills, note: null }
  return { rows: [], note: failed?.cwd === cwd ? 'Could not load Codex skills' : 'Loading Codex skills…' }
}

export function useComposerInput({ text, setText, commands, skillSource, cwd, onMention, onSend }: ComposerInputOptions): ComposerInput {
  const api = useMaybeApi()
  const listId = useId()
  const element = useRef<HTMLTextAreaElement | null>(null)
  const pendingCaret = useRef<number | null>(null)
  const [caret, setCaret] = useState<{ readonly at: number | null; readonly inText: string }>({ at: null, inText: '' })
  const [blurred, setBlurred] = useState(false)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [cursor, setCursor] = useState({ key: '', index: 0 })

  const trigger: CompletionTrigger | null = caret.at === null || caret.inText !== text || blurred ? null : completionAt(text, caret.at, skillSource !== null)
  const triggerKey = trigger === null ? null : `${trigger.kind}:${String(trigger.start)}`
  if (triggerKey === null && dismissed !== null) setDismissed(null)
  if (triggerKey === null && cursor.key !== '') setCursor({ key: '', index: 0 })
  const closed = triggerKey !== null && triggerKey === dismissed

  const catalog = useSkillCatalog(api, cwd, skillSource === 'catalog' && trigger?.kind === 'skill' && !closed)
  const suggestions = useFileSuggestions(api, cwd, trigger?.kind === 'mention' && !closed ? trigger.query : null)
  let content: MenuContent | null = null
  if (trigger !== null && !closed) {
    if (trigger.kind === 'mention') {
      if (suggestions.files.length > 0) content = { kind: 'mention', rows: suggestions.files }
    } else {
      const rows = filterCommands(namedCompletions(trigger.kind, commands, skillSource, catalog.rows), trigger.query)
      if (rows.length > 0) content = { kind: trigger.kind, rows }
    }
  }
  let note: string | null = null
  if (!closed && content === null) {
    if (trigger?.kind === 'mention' && trigger.query !== '' && suggestions.answeredFor === trigger.query) note = NO_MATCHING_FILES
    if (trigger?.kind === 'skill' && skillSource === 'catalog') note = catalog.note ?? 'No matching skills'
  }

  const cursorKey = trigger === null ? '' : `${trigger.kind}:${trigger.query}`
  const active = content === null || cursor.key !== cursorKey ? 0 : Math.min(cursor.index, content.rows.length - 1)

  useLayoutEffect(() => {
    const target = pendingCaret.current
    if (target === null || element.current === null) return
    pendingCaret.current = null
    element.current.setSelectionRange(target, target)
  }, [text])

  const focusEnd = useCallback(() => {
    const field = element.current
    if (field === null) return
    field.focus({ preventScroll: true })
    field.setSelectionRange(field.value.length, field.value.length)
  }, [])

  const pick = (index: number) => {
    if (trigger === null || content === null) return
    const row = content.rows[index]
    if (row === undefined) return
    const token = `${COMPLETION_PREFIX[content.kind]}${typeof row === 'string' ? row : row.name}`
    if (typeof row === 'string') onMention(row)
    const edited = applyCompletion(text, trigger, token)
    pendingCaret.current = edited.caret
    setText(edited.text)
    setCaret({ at: edited.caret, inText: edited.text })
  }

  const keys = useComposerKeys(onSend, {
    open: content !== null,
    act: (action) => {
      if (content === null) return
      if (action === 'pick') pick(active)
      else if (action === 'close') setDismissed(triggerKey)
      else setCursor({ key: cursorKey, index: (active + (action === 'next' ? 1 : content.rows.length - 1)) % content.rows.length })
    },
  })

  return {
    mode: keys.mode,
    textarea: {
      ref: (node) => { element.current = node },
      value: text,
      role: 'combobox',
      'aria-autocomplete': 'list',
      'aria-haspopup': 'listbox',
      'aria-expanded': content !== null,
      'aria-controls': content === null ? undefined : listId,
      'aria-activedescendant': content === null ? undefined : `${listId}-${String(active)}`,
      onChange: (event) => {
        setText(event.target.value)
        setCaret({ at: event.target.selectionStart, inText: event.target.value })
        setBlurred(false)
      },
      onSelect: (event) => {
        const { selectionStart, selectionEnd, value } = event.currentTarget
        setCaret({ at: selectionStart === selectionEnd ? selectionStart : null, inText: value })
      },
      onFocus: () => { setBlurred(false) },
      onKeyDown: keys.props.onKeyDown,
      onCompositionStart: keys.props.onCompositionStart,
      onCompositionEnd: keys.props.onCompositionEnd,
      onBlur: (event) => {
        setBlurred(true)
        keys.props.onBlur(event)
      },
    },
    menu: content === null ? null : { id: listId, content, active, hover: (index) => { setCursor({ key: cursorKey, index }) }, pick },
    note,
    ghost: hintGhost(text, commands),
    focusEnd,
  }
}
