import { PluginView } from '../../plugins/PluginView.tsx'
import type { SectionProps } from './sections.ts'

export function PluginSection({ entry }: SectionProps) {
  return <PluginView plugin={entry.plugin} view={entry.id} />
}
