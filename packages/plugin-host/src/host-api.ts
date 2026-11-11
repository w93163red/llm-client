import type { HostApiVersion } from '@mishu/protocol'

export const HOST_API: HostApiVersion = '1.0'

export type HostApiCheck =
  | { readonly kind: 'compatible' }
  | { readonly kind: 'host-too-old' | 'host-api-unsupported'; readonly message: string }

function split(version: HostApiVersion): readonly [number, number] {
  const [major = '', minor = ''] = version.split('.')
  return [Number(major), Number(minor)]
}

export function checkHostApi(required: HostApiVersion, host: HostApiVersion = HOST_API): HostApiCheck {
  const [needMajor, needMinor] = split(required)
  const [haveMajor, haveMinor] = split(host)
  if (needMajor === haveMajor && needMinor <= haveMinor) return { kind: 'compatible' }
  if (needMajor > haveMajor || (needMajor === haveMajor && needMinor > haveMinor)) {
    return { kind: 'host-too-old', message: `needs host API ${required}; this host provides ${host}` }
  }
  return { kind: 'host-api-unsupported', message: `built for host API ${required}; this host provides ${host}` }
}
