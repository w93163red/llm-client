export type ClientLoaders = Readonly<Record<string, () => Promise<unknown>>>

const FOLDER = /\/plugins\/([^/]+)\/src\/client\/index\.tsx$/

export function loadersByPlugin(found: Readonly<Record<string, () => Promise<unknown>>>): ClientLoaders {
  const byName: Record<string, () => Promise<unknown>> = {}
  for (const [path, load] of Object.entries(found)) {
    const name = FOLDER.exec(path)?.[1]
    if (name !== undefined) byName[name] = load
  }
  return byName
}

export const builtinClients: ClientLoaders = loadersByPlugin(import.meta.glob('../../../../plugins/*/src/client/index.tsx'))
