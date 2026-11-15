export const CODEX_FORMULA = '\\int_{-\\infty}^{+\\infty} e^{-ax^2}\\cos(bx)\\,dx\n= \\sqrt{\\frac{\\pi}{a}}\\,e^{-\\frac{b^2}{4a}},\n\\qquad a>0,\\quad b\\in\\mathbb{R}.'
export const CODEX_FENCE_BODY = `\\[\n${CODEX_FORMULA}\n\\]`

export const MATH_FENCE_BODY = '\\left( \\sum_{k=1}^n a_k b_k \\right)^2 \\leq \\left( \\sum_{k=1}^n a_k^2 \\right) \\left( \\sum_{k=1}^n b_k^2 \\right)'

export const TEX_FENCE_BODY = '$$a^2 + b^2 = c^2$$\n\n\\begin{align}\nx &= y + 1\n\\end{align}'

const DOCUMENT_BODY = '\\documentclass{article}\n\\begin{document}\n\\[ E = mc^2 \\]\n\\end{document}'
const BROKEN_BODY = '\\[ \\undefinedcmd{x} \\]'
const PYTHON_BODY = 'print("$x$ stays code")'

const fenced = (language: string, body: string): string => `\`\`\`${language}\n${body}\n\`\`\``

export const FENCE_MESSAGE = [
  'Here is a random formula.',
  '',
  fenced('latex', CODEX_FENCE_BODY),
  '',
  'The GitHub way, one expression per fence.',
  '',
  fenced('math', MATH_FENCE_BODY),
  '',
  'Two display formulas in one tex fence.',
  '',
  fenced('tex', TEX_FENCE_BODY),
  '',
  'A whole document stays code.',
  '',
  fenced('latex', DOCUMENT_BODY),
  '',
  'So does a formula KaTeX cannot read.',
  '',
  fenced('latex', BROKEN_BODY),
  '',
  fenced('python', PYTHON_BODY),
  '',
  'The end.',
].join('\n')

export const FENCE_FORMULAS = [CODEX_FORMULA, MATH_FENCE_BODY, 'a^2 + b^2 = c^2', '\\begin{align}\nx &= y + 1\n\\end{align}'] as const
export const FENCE_COUNT = 3
export const CODE_FENCES = [
  { language: 'language-latex', text: `${DOCUMENT_BODY}\n` },
  { language: 'language-latex', text: `${BROKEN_BODY}\n` },
  { language: 'language-python', text: `${PYTHON_BODY}\n` },
] as const

export const fenceDirective = (kinds: string, size = 5, pauseMs = 40): string => `stream-chunks ${String(size)} ${String(pauseMs)} ${kinds}\n${FENCE_MESSAGE}`
