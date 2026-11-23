import type { PluginClient } from '@mishu/plugin-client'
import { RunsPage } from './RunsPage.tsx'
import { RunTab } from './RunTab.tsx'
import { SettingsPage } from './SettingsPage.tsx'

export default { views: { runs: RunsPage, run: RunTab, settings: SettingsPage } } satisfies PluginClient
