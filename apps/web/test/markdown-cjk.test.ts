import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../src/conversation/markdown.ts'

const render = (source: string): string => renderMarkdown(source, false).trim()

describe('emphasis next to Chinese, Japanese and Korean text', () => {
  it('bolds a quoted word that sits between two CJK characters', () => {
    expect(render('所以论文把拆分叫做**"协调"**——分解目标分成几个"子目标"')).toBe(
      '<p>所以论文把拆分叫做<strong>&quot;协调&quot;</strong>——分解目标分成几个&quot;子目标&quot;</p>',
    )
  })

  it('bolds a word in curly quotes', () => {
    expect(render('所以论文把拆分叫做**“协调”**——分解')).toBe('<p>所以论文把拆分叫做<strong>“协调”</strong>——分解</p>')
  })

  it('bolds text that starts and ends with fullwidth parentheses', () => {
    expect(render('这是**（括号）**之后')).toBe('<p>这是<strong>（括号）</strong>之后</p>')
  })

  it('bolds text in corner brackets', () => {
    expect(render('这是**「引号」**之后')).toBe('<p>这是<strong>「引号」</strong>之后</p>')
  })

  it('italicises text in corner brackets', () => {
    expect(render('这是*「引号」*之后')).toBe('<p>这是<em>「引号」</em>之后</p>')
  })

  it('bolds Japanese that ends with a full stop', () => {
    expect(render('**このアスタリスクは強調記号として認識されず、そのまま表示されます。**この文のせいで。')).toBe(
      '<p><strong>このアスタリスクは強調記号として認識されず、そのまま表示されます。</strong>この文のせいで。</p>',
    )
  })

  it('bolds Korean that ends with a parenthesis', () => {
    expect(render('**이 별표는 강조 표시로 인식되지 않고 그대로 표시됩니다(이 괄호 때문에)**이 문장 때문에.')).toBe(
      '<p><strong>이 별표는 강조 표시로 인식되지 않고 그대로 표시됩니다(이 괄호 때문에)</strong>이 문장 때문에.</p>',
    )
  })

  it('bolds a CJK phrase that needed no help before', () => {
    expect(render('叫做**协调**——分解')).toBe('<p>叫做<strong>协调</strong>——分解</p>')
  })

  it('leaves the rest of a CJK message untouched', () => {
    expect(render('第一段 **粗体**。\n\n- 项目 *斜体*\n- `代码`')).toBe(
      '<p>第一段 <strong>粗体</strong>。</p>\n<ul>\n<li>项目 <em>斜体</em></li>\n<li><code>代码</code></li>\n</ul>',
    )
  })
})

describe('emphasis in English is unchanged', () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['**bold** and *italic*', '<p><strong>bold</strong> and <em>italic</em></p>'],
    ['foo**"bar"**baz', '<p>foo**&quot;bar&quot;**baz</p>'],
    ['foo **"bar"** baz', '<p>foo <strong>&quot;bar&quot;</strong> baz</p>'],
    ['a * b * c', '<p>a * b * c</p>'],
    ['snake_case_name and 2*3*4', '<p>snake_case_name and 2<em>3</em>4</p>'],
    ['**not closed', '<p>**not closed</p>'],
  ]
  it.each(cases)('renders %j', (source, html) => {
    expect(render(source)).toBe(html)
  })
})
