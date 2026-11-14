interface MacroContext {
  consumeArgs(count: number): { text: string }[][]
}

type Macro = string | ((context: MacroContext) => string)

const NOT_KEY_TEXT = /[^A-Za-z0-9:.\-+/ _]/g

function reference(open: string, close: string): Macro {
  return (context) => {
    const [tokens] = context.consumeArgs(1)
    const key = (tokens ?? []).map((token) => token.text).reverse().join('')
    return `\\text{${open}${key.replace(NOT_KEY_TEXT, '').replace(/_/g, '\\_')}${close}}`
  }
}

const ignoreArgument: Macro = (context) => {
  context.consumeArgs(1)
  return ''
}

export const MACROS: Readonly<Record<string, Macro>> = {
  '\\label': ignoreArgument,
  '\\ref': reference('', ''),
  '\\eqref': reference('(', ')'),
  '\\cref': reference('', ''),
  '\\autoref': reference('', ''),
  '\\mathbbm': '\\mathbb{#1}',
  '\\mathds': '\\mathbb{#1}',
  '\\argmax': '\\operatorname*{arg\\,max}',
  '\\argmin': '\\operatorname*{arg\\,min}',
}

const RENAMED_ENVS: Readonly<Record<string, string>> = { multline: 'gathered', flalign: 'align', eqnarray: 'align' }
const RENAMED = /\\(begin|end)\{(multline|flalign|eqnarray)(\*?)\}/g

export function normalizeEnvironments(tex: string): string {
  return tex.replace(RENAMED, (_match, edge: string, name: string, star: string) => `\\${edge}{${RENAMED_ENVS[name] ?? name}${name === 'multline' ? '' : star}}`)
}
