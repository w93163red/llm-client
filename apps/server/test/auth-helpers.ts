import { request } from 'node:http'
import type { MishuServer } from '../src/index.ts'

export interface Raw {
  readonly status: number
  readonly headers: Record<string, string | string[] | undefined>
  readonly body: string
}

export interface RawOptions {
  readonly method?: string
  readonly headers?: Record<string, string>
  readonly body?: string
  readonly omitHost?: boolean
}

export function raw(server: MishuServer, path: string, options: RawOptions = {}): Promise<Raw> {
  const { port } = new URL(server.url)
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: Number(port), method: options.method ?? 'GET', path, headers: options.headers, setHost: options.omitHost !== true }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }) })
    })
    req.on('error', reject)
    req.end(options.body)
  })
}

export function hostOf(server: MishuServer): string {
  return new URL(server.url).host
}

export function cookieOf(response: Raw): string {
  const set = response.headers['set-cookie']
  const line = Array.isArray(set) ? set[0] : set
  return (line ?? '').split(';')[0] ?? ''
}

export function formBody(fields: Record<string, string>): { body: string; headers: Record<string, string> } {
  return { body: new URLSearchParams(fields).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } }
}
