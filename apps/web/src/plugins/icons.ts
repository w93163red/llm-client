import { Bot, BookOpen, ChartColumn, FileText, FlaskConical, FolderOpen, ListChecks, MessagesSquare, PenLine, Puzzle, Sigma, SquareTerminal } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

const ICONS: Readonly<Record<string, LucideIcon>> = {
  bot: Bot,
  'book-open': BookOpen,
  'chart-column': ChartColumn,
  'file-text': FileText,
  'flask-conical': FlaskConical,
  'folder-open': FolderOpen,
  'list-checks': ListChecks,
  'messages-square': MessagesSquare,
  'pen-line': PenLine,
  sigma: Sigma,
  'square-terminal': SquareTerminal,
}

export function pluginIcon(name: string | undefined): LucideIcon {
  return (name === undefined ? undefined : ICONS[name]) ?? Puzzle
}
