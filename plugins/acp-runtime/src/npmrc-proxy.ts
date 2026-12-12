import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const PROXY_VARS = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY']

function userNpmrc(home: string): Map<string, string> {
  const settings = new Map<string, string>()
  let text: string
  try {
    text = readFileSync(join(home, '.npmrc'), 'utf8')
  } catch {
    return settings
  }
  for (const line of text.split('\n')) {
    const match = /^\s*([\w-]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (match?.[1] !== undefined && match[2] !== undefined) settings.set(match[1], match[2].replace(/^(["'])(.*)\1$/, '$2'))
  }
  return settings
}

function setting(env: NodeJS.ProcessEnv, file: ReadonlyMap<string, string>, key: string): string | undefined {
  const fromEnv = env[`npm_config_${key.replaceAll('-', '_')}`] ?? env[`NPM_CONFIG_${key.replaceAll('-', '_').toUpperCase()}`]
  const value = fromEnv ?? file.get(key)
  return value === undefined || value === '' || value === 'false' ? undefined : value
}

// bun 1.4.2 reads the proxy only from HTTP_PROXY, HTTPS_PROXY and NO_PROXY. It ignores the proxy, https-proxy and noproxy keys of .npmrc and npm_config_proxy, which npm users set.
export function withNpmrcProxy(env: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  if (PROXY_VARS.some((name) => env[name] !== undefined || env[name.toLowerCase()] !== undefined)) return env
  const file = userNpmrc(home)
  const proxy = setting(env, file, 'proxy')
  const http = setting(env, file, 'http-proxy') ?? proxy
  const https = setting(env, file, 'https-proxy') ?? proxy
  const none = setting(env, file, 'noproxy')
  return {
    ...env,
    ...(http === undefined ? {} : { HTTP_PROXY: http }),
    ...(https === undefined ? {} : { HTTPS_PROXY: https }),
    ...(none === undefined ? {} : { NO_PROXY: none }),
  }
}
